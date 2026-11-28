import { z } from "zod";
import type { DocumentType } from "@/generated/prisma/client";
import type { Tx } from "@/lib/db";
import { notFound, validation } from "@/lib/errors";
import type { Actor } from "@/lib/rbac";
import { parseISODate, toISODate, type ISODate } from "@/ledger/dates";
import { currencyDecimals, Decimal, parseAmount, roundTo, sum, ZERO } from "@/ledger/money";

/**
 * Shared building blocks for sales documents.
 *
 * Amounts are in the company's home currency in Phase 3 (foreign-currency
 * sales arrive with multi-currency in Phase 8).
 */

export const closingOverrideSchema = z.object({ password: z.string(), reason: z.string() }).nullish();

export const optionalText = (max: number) =>
  z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

export const salesLineSchema = z.object({
  itemId: z.uuid("Choose a product or service on every line"),
  description: z.string().trim().max(1000).optional(),
  quantity: z.string().trim().min(1, "Enter a quantity on every line"),
  unitPrice: z.string().trim().optional(),
  /** Optional tax code (CLAUDE.md L0.2): leave blank for "No VAT". Only accepted while VAT is on. */
  taxCodeId: z.uuid().nullish(),
});
export type SalesLineInput = z.input<typeof salesLineSchema>;

export interface BuiltLine {
  itemId: string;
  itemName: string;
  itemType: string;
  assetAccountId: string | null;
  cogsAccountId: string | null;
  costingMethod: string;
  accountId: string;
  description: string | null;
  quantity: Decimal;
  unitPrice: Decimal;
  amount: Decimal;
  taxCodeId: string | null;
}

export const DOC_LABEL: Record<string, string> = {
  INVOICE: "Invoice",
  SALES_RECEIPT: "Sales receipt",
  PAYMENT: "Payment",
  CREDIT_NOTE: "Credit note",
  REFUND: "Refund",
  ESTIMATE: "Estimate",
  JOURNAL: "Journal",
  BILL: "Bill",
  BILL_PAYMENT: "Bill payment",
  EXPENSE: "Expense",
  CHEQUE: "Cheque",
  VENDOR_CREDIT: "Vendor credit",
  BANK_DEPOSIT: "Bank deposit",
  TRANSFER: "Transfer",
};

export const money = (d: Decimal) => d.toFixed(2);
export const maxDate = (...dates: ISODate[]): ISODate => [...dates].sort().at(-1)!;

/**
 * Validate the lines of a sales document and compute each amount as
 * quantity × unit price, rounded to the currency's minor unit.
 * Items already on the document may stay even if they have since been made inactive.
 */
export async function buildLines(
  tx: Tx,
  companyId: string,
  currency: string,
  lines: z.output<typeof salesLineSchema>[],
  keepItemIds: Set<string> = new Set(),
): Promise<{ lines: BuiltLine[]; total: Decimal }> {
  const dp = currencyDecimals(currency);
  const ids = [...new Set(lines.map((l) => l.itemId))];
  const items = await tx.item.findMany({
    where: { companyId, id: { in: ids } },
    include: { incomeAccount: { select: { id: true, isActive: true, code: true, name: true } } },
  });
  const byId = new Map(items.map((i) => [i.id, i]));
  const built: BuiltLine[] = lines.map((l, i) => {
    const n = `Line ${i + 1}`;
    const item = byId.get(l.itemId);
    if (!item) throw validation(`${n}: product or service not found.`);
    if (!item.isActive && !keepItemIds.has(item.id)) throw validation(`${n}: ${item.name} is inactive.`);
    if (!item.incomeAccount.isActive) {
      throw validation(`${n}: the income account of ${item.name} (${item.incomeAccount.code} ${item.incomeAccount.name}) is inactive.`);
    }
    const quantity = parseAmount(l.quantity, { maxDecimals: 4, label: `${n} quantity` });
    if (quantity.isZero()) throw validation(`${n}: quantity must be greater than zero.`);
    const unitPrice = parseAmount(l.unitPrice ?? "", { maxDecimals: 4, label: `${n} rate` });
    return {
      itemId: item.id,
      itemName: item.name,
      itemType: item.type,
      assetAccountId: item.assetAccountId,
      cogsAccountId: item.cogsAccountId,
      costingMethod: item.costingMethod,
      accountId: item.incomeAccountId,
      description: l.description?.trim() || null,
      quantity,
      unitPrice,
      amount: roundTo(quantity.times(unitPrice), dp),
      taxCodeId: l.taxCodeId ?? null,
    };
  });
  const total = sum(built.map((l) => l.amount));
  if (!total.greaterThan(0)) throw validation("The total must be greater than zero.");
  return { lines: built, total };
}

/** Replace the stored lines of a document with the given lines. */
export async function writeLines(tx: Tx, companyId: string, documentId: string, lines: BuiltLine[]) {
  await tx.documentLine.deleteMany({ where: { companyId, documentId } });
  await tx.documentLine.createMany({
    data: lines.map((l, i) => ({
      companyId,
      documentId,
      lineNo: i + 1,
      itemId: l.itemId,
      accountId: l.accountId,
      description: l.description,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      amount: l.amount,
      taxCodeId: l.taxCodeId,
    })),
  });
}

export async function systemAccountId(tx: Tx, companyId: string, role: string): Promise<string> {
  const account = await tx.account.findFirst({ where: { companyId, systemRole: role }, select: { id: true } });
  if (!account) throw new Error(`System account ${role} is missing`);
  return account.id;
}

/**
 * Money comes in to / goes out of a bank-type account (bank, cash, mobile
 * wallet) or, for receipts, Undeposited Funds.
 */
export async function assertMoneyAccount(tx: Tx, companyId: string, accountId: string, allowUndeposited: boolean) {
  const a = await tx.account.findFirst({ where: { id: accountId, companyId } });
  if (!a) throw validation("Account not found in this company.");
  if (!a.isActive) throw validation(`Account ${a.code} ${a.name} is inactive.`);
  const ok = a.accountTypeCode === "BANK" || (allowUndeposited && a.systemRole === "UNDEPOSITED_FUNDS");
  if (!ok) throw validation(allowUndeposited ? "Choose a bank account or Undeposited Funds." : "Choose a bank account.");
}

export async function loadDocument(tx: Tx, actor: Actor, id: string, types: DocumentType[]) {
  if (!z.uuid().safeParse(id).success) throw notFound("Document not found.");
  const doc = await tx.document.findFirst({ where: { id, companyId: actor.companyId, type: { in: types } } });
  if (!doc) throw notFound(`${DOC_LABEL[types[0]] ?? "Document"} not found.`);
  return doc;
}

/**
 * Recalculate the open balance of documents from the applications table:
 * invoice / refund = total − amounts applied TO it;
 * payment / credit note = total − amounts applied FROM it.
 */
export async function recomputeBalances(tx: Tx, companyId: string, documentIds: string[]) {
  for (const id of new Set(documentIds)) {
    const doc = await tx.document.findFirst({ where: { id, companyId } });
    if (!doc) continue;
    let where: { targetDocumentId: string } | { sourceDocumentId: string };
    if (doc.type === "INVOICE" || doc.type === "REFUND" || doc.type === "BILL") where = { targetDocumentId: id };
    else if (doc.type === "PAYMENT" || doc.type === "CREDIT_NOTE" || doc.type === "BILL_PAYMENT" || doc.type === "VENDOR_CREDIT") where = { sourceDocumentId: id };
    else continue;
    const agg = await tx.application.aggregate({ where: { companyId, ...where }, _sum: { amount: true } });
    const applied = agg._sum.amount ?? ZERO;
    const balance = doc.status === "POSTED" ? doc.total.minus(applied) : ZERO;
    if (balance.isNegative()) throw new Error(`Document ${doc.docNo} is over-applied`);
    if (!balance.equals(doc.balance)) await tx.document.update({ where: { id }, data: { balance } });
  }
}

/** Snapshot of a sales document for the audit log. */
export async function snapshot(tx: Tx, documentId: string) {
  const doc = await tx.document.findUniqueOrThrow({
    where: { id: documentId },
    include: {
      customer: { select: { name: true } },
      depositAccount: { select: { code: true, name: true } },
      lines: { orderBy: { lineNo: "asc" }, include: { item: { select: { name: true } } } },
    },
  });
  return {
    docNo: doc.docNo,
    date: toISODate(doc.docDate),
    ...(doc.dueDate ? { dueDate: toISODate(doc.dueDate) } : {}),
    customer: doc.customer?.name ?? null,
    ...(doc.depositAccount ? { account: `${doc.depositAccount.code} ${doc.depositAccount.name}` } : {}),
    total: money(doc.total),
    ...(doc.taxPriceMode ? { taxPriceMode: doc.taxPriceMode, vat: money(doc.taxTotal), sd: money(doc.sdTotal) } : {}),
    ...(doc.memo ? { memo: doc.memo } : {}),
    lines: doc.lines.map((l) => ({
      item: l.item?.name ?? null,
      ...(l.taxCodeId ? { taxCodeId: l.taxCodeId } : {}),
      ...(l.description ? { description: l.description } : {}),
      quantity: l.quantity.toFixed(),
      rate: l.unitPrice.toFixed(),
      amount: money(l.amount),
    })),
  };
}

/** Every ledger entry posted for a source document, oldest first (drill-down, A6). */
export async function entryHistory(tx: Tx, companyId: string, sourceId: string) {
  const entries = await tx.journalEntry.findMany({
    where: { companyId, sourceId },
    orderBy: { entryNo: "asc" },
    include: {
      lines: { orderBy: { lineNo: "asc" }, include: { account: { select: { code: true, name: true } }, customer: { select: { name: true } }, vendor: { select: { name: true } } } },
      reversedBy: { select: { entryNo: true } },
      reverses: { select: { entryNo: true } },
    },
  });
  return entries.map((e) => ({
    id: e.id,
    entryNo: e.entryNo,
    date: toISODate(e.entryDate),
    version: e.sourceVersion,
    isReversal: e.isReversal,
    reversesEntryNo: e.reverses?.entryNo ?? null,
    reversedByEntryNo: e.reversedBy?.entryNo ?? null,
    lines: e.lines.map((l) => ({
      account: `${l.account.code} ${l.account.name}`,
      debit: l.homeDebit.toFixed(2),
      credit: l.homeCredit.toFixed(2),
      description: [l.customer?.name, l.vendor?.name, l.description].filter(Boolean).join(" · ") || null,
    })),
  }));
}

export const isoDate = (iso: string, label: string) => toISODate(parseISODate(iso, label));
