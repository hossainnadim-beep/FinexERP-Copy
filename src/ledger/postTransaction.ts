import type { DocumentType } from "@/generated/prisma/client";
import type { Tx } from "@/lib/db";
import { AppError, forbidden, validation } from "@/lib/errors";
import { can, type Actor } from "@/lib/rbac";
import { verifyPassword } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import { parseISODate, toISODate, type ISODate } from "./dates";
import { currencyDecimals, Decimal, parseAmount, roundTo, sum, ZERO, type AmountInput } from "./money";
import { nextSequence } from "./sequences";

/**
 * postTransaction() — the ONLY code that writes journal entries (CLAUDE.md A4).
 *
 * Every module (journals, and later invoices, bills, banking, …) builds a
 * PostingInput and calls this function inside its own company-scoped
 * transaction, so the document and its entry are saved together or not at all.
 *
 * Rules enforced here, and again by database triggers:
 *  - at least two lines; each line is a debit OR a credit, never negative (A1, A5)
 *  - debits = credits in transaction currency AND in home currency (A2, A3)
 *  - home amounts are the transaction amounts at the exchange rate, rounded to
 *    the home currency's minor unit; a rounding difference goes to the
 *    Rounding Differences account, never absorbed silently (A8)
 *  - AR lines name a customer, AP lines name a vendor (E1)
 *  - nothing is posted on or before the closing date without a logged Admin
 *    override with the closing password (I2)
 */

export interface PostingLine {
  accountId: string;
  /** Transaction-currency amount: give debit OR credit. */
  debit?: AmountInput | null;
  credit?: AmountInput | null;
  /**
   * Home-currency-only line (e.g. realised FX gain/loss): give homeDebit OR
   * homeCredit and no transaction amount.
   */
  homeDebit?: AmountInput | null;
  homeCredit?: AmountInput | null;
  description?: string | null;
  customerId?: string | null;
  vendorId?: string | null;
  classId?: string | null;
  locationId?: string | null;
}

export interface ClosingOverrideInput {
  password: string;
  reason: string;
}

export interface PostingInput {
  actor: Actor;
  /** The source document this entry belongs to (A6). */
  source: { type: DocumentType; id: string; version: number };
  date: ISODate;
  /** Transaction currency; defaults to the company's home currency. */
  currency?: string;
  /** Home-currency units per one transaction-currency unit; must be 1 for the home currency. */
  exchangeRate?: AmountInput;
  memo?: string | null;
  lines: PostingLine[];
  closingOverride?: ClosingOverrideInput | null;
}

/** A fully computed line, ready to insert. */
interface ComputedLine {
  accountId: string;
  debit: Decimal;
  credit: Decimal;
  homeDebit: Decimal;
  homeCredit: Decimal;
  description: string | null;
  customerId: string | null;
  vendorId: string | null;
  classId: string | null;
  locationId: string | null;
}

interface EntryToWrite {
  actor: Actor;
  source: { type: DocumentType; id: string; version: number };
  date: ISODate;
  currency: string;
  exchangeRate: Decimal;
  memo: string | null;
  lines: ComputedLine[];
  closingOverride?: ClosingOverrideInput | null;
  reversesEntryId?: string;
}

export const fmt = (d: Decimal) => d.toFixed();

/**
 * Closing-date lock (I2). Returns the id of the logged override when the date
 * is in a closed period, or null when the period is open.
 */
export async function checkClosingDate(
  tx: Tx,
  actor: Actor,
  date: ISODate,
  override: ClosingOverrideInput | null | undefined,
): Promise<string | null> {
  const company = await tx.company.findUniqueOrThrow({
    where: { id: actor.companyId },
    select: { closingDate: true, closingPasswordHash: true },
  });
  if (!company.closingDate) return null;
  const closing = toISODate(company.closingDate);
  if (date > closing) return null;

  const closedMessage = `The books are closed up to ${closing}. An Admin must enter the closing password and a reason to post on ${date}.`;
  if (!override) throw new AppError("CLOSED_PERIOD", closedMessage);
  if (!can(actor.role, "closing.override")) {
    throw forbidden(`The books are closed up to ${closing}. Only an Admin can post into a closed period.`);
  }
  const reason = override.reason?.trim();
  if (!reason) throw new AppError("CLOSED_PERIOD", "Give a reason for posting into the closed period.");
  const passwordOk =
    !!company.closingPasswordHash && (await verifyPassword(company.closingPasswordHash, override.password ?? ""));
  if (!passwordOk) throw new AppError("CLOSED_PERIOD", "The closing password is incorrect.");

  const row = await tx.closingOverride.create({
    data: {
      companyId: actor.companyId,
      userId: actor.userId,
      reason,
      closingDate: company.closingDate,
      entryDate: parseISODate(date),
    },
  });
  await writeAudit(tx, {
    companyId: actor.companyId,
    userId: actor.userId,
    action: "closing.override",
    entityType: "closing_override",
    entityId: row.id,
    summary: `Closing-date override: posted on ${date} (books closed up to ${closing}). Reason: ${reason}`,
    newValue: { entryDate: date, closingDate: closing, reason },
  });
  return row.id;
}

/** Insert one entry with its lines. Shared by postTransaction() and reverseEntry(). */
export async function writeEntry(tx: Tx, e: EntryToWrite) {
  // Final service-layer balance check (the database repeats it at COMMIT).
  const debit = sum(e.lines.map((l) => l.debit));
  const credit = sum(e.lines.map((l) => l.credit));
  const homeDebit = sum(e.lines.map((l) => l.homeDebit));
  const homeCredit = sum(e.lines.map((l) => l.homeCredit));
  if (e.lines.length < 2) throw validation("A journal entry needs at least two lines.");
  if (!debit.equals(credit) || !homeDebit.equals(homeCredit)) {
    throw validation(`The entry is not balanced: debits ${fmt(debit)}, credits ${fmt(credit)}.`);
  }

  const closingOverrideId = await checkClosingDate(tx, e.actor, e.date, e.closingOverride);
  const entryNo = await nextSequence(tx, e.actor.companyId, "JOURNAL_ENTRY");
  const entryDate = parseISODate(e.date);

  const entry = await tx.journalEntry.create({
    data: {
      companyId: e.actor.companyId,
      entryNo,
      entryDate,
      currency: e.currency,
      sourceType: e.source.type,
      sourceId: e.source.id,
      sourceVersion: e.source.version,
      memo: e.memo,
      isReversal: !!e.reversesEntryId,
      reversesEntryId: e.reversesEntryId ?? null,
      closingOverrideId,
      postedBy: e.actor.userId,
    },
  });
  await tx.journalLine.createMany({
    data: e.lines.map((l, i) => ({
      companyId: e.actor.companyId,
      journalEntryId: entry.id,
      lineNo: i + 1,
      accountId: l.accountId,
      debit: l.debit,
      credit: l.credit,
      currency: e.currency,
      exchangeRate: e.exchangeRate,
      homeDebit: l.homeDebit,
      homeCredit: l.homeCredit,
      entryDate,
      customerId: l.customerId,
      vendorId: l.vendorId,
      classId: l.classId,
      locationId: l.locationId,
      description: l.description,
    })),
  });
  return entry;
}

export async function postTransaction(tx: Tx, input: PostingInput) {
  const { actor } = input;
  parseISODate(input.date, "date");
  if (!input.lines || input.lines.length < 2) throw validation("A journal entry needs at least two lines.");

  const company = await tx.company.findUniqueOrThrow({
    where: { id: actor.companyId },
    select: { homeCurrency: true },
  });
  const home = company.homeCurrency;
  const currency = (input.currency ?? home).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw validation("Currency must be a 3-letter code.");
  const rate = input.exchangeRate === undefined ? new Decimal(1) : parseAmount(input.exchangeRate, { maxDecimals: 8, label: "Exchange rate" });
  if (rate.lessThanOrEqualTo(0)) throw validation("Exchange rate must be greater than zero.");
  if (currency === home && !rate.equals(1)) throw validation("The exchange rate for the home currency must be 1.");
  const txnDp = currencyDecimals(currency);
  const homeDp = currencyDecimals(home);

  // ── Accounts and parties ──
  const accountIds = [...new Set(input.lines.map((l) => l.accountId))];
  const accounts = await tx.account.findMany({
    where: { companyId: actor.companyId, id: { in: accountIds } },
    select: { id: true, code: true, name: true, isActive: true, accountTypeCode: true },
  });
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const customerIds = [...new Set(input.lines.map((l) => l.customerId).filter((x): x is string => !!x))];
  const vendorIds = [...new Set(input.lines.map((l) => l.vendorId).filter((x): x is string => !!x))];
  const classIds = [...new Set(input.lines.map((l) => l.classId).filter((x): x is string => !!x))];
  const locationIds = [...new Set(input.lines.map((l) => l.locationId).filter((x): x is string => !!x))];
  const customers = customerIds.length
    ? await tx.customer.findMany({ where: { companyId: actor.companyId, id: { in: customerIds } }, select: { id: true } })
    : [];
  const vendors = vendorIds.length
    ? await tx.vendor.findMany({ where: { companyId: actor.companyId, id: { in: vendorIds } }, select: { id: true } })
    : [];
  const classes = classIds.length
    ? await tx.class.findMany({ where: { companyId: actor.companyId, id: { in: classIds } }, select: { id: true, isActive: true } })
    : [];
  const locations = locationIds.length
    ? await tx.location.findMany({ where: { companyId: actor.companyId, id: { in: locationIds } }, select: { id: true, isActive: true } })
    : [];
  const knownCustomers = new Set(customers.map((c) => c.id));
  const knownVendors = new Set(vendors.map((v) => v.id));
  const knownClasses = new Map(classes.map((c) => [c.id, c]));
  const knownLocations = new Map(locations.map((l) => [l.id, l]));

  // ── Lines ──
  const lines: ComputedLine[] = [];
  let convertedLines = 0;
  for (const [i, l] of input.lines.entries()) {
    const n = `Line ${i + 1}`;
    const account = accountById.get(l.accountId);
    if (!account) throw validation(`${n}: account not found in this company.`);
    if (!account.isActive) throw validation(`${n}: account ${account.code} ${account.name} is inactive.`);

    const debit = parseAmount(l.debit, { maxDecimals: txnDp, label: `${n} debit` });
    const credit = parseAmount(l.credit, { maxDecimals: txnDp, label: `${n} credit` });
    const homeOnlyDebit = parseAmount(l.homeDebit, { maxDecimals: homeDp, label: `${n} home debit` });
    const homeOnlyCredit = parseAmount(l.homeCredit, { maxDecimals: homeDp, label: `${n} home credit` });
    const hasTxn = debit.greaterThan(0) || credit.greaterThan(0);
    const hasHomeOnly = homeOnlyDebit.greaterThan(0) || homeOnlyCredit.greaterThan(0);

    if (debit.greaterThan(0) && credit.greaterThan(0)) throw validation(`${n}: enter a debit or a credit, not both.`);
    if (homeOnlyDebit.greaterThan(0) && homeOnlyCredit.greaterThan(0)) throw validation(`${n}: enter a home debit or a home credit, not both.`);
    if (hasTxn && hasHomeOnly) throw validation(`${n}: a line has either a transaction amount or a home-currency-only amount.`);
    if (!hasTxn && !hasHomeOnly) throw validation(`${n}: enter a debit or a credit amount.`);

    if (l.customerId && l.vendorId) throw validation(`${n}: a line can name a customer or a vendor, not both.`);
    if (l.customerId && !knownCustomers.has(l.customerId)) throw validation(`${n}: customer not found in this company.`);
    if (l.vendorId && !knownVendors.has(l.vendorId)) throw validation(`${n}: vendor not found in this company.`);
    if (l.classId && !knownClasses.has(l.classId)) throw validation(`${n}: class not found in this company.`);
    if (l.classId && !knownClasses.get(l.classId)!.isActive) throw validation(`${n}: class is inactive.`);
    if (l.locationId && !knownLocations.has(l.locationId)) throw validation(`${n}: location not found in this company.`);
    if (l.locationId && !knownLocations.get(l.locationId)!.isActive) throw validation(`${n}: location is inactive.`);
    if (account.accountTypeCode === "ACCOUNTS_RECEIVABLE" && !l.customerId) {
      throw validation(`${n}: a line to Accounts Receivable must name a customer.`);
    }
    if (account.accountTypeCode === "ACCOUNTS_PAYABLE" && !l.vendorId) {
      throw validation(`${n}: a line to Accounts Payable must name a vendor.`);
    }

    if (hasTxn) convertedLines++;
    lines.push({
      accountId: l.accountId,
      debit,
      credit,
      // Record at the transaction-date rate (IAS 21), rounded to the home minor unit.
      homeDebit: hasTxn ? roundTo(debit.times(rate), homeDp) : homeOnlyDebit,
      homeCredit: hasTxn ? roundTo(credit.times(rate), homeDp) : homeOnlyCredit,
      description: l.description?.trim() || null,
      customerId: l.customerId ?? null,
      vendorId: l.vendorId ?? null,
      classId: l.classId ?? null,
      locationId: l.locationId ?? null,
    });
  }

  // ── Balance in transaction currency (A2) ──
  const totalDebit = sum(lines.map((l) => l.debit));
  const totalCredit = sum(lines.map((l) => l.credit));
  if (!totalDebit.equals(totalCredit)) {
    throw validation(
      `The entry is not balanced: debits ${fmt(totalDebit)}, credits ${fmt(totalCredit)}, difference ${fmt(totalDebit.minus(totalCredit).abs())}.`,
    );
  }

  // ── Balance in home currency; conversion rounding goes to Rounding Differences (A8) ──
  const homeDiff = sum(lines.map((l) => l.homeDebit)).minus(sum(lines.map((l) => l.homeCredit)));
  if (!homeDiff.isZero()) {
    // Each converted line can be off by at most half a minor unit. Anything
    // larger is a real imbalance and is rejected, never plugged (C3).
    const tolerance = new Decimal(convertedLines).times(new Decimal(10).pow(-homeDp)).dividedBy(2);
    if (homeDiff.abs().greaterThan(tolerance)) {
      throw validation(
        `The entry is not balanced in ${home}: difference ${fmt(homeDiff.abs())}. Only a conversion rounding difference can be posted to Rounding Differences.`,
      );
    }
    const rounding = await tx.account.findFirst({
      where: { companyId: actor.companyId, systemRole: "ROUNDING" },
      select: { id: true },
    });
    if (!rounding) throw new Error("The Rounding Differences system account is missing");
    lines.push({
      accountId: rounding.id,
      debit: ZERO,
      credit: ZERO,
      homeDebit: homeDiff.isNegative() ? homeDiff.abs() : ZERO,
      homeCredit: homeDiff.isPositive() ? homeDiff : ZERO,
      description: "Currency conversion rounding difference",
      customerId: null,
      vendorId: null,
      classId: null,
      locationId: null,
    });
  }

  return writeEntry(tx, {
    actor,
    source: input.source,
    date: input.date,
    currency,
    exchangeRate: rate,
    memo: input.memo?.trim() || null,
    lines,
    closingOverride: input.closingOverride,
  });
}
