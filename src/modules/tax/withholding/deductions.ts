import { z } from "zod";
import type { Tx } from "@/lib/db";
import { validation } from "@/lib/errors";
import type { Actor } from "@/lib/rbac";
import { parseISODate } from "@/ledger/dates";
import { currencyDecimals, Decimal, parseAmount, sum, ZERO } from "@/ledger/money";
import { taxFeatureActiveOn } from "../common";
import { calculateWithholding, pickWithholdingRate } from "./engine";

/**
 * VDS and TDS/AIT on payments (CLAUDE.md L3, L4). Optional: with the feature off for the
 * payment date, deductions are refused and payments post exactly as before Phase 6.
 *
 * Bill payment (we withhold):   Dr AP (gross) | Cr Bank (gross − VDS − TDS), Cr VDS Payable, Cr TDS Payable
 * Customer payment (withheld from us):
 *                               Dr Bank (gross − VDS − AIT), Dr VDS Receivable, Dr Advance Income Tax | Cr AR (gross)
 * One payment can carry both VDS and TDS; each is recorded and shown separately.
 */

export const deductionInputSchema = z.object({
  /** The bill (bill payment) or invoice (customer payment) the deduction relates to. */
  documentId: z.uuid(),
  kind: z.enum(["VDS", "TDS"]),
  /** Bill payments: required (it holds the rate). Customer payments: optional, for reporting. */
  categoryId: z.uuid().nullish(),
  /** Bill payments: optional override of the calculated amount. Customer payments: the amount on the customer's certificate. */
  amount: z.string().trim().optional(),
});
export type DeductionInput = z.input<typeof deductionInputSchema>;

export interface PlannedDeduction {
  targetId: string;
  kind: "VDS" | "TDS";
  categoryId: string | null;
  baseAmount: Decimal;
  rateApplied: Decimal;
  amount: Decimal;
}

const FEATURE = { VDS: "VDS", TDS: "WITHHOLDING" } as const;
const FEATURE_NAME = { VDS: "VAT Deducted at Source (VDS)", TDS: "Income tax withholding (TDS / AIT)" } as const;
const KIND_NAME = { VDS: "VDS", TDS: "TDS" } as const;

async function assertFeatureOn(tx: Tx, companyId: string, kind: "VDS" | "TDS", date: Date) {
  if (!(await taxFeatureActiveOn(tx, companyId, FEATURE[kind], date))) {
    throw validation(`${FEATURE_NAME[kind]} is not switched on for this date.`);
  }
}

function checkDuplicates(inputs: DeductionInput[]) {
  const seen = new Set<string>();
  for (const i of inputs) {
    const k = `${i.documentId}:${i.kind}`;
    if (seen.has(k)) throw validation(`${KIND_NAME[i.kind]} is listed twice for the same document.`);
    seen.add(k);
  }
}

/** Never withhold more than the line settles. */
function checkTotals(planned: PlannedDeduction[], wanted: Map<string, Decimal>, label: (id: string) => string) {
  const byTarget = new Map<string, Decimal>();
  for (const p of planned) byTarget.set(p.targetId, (byTarget.get(p.targetId) ?? ZERO).plus(p.amount));
  for (const [id, total] of byTarget) {
    if (total.greaterThan(wanted.get(id) ?? ZERO)) throw validation(`The deductions on ${label(id)} are more than the amount applied to it.`);
  }
}

/** Bill payment: compute VDS / TDS per bill from the category rate in force on the payment date. */
export async function planPurchaseDeductions(
  tx: Tx,
  actor: Actor,
  p: {
    date: string; currency: string; hasReturnProof: boolean;
    bills: { id: string; docNo: string; total: Decimal; taxTotal: Decimal }[];
    wanted: Map<string, Decimal>;
    inputs: DeductionInput[];
  },
): Promise<PlannedDeduction[]> {
  if (p.inputs.length === 0) return [];
  checkDuplicates(p.inputs);
  const date = parseISODate(p.date, "payment date");
  const decimals = currencyDecimals(p.currency);
  const planned: PlannedDeduction[] = [];
  for (const input of p.inputs) {
    await assertFeatureOn(tx, actor.companyId, input.kind, date);
    const bill = p.bills.find((b) => b.id === input.documentId);
    const applied = p.wanted.get(input.documentId);
    if (!bill || !applied) throw validation("A deduction must relate to a bill this payment settles.");
    if (!input.categoryId) throw validation(`Choose a ${KIND_NAME[input.kind]} category for bill ${bill.docNo}.`);
    const cat = await tx.withholdingCategory.findFirst({ where: { id: input.categoryId, companyId: actor.companyId }, include: { rates: true } });
    if (!cat || cat.kind !== input.kind) throw validation(`Choose a ${KIND_NAME[input.kind]} category for bill ${bill.docNo}.`);
    if (!cat.isActive) throw validation(`Category ${cat.name} is inactive.`);
    const rate = pickWithholdingRate(cat.rates, date);
    if (!rate) throw validation(`Category ${cat.name} has no rate in force on ${p.date}.`);
    const calc = calculateWithholding({
      base: cat.base, applied, billTotal: bill.total, billVat: bill.taxTotal, rate, hasReturnProof: p.hasReturnProof, decimals,
    });
    let amount = calc.amount;
    if (input.amount !== undefined && input.amount !== "") {
      amount = parseAmount(input.amount, { maxDecimals: decimals, label: `${KIND_NAME[input.kind]} amount` });
    }
    planned.push({ targetId: bill.id, kind: input.kind, categoryId: cat.id, baseAmount: calc.baseAmount, rateApplied: calc.rateApplied, amount });
  }
  checkTotals(planned, p.wanted, (id) => `bill ${p.bills.find((b) => b.id === id)?.docNo ?? ""}`);
  return planned;
}

/** Customer payment: the customer deducted VDS / AIT; the amounts come from their certificate. */
export async function planSalesDeductions(
  tx: Tx,
  actor: Actor,
  p: {
    date: string; currency: string;
    invoices: { id: string; docNo: string }[];
    wanted: Map<string, Decimal>;
    inputs: DeductionInput[];
  },
): Promise<PlannedDeduction[]> {
  if (p.inputs.length === 0) return [];
  checkDuplicates(p.inputs);
  const date = parseISODate(p.date, "payment date");
  const decimals = currencyDecimals(p.currency);
  const planned: PlannedDeduction[] = [];
  for (const input of p.inputs) {
    await assertFeatureOn(tx, actor.companyId, input.kind, date);
    const inv = p.invoices.find((b) => b.id === input.documentId);
    if (!inv || !p.wanted.has(input.documentId)) throw validation("A deduction must relate to an invoice this payment settles.");
    if (input.amount === undefined || input.amount === "") throw validation(`Enter the ${KIND_NAME[input.kind]} the customer deducted on invoice ${inv.docNo}.`);
    const amount = parseAmount(input.amount, { maxDecimals: decimals, label: `${KIND_NAME[input.kind]} amount` });
    if (input.categoryId) {
      const cat = await tx.withholdingCategory.findFirst({ where: { id: input.categoryId, companyId: actor.companyId } });
      if (!cat || cat.kind !== input.kind) throw validation("Category not found.");
    }
    planned.push({ targetId: inv.id, kind: input.kind, categoryId: input.categoryId ?? null, baseAmount: ZERO, rateApplied: ZERO, amount });
  }
  checkTotals(planned, p.wanted, (id) => `invoice ${p.invoices.find((b) => b.id === id)?.docNo ?? ""}`);
  return planned;
}

export interface DeductionTotals {
  vds: Decimal;
  tds: Decimal;
  total: Decimal;
}

export function deductionTotals(planned: PlannedDeduction[]): DeductionTotals {
  const vds = sum(planned.filter((d) => d.kind === "VDS").map((d) => d.amount));
  const tds = sum(planned.filter((d) => d.kind === "TDS").map((d) => d.amount));
  return { vds, tds, total: vds.plus(tds) };
}

const ROLES = {
  PURCHASES: { VDS: "VDS_PAYABLE", TDS: "TDS_PAYABLE" },
  SALES: { VDS: "VDS_RECEIVABLE", TDS: "ADVANCE_INCOME_TAX" },
} as const;

export interface DeductionAccounts {
  vds: string | null;
  tds: string | null;
}

export async function deductionAccounts(tx: Tx, companyId: string, side: "PURCHASES" | "SALES", planned: PlannedDeduction[]): Promise<DeductionAccounts> {
  const find = async (kind: "VDS" | "TDS") => {
    if (!planned.some((d) => d.kind === kind && d.amount.greaterThan(0))) return null;
    const a = await tx.account.findFirst({ where: { companyId, systemRole: ROLES[side][kind] }, select: { id: true } });
    if (!a) throw new Error(`System account ${ROLES[side][kind]} is missing`);
    return a.id;
  };
  return { vds: await find("VDS"), tds: await find("TDS") };
}

/** Store the deductions of one version of a payment, each with an OUTSTANDING certificate. */
export async function recordDeductions(
  tx: Tx,
  actor: Actor,
  p: { paymentId: string; version: number; side: "PURCHASES" | "SALES"; date: string; partyId: string; planned: PlannedDeduction[] },
) {
  const taxDate = parseISODate(p.date, "payment date");
  for (const d of p.planned) {
    const accountRole = ROLES[p.side][d.kind];
    const account = await tx.account.findFirstOrThrow({ where: { companyId: actor.companyId, systemRole: accountRole }, select: { id: true } });
    const w = await tx.withholding.create({
      data: {
        companyId: actor.companyId, paymentDocumentId: p.paymentId, paymentVersion: p.version, targetDocumentId: d.targetId,
        kind: d.kind, direction: p.side === "PURCHASES" ? "DEDUCTED_BY_US" : "DEDUCTED_FROM_US",
        vendorId: p.side === "PURCHASES" ? p.partyId : null, customerId: p.side === "SALES" ? p.partyId : null,
        categoryId: d.categoryId, baseAmount: d.baseAmount, rateApplied: d.rateApplied, amount: d.amount, accountId: account.id, taxDate,
      },
    });
    await tx.taxCertificate.create({ data: { companyId: actor.companyId, withholdingId: w.id } });
  }
}

/**
 * A payment is being edited or voided: its current deductions are superseded and their
 * (not yet issued) certificates void. A certificate that has been issued or received blocks
 * the change until it is withdrawn (agreed rule).
 */
export async function supersedeDeductions(tx: Tx, actor: Actor, paymentId: string, action: "edit" | "void") {
  const current = await tx.withholding.findMany({
    where: { companyId: actor.companyId, paymentDocumentId: paymentId, isCurrent: true },
    include: { certificate: true },
  });
  if (current.length === 0) return;
  const issued = current.find((w) => w.certificate?.status === "COMPLETE");
  if (issued) {
    throw validation(`Certificate ${issued.certificate!.certificateNo} has been recorded for this payment. Withdraw it before you ${action} the payment.`);
  }
  await tx.taxCertificate.updateMany({
    where: { companyId: actor.companyId, withholdingId: { in: current.map((w) => w.id) } },
    data: { status: "VOID", voidedAt: new Date() },
  });
  await tx.withholding.updateMany({ where: { companyId: actor.companyId, id: { in: current.map((w) => w.id) } }, data: { isCurrent: false } });
}
