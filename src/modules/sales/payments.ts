import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, validation } from "@/lib/errors";
import { guardBankLocked } from "@/modules/banking/common";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, toISODate } from "@/ledger/dates";
import { Decimal, parseAmount, sum, ZERO, currencyDecimals } from "@/ledger/money";
import { checkClosingDate, postTransaction, type ClosingOverrideInput, type PostingLine } from "@/ledger/postTransaction";
import { reverseEntry } from "@/ledger/reverseEntry";
import { nextDocNo } from "@/ledger/sequences";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import { getExchangeRate } from "@/modules/currencies/rates";
import {
  deductionAccounts, deductionInputSchema, deductionTotals, planSalesDeductions, recordDeductions, supersedeDeductions,
  type DeductionAccounts, type DeductionTotals, type PlannedDeduction,
} from "@/modules/tax/withholding/deductions";
import {
  assertMoneyAccount,
  closingOverrideSchema,
  DOC_LABEL,
  isoDate,
  loadDocument,
  maxDate,
  money,
  optionalText,
  recomputeBalances,
  systemAccountId,
} from "./common";

/**
 * Receive payment, apply credits, refund a customer credit.
 *
 * Postings:
 *   Payment   Dr Bank / Undeposited Funds   Cr Accounts Receivable (customer)
 *   Refund    Dr Accounts Receivable (customer)   Cr Bank
 *
 * The payment always credits AR in full (as in QBO). Which invoices it
 * settles is recorded in the applications table; any part not applied stays
 * as an unapplied credit on the customer. Applications never touch the ledger.
 */

const money2 = (label: string) => z.string().trim().min(1, `Enter ${label}`);

const paymentSchema = z.object({
  customerId: z.uuid("Choose a customer"),
  date: z.string(),
  docNo: z.string().trim().max(30).optional(),
  amount: money2("the amount received"),
  depositAccountId: z.uuid("Choose the account the money was deposited to"),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  exchangeRate: z.string().trim().optional(),
  paymentMethod: optionalText(60),
  referenceNo: optionalText(60),
  memo: optionalText(1000),
  applications: z
    .array(z.object({ invoiceId: z.uuid(), amount: z.string().trim() }))
    .max(1000)
    .default([]),
  /** Optional VDS / AIT the customer deducted (only while those features are on). `amount` stays the gross settled. */
  deductions: z.array(deductionInputSchema).max(2000).default([]),
  closingOverride: closingOverrideSchema,
});
export type PaymentInput = z.input<typeof paymentSchema>;

const creditUseSchema = z.object({ documentId: z.uuid(), amount: z.string().trim() });

const applyCreditsSchema = z.object({
  invoiceId: z.uuid(),
  date: z.string(),
  credits: z.array(creditUseSchema).min(1, "Choose a credit to apply").max(500),
  closingOverride: closingOverrideSchema,
});
export type ApplyCreditsInput = z.input<typeof applyCreditsSchema>;

const refundSchema = z.object({
  customerId: z.uuid("Choose a customer"),
  date: z.string(),
  docNo: z.string().trim().max(30).optional(),
  depositAccountId: z.uuid("Choose the bank account the refund was paid from"),
  paymentMethod: optionalText(60),
  referenceNo: optionalText(60),
  memo: optionalText(1000),
  credits: z.array(creditUseSchema).min(1, "Choose the credit being refunded").max(500),
  closingOverride: closingOverrideSchema,
});
export type RefundInput = z.input<typeof refundSchema>;

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  return parsed.data;
}

async function loadCustomer(tx: Tx, companyId: string, customerId: string, allowInactiveId?: string | null) {
  const c = await tx.customer.findFirst({ where: { id: customerId, companyId } });
  if (!c) throw validation("Customer not found.");
  if (!c.isActive && c.id !== allowInactiveId) throw validation(`Customer ${c.name} is inactive.`);
  return c;
}

/** Non-zero amounts only; each document at most once. */
function amounts<T extends { amount: string }>(rows: T[], key: (r: T) => string, label: string) {
  const out = new Map<string, Decimal>();
  for (const r of rows) {
    const a = parseAmount(r.amount, { maxDecimals: 2, label });
    if (a.isZero()) continue;
    if (out.has(key(r))) throw validation("The same document is listed twice.");
    out.set(key(r), a);
  }
  return out;
}

async function withDocNoConflict<T>(docNo: string | undefined, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`Number ${docNo} is already in use.`);
    throw e;
  }
}

// ───────────────────────── Receive payment ─────────────────────────

/** Validate the invoices a payment is applied to; `ownApplied` is what THIS payment already applied (on edit). */
async function validatePaymentApplications(
  tx: Tx,
  companyId: string,
  customerId: string,
  wanted: Map<string, Decimal>,
  ownApplied: Map<string, Decimal>,
  paymentCurrency?: string,
) {
  const invoices = wanted.size
    ? await tx.document.findMany({ where: { companyId, id: { in: [...wanted.keys()] } } })
    : [];
  for (const [invoiceId, amount] of wanted) {
    const inv = invoices.find((d) => d.id === invoiceId);
    if (!inv || inv.type !== "INVOICE") throw validation("Invoice not found.");
    if (inv.customerId !== customerId) throw validation(`Invoice ${inv.docNo} belongs to another customer.`);
    if (inv.status !== "POSTED") throw validation(`Invoice ${inv.docNo} is void.`);
    if (paymentCurrency && inv.currency !== paymentCurrency) {
      throw validation(`Invoice ${inv.docNo} is in ${inv.currency}; payment is in ${paymentCurrency}.`);
    }
    const open = inv.balance.plus(ownApplied.get(invoiceId) ?? ZERO);
    if (amount.greaterThan(open)) {
      throw validation(`Invoice ${inv.docNo} has only ${money(open)} open; you applied ${money(amount)}.`);
    }
  }
  return invoices;
}

async function postPayment(
  tx: Tx,
  actor: Actor,
  doc: { id: string; docNo: string; date: string; currency: string; exchangeRate: Decimal; customerId: string; customerName: string; depositAccountId: string; amount: Decimal },
  version: number,
  closingOverride: ClosingOverrideInput | null | undefined,
  withheld: { totals: DeductionTotals; accounts: DeductionAccounts },
  fxLines: PostingLine[] = [],
) {
  const ar = await systemAccountId(tx, actor.companyId, "ACCOUNTS_RECEIVABLE");
  const cash = doc.amount.minus(withheld.totals.total);
  return postTransaction(tx, {
    actor,
    source: { type: "PAYMENT", id: doc.id, version },
    date: doc.date,
    currency: doc.currency,
    exchangeRate: doc.exchangeRate,
    memo: `Payment ${doc.docNo} – ${doc.customerName}`,
    lines: [
      // AR is credited in full; VDS and AIT the customer kept are assets until adjusted (L3, L4).
      ...(cash.greaterThan(0) ? [{ accountId: doc.depositAccountId, debit: cash }] : []),
      ...(withheld.totals.vds.greaterThan(0) ? [{ accountId: withheld.accounts.vds!, debit: withheld.totals.vds, description: "VDS deducted by customer" }] : []),
      ...(withheld.totals.tds.greaterThan(0) ? [{ accountId: withheld.accounts.tds!, debit: withheld.totals.tds, description: "AIT deducted by customer" }] : []),
      { accountId: ar, credit: doc.amount, customerId: doc.customerId },
      ...fxLines,
    ],
    closingOverride,
  });
}

async function planInvoiceDeductions(
  tx: Tx, actor: Actor, date: string, currency: string, invoices: { id: string; docNo: string }[],
  wanted: Map<string, Decimal>, inputs: z.output<typeof paymentSchema>["deductions"],
) {
  const planned: PlannedDeduction[] = await planSalesDeductions(tx, actor, { date, currency, invoices, wanted, inputs });
  return { planned, totals: deductionTotals(planned), accounts: await deductionAccounts(tx, actor.companyId, "SALES", planned) };
}

async function createApplications(
  tx: Tx,
  actor: Actor,
  sourceId: string,
  sourceDate: string,
  targets: { id: string; docDate: Date }[],
  wanted: Map<string, Decimal>,
) {
  for (const [targetId, amount] of wanted) {
    const target = targets.find((t) => t.id === targetId)!;
    await tx.application.create({
      data: {
        companyId: actor.companyId,
        sourceDocumentId: sourceId,
        targetDocumentId: targetId,
        amount,
        // An application is never dated before either document.
        appliedDate: parseISODate(maxDate(sourceDate, toISODate(target.docDate))),
        createdBy: actor.userId,
      },
    });
  }
}

export async function receivePayment(actor: Actor, input: PaymentInput) {
  assertCan(actor, "sales.manage");
  const data = parse(paymentSchema, input);
  const date = isoDate(data.date, "payment date");
  const amount = parseAmount(data.amount, { maxDecimals: 2, label: "Amount received" });
  if (amount.isZero()) throw validation("Enter the amount received.");
  const wanted = amounts(data.applications, (a) => a.invoiceId, "Payment amount");
  if (sum([...wanted.values()]).greaterThan(amount)) {
    throw validation(`You applied ${money(sum([...wanted.values()]))} but received only ${money(amount)}.`);
  }
  return withDocNoConflict(data.docNo, () =>
    withCompany(actor.companyId, async (tx) => {
      const customer = await loadCustomer(tx, actor.companyId, data.customerId);
      await assertMoneyAccount(tx, actor.companyId, data.depositAccountId, true);
      const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
      const home = company.homeCurrency;
      const currency = (data.currency ?? customer.currency ?? home).toUpperCase();
      let rate = new Decimal(1);
      if (currency !== home) {
        if (data.exchangeRate) {
          rate = parseAmount(data.exchangeRate, { maxDecimals: 8, label: "Exchange rate" });
          if (rate.lte(0)) throw validation("Exchange rate must be greater than zero.");
        } else {
          const foundRate = await getExchangeRate(tx, actor.companyId, currency, home, date);
          if (!foundRate) throw validation(`No exchange rate found for ${currency} to ${home} on ${date}. Please enter an exchange rate.`);
          rate = foundRate;
        }
      }
      const invoices = await validatePaymentApplications(tx, actor.companyId, customer.id, wanted, new Map(), currency);
      const withheld = await planInvoiceDeductions(tx, actor, date, currency, invoices, wanted, data.deductions);

      const fxLines: PostingLine[] = [];
      const ar = await systemAccountId(tx, actor.companyId, "ACCOUNTS_RECEIVABLE");
      if (currency !== home) {
        const fxAccountId = await systemAccountId(tx, actor.companyId, "FX_GAIN_LOSS");
        const homeDp = currencyDecimals(home);
        for (const inv of invoices) {
          const applied = wanted.get(inv.id);
          if (!applied || applied.isZero()) continue;
          const invRate = new Decimal(inv.exchangeRate.toString());
          if (invRate.equals(rate)) continue;
          const deltaRate = rate.minus(invRate);
          const homeDelta = applied.times(deltaRate).toDecimalPlaces(homeDp, Decimal.ROUND_HALF_UP);
          if (homeDelta.isZero()) continue;

          if (homeDelta.greaterThan(0)) {
            fxLines.push(
              { accountId: ar, homeDebit: homeDelta, customerId: customer.id, description: `Realized FX gain: ${inv.docNo}` },
              { accountId: fxAccountId, homeCredit: homeDelta, description: `Realized FX gain: ${inv.docNo}` },
            );
          } else {
            const absDelta = homeDelta.abs();
            fxLines.push(
              { accountId: ar, homeCredit: absDelta, customerId: customer.id, description: `Realized FX loss: ${inv.docNo}` },
              { accountId: fxAccountId, homeDebit: absDelta, description: `Realized FX loss: ${inv.docNo}` },
            );
          }
        }
      }

      const docNo = data.docNo || (await nextDocNo(tx, actor.companyId, "PAYMENT"));
      const doc = await tx.document.create({
        data: {
          companyId: actor.companyId, type: "PAYMENT", docNo, docDate: parseISODate(date), status: "POSTED",
          currency, exchangeRate: rate, customerId: customer.id, depositAccountId: data.depositAccountId,
          paymentMethod: data.paymentMethod, referenceNo: data.referenceNo, memo: data.memo,
          total: amount, balance: amount, withholdingTotal: withheld.totals.total, createdBy: actor.userId,
        },
      });
      const entry = await postPayment(
        tx, actor,
        { id: doc.id, docNo, date, currency, exchangeRate: rate, customerId: customer.id, customerName: customer.name, depositAccountId: data.depositAccountId, amount },
        1, data.closingOverride, withheld, fxLines,
      );
      await tx.document.update({ where: { id: doc.id }, data: { currentJournalEntryId: entry.id } });
      await recordDeductions(tx, actor, { paymentId: doc.id, version: 1, side: "SALES", date, partyId: customer.id, planned: withheld.planned });
      await createApplications(tx, actor, doc.id, date, invoices, wanted);
      await recomputeBalances(tx, actor.companyId, [doc.id, ...wanted.keys()]);
      const unapplied = amount.minus(sum([...wanted.values()]));
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "payment.create", entityType: "document", entityId: doc.id,
        summary: `Received payment ${docNo} of ${money(amount)} from ${customer.name} (ledger entry ${entry.entryNo})${unapplied.isZero() ? "" : `; ${money(unapplied)} unapplied`}`,
        newValue: {
          date, amount: money(amount), customer: customer.name,
          applied: invoices.map((i) => ({ invoice: i.docNo, amount: money(wanted.get(i.id)!) })),
        },
      });
      return { documentId: doc.id, docNo, entryNo: entry.entryNo, unapplied: money(unapplied) };
    }),
  );
}

/** Edit a payment: reverse + repost, and replace the invoices it is applied to. */
export async function updatePayment(actor: Actor, id: string, input: PaymentInput) {
  assertCan(actor, "sales.manage");
  const data = parse(paymentSchema, input);
  const date = isoDate(data.date, "payment date");
  const amount = parseAmount(data.amount, { maxDecimals: 2, label: "Amount received" });
  if (amount.isZero()) throw validation("Enter the amount received. To cancel the payment, void it.");
  const wanted = amounts(data.applications, (a) => a.invoiceId, "Payment amount");
  return withDocNoConflict(data.docNo, () =>
    withCompany(actor.companyId, async (tx) => {
      const doc = await loadDocument(tx, actor, id, ["PAYMENT"]);
      await guardBankLocked(tx, actor.companyId, doc, "edit");
      if (doc.status === "VOID") throw validation("This payment has been voided and can no longer be changed.");
      const apps = await tx.application.findMany({ where: { companyId: actor.companyId, sourceDocumentId: id }, include: { target: true } });
      const refundApps = apps.filter((a) => a.target.type === "REFUND");
      const invoiceApps = apps.filter((a) => a.target.type === "INVOICE");
      const refunded = sum(refundApps.map((a) => a.amount));
      if (refundApps.length && data.customerId !== doc.customerId) {
        throw validation("Part of this payment has been refunded, so its customer cannot be changed.");
      }
      if (sum([...wanted.values()]).plus(refunded).greaterThan(amount)) {
        throw validation(`You applied ${money(sum([...wanted.values()]).plus(refunded))} (including refunds) but received only ${money(amount)}.`);
      }
      const customer = await loadCustomer(tx, actor.companyId, data.customerId, doc.customerId);
      await assertMoneyAccount(tx, actor.companyId, data.depositAccountId, true);
      const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
      const home = company.homeCurrency;
      const currency = (data.currency ?? doc.currency).toUpperCase();
      let rate = doc.exchangeRate;
      if (data.exchangeRate) {
        rate = parseAmount(data.exchangeRate, { maxDecimals: 8, label: "Exchange rate" });
        if (rate.lte(0)) throw validation("Exchange rate must be greater than zero.");
      } else if (currency !== doc.currency) {
        if (currency === home) {
          rate = new Decimal(1);
        } else {
          const foundRate = await getExchangeRate(tx, actor.companyId, currency, home, date);
          if (!foundRate) throw validation(`No exchange rate found for ${currency} to ${home} on ${date}. Please enter an exchange rate.`);
          rate = foundRate;
        }
      }
      const own = new Map(invoiceApps.map((a) => [a.targetDocumentId, a.amount]));
      if (data.customerId !== doc.customerId) own.clear();
      const invoices = await validatePaymentApplications(tx, actor.companyId, customer.id, wanted, own, currency);
      const withheld = await planInvoiceDeductions(tx, actor, date, currency, invoices, wanted, data.deductions);
      await supersedeDeductions(tx, actor, id, "edit");

      const fxLines: PostingLine[] = [];
      const ar = await systemAccountId(tx, actor.companyId, "ACCOUNTS_RECEIVABLE");
      if (currency !== home) {
        const fxAccountId = await systemAccountId(tx, actor.companyId, "FX_GAIN_LOSS");
        const homeDp = currencyDecimals(home);
        for (const inv of invoices) {
          const applied = wanted.get(inv.id);
          if (!applied || applied.isZero()) continue;
          const invRate = new Decimal(inv.exchangeRate.toString());
          if (invRate.equals(rate)) continue;
          const deltaRate = rate.minus(invRate);
          const homeDelta = applied.times(deltaRate).toDecimalPlaces(homeDp, Decimal.ROUND_HALF_UP);
          if (homeDelta.isZero()) continue;

          if (homeDelta.greaterThan(0)) {
            fxLines.push(
              { accountId: ar, homeDebit: homeDelta, customerId: customer.id, description: `Realized FX gain: ${inv.docNo}` },
              { accountId: fxAccountId, homeCredit: homeDelta, description: `Realized FX gain: ${inv.docNo}` },
            );
          } else {
            const absDelta = homeDelta.abs();
            fxLines.push(
              { accountId: ar, homeCredit: absDelta, customerId: customer.id, description: `Realized FX loss: ${inv.docNo}` },
              { accountId: fxAccountId, homeDebit: absDelta, description: `Realized FX loss: ${inv.docNo}` },
            );
          }
        }
      }

      const before = {
        date: toISODate(doc.docDate), amount: money(doc.total),
        applied: invoiceApps.map((a) => ({ invoice: a.target.docNo, amount: money(a.amount) })),
      };
      await tx.application.deleteMany({ where: { id: { in: invoiceApps.map((a) => a.id) } } });
      const reversal = await reverseEntry(tx, {
        actor, entryId: doc.currentJournalEntryId!, closingOverride: data.closingOverride,
        memo: `Reversal: payment ${doc.docNo} edited`,
      });
      const version = doc.version + 1;
      const docNo = data.docNo || doc.docNo;
      await tx.document.update({
        where: { id },
        data: {
          docNo, docDate: parseISODate(date), currency, exchangeRate: rate, customerId: customer.id, depositAccountId: data.depositAccountId,
          paymentMethod: data.paymentMethod, referenceNo: data.referenceNo, memo: data.memo, total: amount,
          balance: amount.minus(refunded), // invoice applications were removed above; re-added below
          withholdingTotal: withheld.totals.total,
          version,
        },
      });
      const entry = await postPayment(
        tx, actor,
        { id, docNo, date, currency, exchangeRate: rate, customerId: customer.id, customerName: customer.name, depositAccountId: data.depositAccountId, amount },
        version, data.closingOverride, withheld, fxLines,
      );
      await tx.document.update({ where: { id }, data: { currentJournalEntryId: entry.id } });
      await recordDeductions(tx, actor, { paymentId: id, version, side: "SALES", date, partyId: customer.id, planned: withheld.planned });
      await createApplications(tx, actor, id, date, invoices, wanted);
      if (refundApps.length) {
        await tx.$executeRaw`UPDATE applications SET applied_date = GREATEST(applied_date, ${date}::date) WHERE source_document_id = ${id}::uuid`;
      }
      await recomputeBalances(tx, actor.companyId, [id, ...invoiceApps.map((a) => a.targetDocumentId), ...wanted.keys()]);
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "payment.update", entityType: "document", entityId: id,
        summary: `Edited payment ${docNo}: reversed by entry ${reversal.entryNo}, new entry ${entry.entryNo}`,
        oldValue: before,
        newValue: { date, amount: money(amount), applied: invoices.map((i) => ({ invoice: i.docNo, amount: money(wanted.get(i.id)!) })) },
      });
      return { documentId: id, docNo, entryNo: entry.entryNo, version };
    }),
  );
}

/** Void a payment: reverse it; the invoices it paid become open again. */
export async function voidPayment(actor: Actor, id: string, closingOverride?: ClosingOverrideInput | null) {
  assertCan(actor, "sales.manage");
  return withCompany(actor.companyId, async (tx) => {
    const doc = await loadDocument(tx, actor, id, ["PAYMENT"]);
    await guardBankLocked(tx, actor.companyId, doc, "void");
    if (doc.status === "VOID") throw validation("This payment has already been voided.");
    const apps = await tx.application.findMany({ where: { companyId: actor.companyId, sourceDocumentId: id }, include: { target: true } });
    if (apps.some((a) => a.target.type === "REFUND")) throw validation("Part of this payment has been refunded. Void the refund first.");
    await supersedeDeductions(tx, actor, id, "void");
    await tx.application.deleteMany({ where: { id: { in: apps.map((a) => a.id) } } });
    const reversal = await reverseEntry(tx, { actor, entryId: doc.currentJournalEntryId!, closingOverride, memo: `Reversal: payment ${doc.docNo} voided` });
    await tx.document.update({ where: { id }, data: { status: "VOID", balance: 0, voidedAt: new Date(), voidedBy: actor.userId } });
    await recomputeBalances(tx, actor.companyId, apps.map((a) => a.targetDocumentId));
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "payment.void", entityType: "document", entityId: id,
      summary: `Voided payment ${doc.docNo} (reversing entry ${reversal.entryNo})`,
      oldValue: { status: "POSTED", applied: apps.map((a) => ({ invoice: a.target.docNo, amount: money(a.amount) })) },
      newValue: { status: "VOID" },
    });
    return { documentId: id, reversalEntryNo: reversal.entryNo };
  });
}

// ───────────────────────── Apply credits ─────────────────────────

/** Validate credits (unapplied payments / credit notes) of one customer. */
async function loadCredits(tx: Tx, companyId: string, customerId: string, wanted: Map<string, Decimal>, expectedCurrency?: string) {
  const credits = await tx.document.findMany({ where: { companyId, id: { in: [...wanted.keys()] } } });
  for (const [id, amount] of wanted) {
    const c = credits.find((d) => d.id === id);
    if (!c || (c.type !== "PAYMENT" && c.type !== "CREDIT_NOTE")) throw validation("Credit not found.");
    if (c.customerId !== customerId) throw validation(`${DOC_LABEL[c.type]} ${c.docNo} belongs to another customer.`);
    if (c.status !== "POSTED") throw validation(`${DOC_LABEL[c.type]} ${c.docNo} is void.`);
    if (expectedCurrency && c.currency !== expectedCurrency) {
      throw validation(`${DOC_LABEL[c.type]} ${c.docNo} is in ${c.currency}, but invoice is in ${expectedCurrency}.`);
    }
    if (amount.greaterThan(c.balance)) {
      throw validation(`${DOC_LABEL[c.type]} ${c.docNo} has only ${money(c.balance)} available; you applied ${money(amount)}.`);
    }
  }
  return credits;
}

/**
 * Apply unapplied payments or credit notes to an invoice. The ledger is not
 * touched (AR was already credited); the applied date counts for open
 * balances and, from Phase 7, for cash-basis reports — so it respects the closing date.
 */
export async function applyCredits(actor: Actor, input: ApplyCreditsInput) {
  assertCan(actor, "sales.manage");
  const data = parse(applyCreditsSchema, input);
  const date = isoDate(data.date, "date");
  const wanted = amounts(data.credits, (c) => c.documentId, "Amount to apply");
  if (wanted.size === 0) throw validation("Enter an amount to apply.");
  return withCompany(actor.companyId, async (tx) => {
    const invoice = await loadDocument(tx, actor, data.invoiceId, ["INVOICE"]);
    if (invoice.status !== "POSTED") throw validation("This invoice is void.");
    const credits = await loadCredits(tx, actor.companyId, invoice.customerId!, wanted, invoice.currency);
    const total = sum([...wanted.values()]);
    if (total.greaterThan(invoice.balance)) {
      throw validation(`The invoice has only ${money(invoice.balance)} open; you applied ${money(total)}.`);
    }
    const audit: { credit: string; amount: string; date: string }[] = [];
    for (const [creditId, amount] of wanted) {
      const credit = credits.find((c) => c.id === creditId)!;
      const appliedDate = maxDate(date, toISODate(invoice.docDate), toISODate(credit.docDate));
      await checkClosingDate(tx, actor, appliedDate, data.closingOverride);
      const existing = await tx.application.findUnique({
        where: { sourceDocumentId_targetDocumentId: { sourceDocumentId: creditId, targetDocumentId: invoice.id } },
      });
      if (existing) {
        await tx.application.update({
          where: { id: existing.id },
          data: { amount: existing.amount.plus(amount), appliedDate: parseISODate(maxDate(appliedDate, toISODate(existing.appliedDate))) },
        });
      } else {
        await tx.application.create({
          data: {
            companyId: actor.companyId, sourceDocumentId: creditId, targetDocumentId: invoice.id, amount,
            appliedDate: parseISODate(appliedDate), createdBy: actor.userId,
          },
        });
      }
      audit.push({ credit: `${DOC_LABEL[credit.type]} ${credit.docNo}`, amount: money(amount), date: appliedDate });
    }
    await recomputeBalances(tx, actor.companyId, [invoice.id, ...wanted.keys()]);
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "credit.apply", entityType: "document", entityId: invoice.id,
      summary: `Applied credits of ${money(total)} to invoice ${invoice.docNo}`,
      newValue: { applied: audit },
    });
    return { invoiceId: invoice.id, applied: money(total) };
  });
}

// ───────────────────────── Refunds ─────────────────────────

/** Refund a customer's unapplied credit (payment or credit note) in cash. */
export async function createRefund(actor: Actor, input: RefundInput) {
  assertCan(actor, "sales.manage");
  const data = parse(refundSchema, input);
  const date = isoDate(data.date, "refund date");
  const wanted = amounts(data.credits, (c) => c.documentId, "Refund amount");
  if (wanted.size === 0) throw validation("Enter the amount to refund.");
  const total = sum([...wanted.values()]);
  return withDocNoConflict(data.docNo, () =>
    withCompany(actor.companyId, async (tx) => {
      const customer = await loadCustomer(tx, actor.companyId, data.customerId);
      await assertMoneyAccount(tx, actor.companyId, data.depositAccountId, false);
      const credits = await loadCredits(tx, actor.companyId, customer.id, wanted);
      const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
      const currency = credits[0]?.currency ?? company.homeCurrency;
      if (credits.some((c) => c.currency !== currency)) throw validation("All credits in a refund must have the same currency.");
      let rate = new Decimal(1);
      if (currency !== company.homeCurrency) {
        const foundRate = await getExchangeRate(tx, actor.companyId, currency, company.homeCurrency, date);
        if (!foundRate) throw validation(`No exchange rate found for ${currency} on ${date}.`);
        rate = foundRate;
      }
      const docNo = data.docNo || (await nextDocNo(tx, actor.companyId, "REFUND"));
      const doc = await tx.document.create({
        data: {
          companyId: actor.companyId, type: "REFUND", docNo, docDate: parseISODate(date), status: "POSTED",
          currency, exchangeRate: rate, customerId: customer.id, depositAccountId: data.depositAccountId,
          paymentMethod: data.paymentMethod, referenceNo: data.referenceNo, memo: data.memo,
          total, balance: total, createdBy: actor.userId,
        },
      });
      const ar = await systemAccountId(tx, actor.companyId, "ACCOUNTS_RECEIVABLE");
      const entry = await postTransaction(tx, {
        actor, source: { type: "REFUND", id: doc.id, version: 1 }, date,
        currency, exchangeRate: rate,
        memo: `Refund ${docNo} – ${customer.name}`,
        lines: [
          { accountId: ar, debit: total, customerId: customer.id },
          { accountId: data.depositAccountId, credit: total },
        ],
        closingOverride: data.closingOverride,
      });
      await tx.document.update({ where: { id: doc.id }, data: { currentJournalEntryId: entry.id } });
      for (const [creditId, amount] of wanted) {
        const credit = credits.find((c) => c.id === creditId)!;
        await tx.application.create({
          data: {
            companyId: actor.companyId, sourceDocumentId: creditId, targetDocumentId: doc.id, amount,
            appliedDate: parseISODate(maxDate(date, toISODate(credit.docDate))), createdBy: actor.userId,
          },
        });
      }
      await recomputeBalances(tx, actor.companyId, [doc.id, ...wanted.keys()]);
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "refund.create", entityType: "document", entityId: doc.id,
        summary: `Refunded ${money(total)} to ${customer.name} (refund ${docNo}, ledger entry ${entry.entryNo})`,
        newValue: { date, total: money(total), credits: credits.map((c) => ({ credit: `${DOC_LABEL[c.type]} ${c.docNo}`, amount: money(wanted.get(c.id)!) })) },
      });
      return { documentId: doc.id, docNo, entryNo: entry.entryNo };
    }),
  );
}

export async function voidRefund(actor: Actor, id: string, closingOverride?: ClosingOverrideInput | null) {
  assertCan(actor, "sales.manage");
  return withCompany(actor.companyId, async (tx) => {
    const doc = await loadDocument(tx, actor, id, ["REFUND"]);
    await guardBankLocked(tx, actor.companyId, doc, "void");
    if (doc.status === "VOID") throw validation("This refund has already been voided.");
    const apps = await tx.application.findMany({ where: { companyId: actor.companyId, targetDocumentId: id }, include: { source: true } });
    await tx.application.deleteMany({ where: { id: { in: apps.map((a) => a.id) } } });
    const reversal = await reverseEntry(tx, { actor, entryId: doc.currentJournalEntryId!, closingOverride, memo: `Reversal: refund ${doc.docNo} voided` });
    await tx.document.update({ where: { id }, data: { status: "VOID", balance: 0, voidedAt: new Date(), voidedBy: actor.userId } });
    await recomputeBalances(tx, actor.companyId, apps.map((a) => a.sourceDocumentId));
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "refund.void", entityType: "document", entityId: id,
      summary: `Voided refund ${doc.docNo} (reversing entry ${reversal.entryNo}); the credit is available again`,
      oldValue: { status: "POSTED", credits: apps.map((a) => ({ credit: `${DOC_LABEL[a.source.type]} ${a.source.docNo}`, amount: money(a.amount) })) },
      newValue: { status: "VOID" },
    });
    return { documentId: id, reversalEntryNo: reversal.entryNo };
  });
}
