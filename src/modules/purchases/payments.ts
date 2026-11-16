import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, validation } from "@/lib/errors";
import { guardBankLocked } from "@/modules/banking/common";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, toISODate } from "@/ledger/dates";
import { Decimal, parseAmount, sum, ZERO } from "@/ledger/money";
import { checkClosingDate, postTransaction, type ClosingOverrideInput } from "@/ledger/postTransaction";
import { reverseEntry } from "@/ledger/reverseEntry";
import { nextDocNo } from "@/ledger/sequences";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import {
  deductionAccounts, deductionInputSchema, deductionTotals, planPurchaseDeductions, recordDeductions, supersedeDeductions,
  type DeductionAccounts, type DeductionTotals, type PlannedDeduction,
} from "@/modules/tax/withholding/deductions";
import {
  amountMap,
  assertPayFromAccount,
  closingOverrideSchema,
  DOC_LABEL,
  isoDate,
  loadDocument,
  loadVendor,
  maxDate,
  money,
  optionalText,
  recomputeBalances,
  systemAccountId,
} from "./common";

/**
 * Pay bills and apply vendor credits.
 *
 * Posting:
 *   Bill payment   Dr Accounts Payable (vendor)   Cr Bank / Credit Card
 *
 * Mirror of receive-payment: the payment debits AP in full; which bills it
 * settles is recorded in the applications table, and any part not applied
 * stays as an unapplied credit with the vendor (a prepayment). Applications
 * never touch the ledger.
 */

const paymentSchema = z.object({
  vendorId: z.uuid("Choose a vendor"),
  date: z.string(),
  docNo: z.string().trim().max(30).optional(),
  amount: z.string().trim().min(1, "Enter the amount paid"),
  paymentAccountId: z.uuid("Choose the account the payment is made from"),
  paymentMethod: optionalText(60),
  /** Cheque number / transfer reference. */
  referenceNo: optionalText(60),
  memo: optionalText(1000),
  applications: z.array(z.object({ billId: z.uuid(), amount: z.string().trim() })).max(1000).default([]),
  /** Optional VDS / TDS withheld from the vendor (only while those features are on). `amount` stays the gross settled. */
  deductions: z.array(deductionInputSchema).max(2000).default([]),
  closingOverride: closingOverrideSchema,
});
export type BillPaymentInput = z.input<typeof paymentSchema>;

const applyCreditsSchema = z.object({
  billId: z.uuid(),
  date: z.string(),
  credits: z.array(z.object({ documentId: z.uuid(), amount: z.string().trim() })).min(1, "Choose a credit to apply").max(500),
  closingOverride: closingOverrideSchema,
});
export type ApplyVendorCreditsInput = z.input<typeof applyCreditsSchema>;

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  return parsed.data;
}

async function withDocNoConflict<T>(docNo: string | undefined, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`Number ${docNo} is already in use.`);
    throw e;
  }
}

/** Validate the bills a payment is applied to; `ownApplied` is what THIS payment already applied (on edit). */
async function validateBillApplications(
  tx: Tx, companyId: string, vendorId: string, wanted: Map<string, Decimal>, ownApplied: Map<string, Decimal>,
) {
  const bills = wanted.size ? await tx.document.findMany({ where: { companyId, id: { in: [...wanted.keys()] } } }) : [];
  for (const [billId, amount] of wanted) {
    const bill = bills.find((d) => d.id === billId);
    if (!bill || bill.type !== "BILL") throw validation("Bill not found.");
    if (bill.vendorId !== vendorId) throw validation(`Bill ${bill.docNo} belongs to another vendor.`);
    if (bill.status !== "POSTED") throw validation(`Bill ${bill.docNo} is void.`);
    const open = bill.balance.plus(ownApplied.get(billId) ?? ZERO);
    if (amount.greaterThan(open)) throw validation(`Bill ${bill.docNo} has only ${money(open)} open; you applied ${money(amount)}.`);
  }
  return bills;
}

async function postBillPayment(
  tx: Tx, actor: Actor,
  doc: { id: string; docNo: string; date: string; vendorId: string; vendorName: string; paymentAccountId: string; amount: Decimal },
  version: number, closingOverride: ClosingOverrideInput | null | undefined,
  withheld: { totals: DeductionTotals; accounts: DeductionAccounts },
) {
  const ap = await systemAccountId(tx, actor.companyId, "ACCOUNTS_PAYABLE");
  const cash = doc.amount.minus(withheld.totals.total);
  return postTransaction(tx, {
    actor,
    source: { type: "BILL_PAYMENT", id: doc.id, version },
    date: doc.date,
    memo: `Bill payment ${doc.docNo} – ${doc.vendorName}`,
    lines: [
      // AP is debited in full; VDS and TDS are owed to the government (L3, L4).
      { accountId: ap, debit: doc.amount, vendorId: doc.vendorId },
      ...(cash.greaterThan(0) ? [{ accountId: doc.paymentAccountId, credit: cash }] : []),
      ...(withheld.totals.vds.greaterThan(0) ? [{ accountId: withheld.accounts.vds!, credit: withheld.totals.vds, description: "VDS withheld" }] : []),
      ...(withheld.totals.tds.greaterThan(0) ? [{ accountId: withheld.accounts.tds!, credit: withheld.totals.tds, description: "TDS withheld" }] : []),
    ],
    closingOverride,
  });
}

async function planBillDeductions(
  tx: Tx, actor: Actor, vendor: { id: string; hasReturnProof: boolean }, date: string, currency: string,
  bills: { id: string; docNo: string; total: Decimal; taxTotal: Decimal }[], wanted: Map<string, Decimal>, inputs: BillPaymentDeductions,
) {
  const planned: PlannedDeduction[] = await planPurchaseDeductions(tx, actor, { date, currency, hasReturnProof: vendor.hasReturnProof, bills, wanted, inputs });
  return { planned, totals: deductionTotals(planned), accounts: await deductionAccounts(tx, actor.companyId, "PURCHASES", planned) };
}
type BillPaymentDeductions = z.output<typeof paymentSchema>["deductions"];

async function createApplications(
  tx: Tx, actor: Actor, sourceId: string, sourceDate: string,
  targets: { id: string; docDate: Date }[], wanted: Map<string, Decimal>,
) {
  for (const [targetId, amount] of wanted) {
    const target = targets.find((t) => t.id === targetId)!;
    await tx.application.create({
      data: {
        companyId: actor.companyId, sourceDocumentId: sourceId, targetDocumentId: targetId, amount,
        // An application is never dated before either document.
        appliedDate: parseISODate(maxDate(sourceDate, toISODate(target.docDate))), createdBy: actor.userId,
      },
    });
  }
}

export async function payBills(actor: Actor, input: BillPaymentInput) {
  assertCan(actor, "purchases.manage");
  const data = parse(paymentSchema, input);
  const date = isoDate(data.date, "payment date");
  const amount = parseAmount(data.amount, { maxDecimals: 2, label: "Amount paid" });
  if (amount.isZero()) throw validation("Enter the amount paid.");
  const wanted = amountMap(data.applications, (a) => a.billId, "Payment amount");
  if (sum([...wanted.values()]).greaterThan(amount)) {
    throw validation(`You applied ${money(sum([...wanted.values()]))} but paid only ${money(amount)}.`);
  }
  return withDocNoConflict(data.docNo, () =>
    withCompany(actor.companyId, async (tx) => {
      const vendor = await loadVendor(tx, actor.companyId, data.vendorId);
      await assertPayFromAccount(tx, actor.companyId, data.paymentAccountId, true);
      const bills = await validateBillApplications(tx, actor.companyId, vendor.id, wanted, new Map());
      const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
      const withheld = await planBillDeductions(tx, actor, vendor, date, company.homeCurrency, bills, wanted, data.deductions);
      const docNo = data.docNo || (await nextDocNo(tx, actor.companyId, "BILL_PAYMENT"));
      const doc = await tx.document.create({
        data: {
          companyId: actor.companyId, type: "BILL_PAYMENT", docNo, docDate: parseISODate(date), status: "POSTED",
          currency: company.homeCurrency, vendorId: vendor.id, depositAccountId: data.paymentAccountId,
          paymentMethod: data.paymentMethod, referenceNo: data.referenceNo, memo: data.memo,
          total: amount, balance: amount, withholdingTotal: withheld.totals.total, createdBy: actor.userId,
        },
      });
      const entry = await postBillPayment(
        tx, actor, { id: doc.id, docNo, date, vendorId: vendor.id, vendorName: vendor.name, paymentAccountId: data.paymentAccountId, amount },
        1, data.closingOverride, withheld,
      );
      await tx.document.update({ where: { id: doc.id }, data: { currentJournalEntryId: entry.id } });
      await recordDeductions(tx, actor, { paymentId: doc.id, version: 1, side: "PURCHASES", date, partyId: vendor.id, planned: withheld.planned });
      await createApplications(tx, actor, doc.id, date, bills, wanted);
      await recomputeBalances(tx, actor.companyId, [doc.id, ...wanted.keys()]);
      const unapplied = amount.minus(sum([...wanted.values()]));
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "bill_payment.create", entityType: "document", entityId: doc.id,
        summary: `Paid ${money(amount)} to ${vendor.name} (bill payment ${docNo}, ledger entry ${entry.entryNo})${unapplied.isZero() ? "" : `; ${money(unapplied)} unapplied`}`,
        newValue: {
          date, amount: money(amount), vendor: vendor.name, applied: bills.map((b) => ({ bill: b.docNo, amount: money(wanted.get(b.id)!) })),
          ...(withheld.planned.length ? { vds: money(withheld.totals.vds), tds: money(withheld.totals.tds), cashPaid: money(amount.minus(withheld.totals.total)) } : {}),
        },
      });
      return { documentId: doc.id, docNo, entryNo: entry.entryNo, unapplied: money(unapplied) };
    }),
  );
}

/** Edit a bill payment: reverse + repost, and replace the bills it is applied to. */
export async function updateBillPayment(actor: Actor, id: string, input: BillPaymentInput) {
  assertCan(actor, "purchases.manage");
  const data = parse(paymentSchema, input);
  const date = isoDate(data.date, "payment date");
  const amount = parseAmount(data.amount, { maxDecimals: 2, label: "Amount paid" });
  if (amount.isZero()) throw validation("Enter the amount paid. To cancel the payment, void it.");
  const wanted = amountMap(data.applications, (a) => a.billId, "Payment amount");
  if (sum([...wanted.values()]).greaterThan(amount)) {
    throw validation(`You applied ${money(sum([...wanted.values()]))} but paid only ${money(amount)}.`);
  }
  return withDocNoConflict(data.docNo, () =>
    withCompany(actor.companyId, async (tx) => {
      const doc = await loadDocument(tx, actor, id, ["BILL_PAYMENT"]);
      await guardBankLocked(tx, actor.companyId, doc, "edit");
      if (doc.status === "VOID") throw validation("This bill payment has been voided and can no longer be changed.");
      const vendor = await loadVendor(tx, actor.companyId, data.vendorId, doc.vendorId);
      await assertPayFromAccount(tx, actor.companyId, data.paymentAccountId, true);
      const apps = await tx.application.findMany({ where: { companyId: actor.companyId, sourceDocumentId: id }, include: { target: true } });
      const own = data.vendorId === doc.vendorId ? new Map(apps.map((a) => [a.targetDocumentId, a.amount])) : new Map<string, Decimal>();
      const bills = await validateBillApplications(tx, actor.companyId, vendor.id, wanted, own);
      const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
      const withheld = await planBillDeductions(tx, actor, vendor, date, company.homeCurrency, bills, wanted, data.deductions);
      await supersedeDeductions(tx, actor, id, "edit");
      const before = {
        date: toISODate(doc.docDate), amount: money(doc.total),
        applied: apps.map((a) => ({ bill: a.target.docNo, amount: money(a.amount) })),
      };
      await tx.application.deleteMany({ where: { id: { in: apps.map((a) => a.id) } } });
      const reversal = await reverseEntry(tx, {
        actor, entryId: doc.currentJournalEntryId!, closingOverride: data.closingOverride,
        memo: `Reversal: bill payment ${doc.docNo} edited`,
      });
      const version = doc.version + 1;
      const docNo = data.docNo || doc.docNo;
      await tx.document.update({
        where: { id },
        data: {
          docNo, docDate: parseISODate(date), vendorId: vendor.id, depositAccountId: data.paymentAccountId,
          paymentMethod: data.paymentMethod, referenceNo: data.referenceNo, memo: data.memo,
          total: amount, balance: amount, // applications were removed above; re-added below
          withholdingTotal: withheld.totals.total,
          version,
        },
      });
      const entry = await postBillPayment(
        tx, actor, { id, docNo, date, vendorId: vendor.id, vendorName: vendor.name, paymentAccountId: data.paymentAccountId, amount },
        version, data.closingOverride, withheld,
      );
      await tx.document.update({ where: { id }, data: { currentJournalEntryId: entry.id } });
      await recordDeductions(tx, actor, { paymentId: id, version, side: "PURCHASES", date, partyId: vendor.id, planned: withheld.planned });
      await createApplications(tx, actor, id, date, bills, wanted);
      await recomputeBalances(tx, actor.companyId, [id, ...apps.map((a) => a.targetDocumentId), ...wanted.keys()]);
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "bill_payment.update", entityType: "document", entityId: id,
        summary: `Edited bill payment ${docNo}: reversed by entry ${reversal.entryNo}, new entry ${entry.entryNo}`,
        oldValue: before,
        newValue: { date, amount: money(amount), applied: bills.map((b) => ({ bill: b.docNo, amount: money(wanted.get(b.id)!) })) },
      });
      return { documentId: id, docNo, entryNo: entry.entryNo, version };
    }),
  );
}

/** Void a bill payment: reverse it; the bills it paid become open again. */
export async function voidBillPayment(actor: Actor, id: string, closingOverride?: ClosingOverrideInput | null) {
  assertCan(actor, "purchases.manage");
  return withCompany(actor.companyId, async (tx) => {
    const doc = await loadDocument(tx, actor, id, ["BILL_PAYMENT"]);
    await guardBankLocked(tx, actor.companyId, doc, "void");
    if (doc.status === "VOID") throw validation("This bill payment has already been voided.");
    await supersedeDeductions(tx, actor, id, "void");
    const apps = await tx.application.findMany({ where: { companyId: actor.companyId, sourceDocumentId: id }, include: { target: true } });
    await tx.application.deleteMany({ where: { id: { in: apps.map((a) => a.id) } } });
    const reversal = await reverseEntry(tx, { actor, entryId: doc.currentJournalEntryId!, closingOverride, memo: `Reversal: bill payment ${doc.docNo} voided` });
    await tx.document.update({ where: { id }, data: { status: "VOID", balance: 0, voidedAt: new Date(), voidedBy: actor.userId } });
    await recomputeBalances(tx, actor.companyId, apps.map((a) => a.targetDocumentId));
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "bill_payment.void", entityType: "document", entityId: id,
      summary: `Voided bill payment ${doc.docNo} (reversing entry ${reversal.entryNo})`,
      oldValue: { status: "POSTED", applied: apps.map((a) => ({ bill: a.target.docNo, amount: money(a.amount) })) },
      newValue: { status: "VOID" },
    });
    return { documentId: id, reversalEntryNo: reversal.entryNo };
  });
}

/**
 * Apply unapplied bill payments or vendor credits to a bill. The ledger is not
 * touched (AP was already debited); the applied date counts for open balances
 * and, from Phase 7, for cash-basis reports — so it respects the closing date.
 */
export async function applyVendorCredits(actor: Actor, input: ApplyVendorCreditsInput) {
  assertCan(actor, "purchases.manage");
  const data = parse(applyCreditsSchema, input);
  const date = isoDate(data.date, "date");
  const wanted = amountMap(data.credits, (c) => c.documentId, "Amount to apply");
  if (wanted.size === 0) throw validation("Enter an amount to apply.");
  return withCompany(actor.companyId, async (tx) => {
    const bill = await loadDocument(tx, actor, data.billId, ["BILL"]);
    if (bill.status !== "POSTED") throw validation("This bill is void.");
    const credits = await tx.document.findMany({ where: { companyId: actor.companyId, id: { in: [...wanted.keys()] } } });
    for (const [cid, amount] of wanted) {
      const c = credits.find((d) => d.id === cid);
      if (!c || (c.type !== "BILL_PAYMENT" && c.type !== "VENDOR_CREDIT")) throw validation("Credit not found.");
      if (c.vendorId !== bill.vendorId) throw validation(`${DOC_LABEL[c.type]} ${c.docNo} belongs to another vendor.`);
      if (c.status !== "POSTED") throw validation(`${DOC_LABEL[c.type]} ${c.docNo} is void.`);
      if (amount.greaterThan(c.balance)) throw validation(`${DOC_LABEL[c.type]} ${c.docNo} has only ${money(c.balance)} available; you applied ${money(amount)}.`);
    }
    const total = sum([...wanted.values()]);
    if (total.greaterThan(bill.balance)) throw validation(`The bill has only ${money(bill.balance)} open; you applied ${money(total)}.`);
    const audit: { credit: string; amount: string; date: string }[] = [];
    for (const [creditId, amount] of wanted) {
      const credit = credits.find((c) => c.id === creditId)!;
      const appliedDate = maxDate(date, toISODate(bill.docDate), toISODate(credit.docDate));
      await checkClosingDate(tx, actor, appliedDate, data.closingOverride);
      const existing = await tx.application.findUnique({
        where: { sourceDocumentId_targetDocumentId: { sourceDocumentId: creditId, targetDocumentId: bill.id } },
      });
      if (existing) {
        await tx.application.update({
          where: { id: existing.id },
          data: { amount: existing.amount.plus(amount), appliedDate: parseISODate(maxDate(appliedDate, toISODate(existing.appliedDate))) },
        });
      } else {
        await tx.application.create({
          data: { companyId: actor.companyId, sourceDocumentId: creditId, targetDocumentId: bill.id, amount, appliedDate: parseISODate(appliedDate), createdBy: actor.userId },
        });
      }
      audit.push({ credit: `${DOC_LABEL[credit.type]} ${credit.docNo}`, amount: money(amount), date: appliedDate });
    }
    await recomputeBalances(tx, actor.companyId, [bill.id, ...wanted.keys()]);
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "vendor_credit.apply", entityType: "document", entityId: bill.id,
      summary: `Applied credits of ${money(total)} to bill ${bill.docNo}`, newValue: { applied: audit },
    });
    return { billId: bill.id, applied: money(total) };
  });
}
