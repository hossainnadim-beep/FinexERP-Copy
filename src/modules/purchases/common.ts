import { z } from "zod";
import type { Tx } from "@/lib/db";
import { validation } from "@/lib/errors";
import { toISODate } from "@/ledger/dates";
import { currencyDecimals, Decimal, parseAmount, sum } from "@/ledger/money";
import { money } from "@/modules/sales/common";

export {
  assertMoneyAccount, closingOverrideSchema, DOC_LABEL, entryHistory, isoDate, loadDocument, maxDate, money,
  optionalText, recomputeBalances, systemAccountId,
} from "@/modules/sales/common";

/**
 * Shared building blocks for purchase documents.
 *
 * Phase 4 lines are "category" lines: an account, a description and an amount
 * (as in QBO's category details). Item lines that move inventory arrive with
 * Phase 8. Amounts are in the home currency until multi-currency (Phase 8).
 */

export const purchaseLineSchema = z.object({
  accountId: z.uuid("Choose an account on every line"),
  description: z.string().trim().max(1000).optional(),
  amount: z.string().trim().min(1, "Enter an amount on every line"),
  /** Optional tax code (L0.2): blank = "No VAT". Only accepted while VAT is on. */
  taxCodeId: z.uuid().nullish(),
  /** Is the VAT on this line rebatable (L2)? Blank = the tax code's default. */
  rebatable: z.boolean().nullish(),
});
export type PurchaseLineInput = z.input<typeof purchaseLineSchema>;

export interface BuiltPurchaseLine {
  accountId: string;
  accountLabel: string;
  description: string | null;
  amount: Decimal;
  taxCodeId: string | null;
  rebatable: boolean | null;
}

/**
 * Validate the lines of a purchase document. A line may be coded to any
 * account except the AR/AP control accounts (those need a customer/vendor and
 * are only touched by the document itself). Accounts already on the document
 * may stay even if they have since been made inactive.
 */
export async function buildPurchaseLines(
  tx: Tx,
  companyId: string,
  currency: string,
  lines: z.output<typeof purchaseLineSchema>[],
  keepAccountIds: Set<string> = new Set(),
): Promise<{ lines: BuiltPurchaseLine[]; total: Decimal }> {
  const ids = [...new Set(lines.map((l) => l.accountId))];
  const accounts = await tx.account.findMany({ where: { companyId, id: { in: ids } } });
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const dp = currencyDecimals(currency);
  const built = lines.map((l, i) => {
    const n = `Line ${i + 1}`;
    const a = byId.get(l.accountId);
    if (!a) throw validation(`${n}: account not found.`);
    if (!a.isActive && !keepAccountIds.has(a.id)) throw validation(`${n}: account ${a.code} ${a.name} is inactive.`);
    if (a.accountTypeCode === "ACCOUNTS_PAYABLE" || a.accountTypeCode === "ACCOUNTS_RECEIVABLE") {
      throw validation(`${n}: ${a.name} is a control account and cannot be used on a line.`);
    }
    const amount = parseAmount(l.amount, { maxDecimals: dp, label: `${n} amount` });
    if (amount.isZero()) throw validation(`${n}: the amount must be greater than zero.`);
    return {
      accountId: a.id, accountLabel: `${a.code} ${a.name}`, description: l.description?.trim() || null, amount,
      taxCodeId: l.taxCodeId ?? null, rebatable: l.taxCodeId ? (l.rebatable ?? null) : null,
    };
  });
  const total = sum(built.map((l) => l.amount));
  if (!total.greaterThan(0)) throw validation("The total must be greater than zero.");
  return { lines: built, total };
}

export async function writePurchaseLines(tx: Tx, companyId: string, documentId: string, lines: BuiltPurchaseLine[]) {
  await tx.documentLine.deleteMany({ where: { companyId, documentId } });
  await tx.documentLine.createMany({
    data: lines.map((l, i) => ({
      companyId, documentId, lineNo: i + 1, itemId: null, accountId: l.accountId,
      description: l.description, quantity: 1, unitPrice: l.amount, amount: l.amount,
      taxCodeId: l.taxCodeId, taxRebatable: l.rebatable,
    })),
  });
}

/** The account a bill payment, expense or cheque is paid from. */
export async function assertPayFromAccount(tx: Tx, companyId: string, accountId: string, allowCreditCard: boolean) {
  const a = await tx.account.findFirst({ where: { id: accountId, companyId } });
  if (!a) throw validation("Account not found in this company.");
  if (!a.isActive) throw validation(`Account ${a.code} ${a.name} is inactive.`);
  const ok = a.accountTypeCode === "BANK" || (allowCreditCard && a.accountTypeCode === "CREDIT_CARD");
  if (!ok) throw validation(allowCreditCard ? "Choose a bank or credit card account." : "Choose a bank account.");
}

export async function loadVendor(tx: Tx, companyId: string, vendorId: string, allowInactiveId?: string | null) {
  const v = await tx.vendor.findFirst({ where: { id: vendorId, companyId } });
  if (!v) throw validation("Vendor not found.");
  if (!v.isActive && v.id !== allowInactiveId) throw validation(`Vendor ${v.name} is inactive.`);
  return v;
}

/** Non-zero amounts only; each document at most once. */
export function amountMap<T extends { amount: string }>(rows: T[], key: (r: T) => string, label: string) {
  const out = new Map<string, Decimal>();
  for (const r of rows) {
    const a = parseAmount(r.amount, { maxDecimals: 2, label });
    if (a.isZero()) continue;
    if (out.has(key(r))) throw validation("The same document is listed twice.");
    out.set(key(r), a);
  }
  return out;
}

/** Snapshot of a purchase document for the audit log. */
export async function purchaseSnapshot(tx: Tx, documentId: string) {
  const doc = await tx.document.findUniqueOrThrow({
    where: { id: documentId },
    include: {
      vendor: { select: { name: true } },
      depositAccount: { select: { code: true, name: true } },
      lines: { orderBy: { lineNo: "asc" }, include: { account: { select: { code: true, name: true } } } },
    },
  });
  return {
    docNo: doc.docNo,
    date: toISODate(doc.docDate),
    ...(doc.dueDate ? { dueDate: toISODate(doc.dueDate) } : {}),
    vendor: doc.vendor?.name ?? null,
    ...(doc.depositAccount ? { paidFrom: `${doc.depositAccount.code} ${doc.depositAccount.name}` } : {}),
    ...(doc.referenceNo ? { referenceNo: doc.referenceNo } : {}),
    total: money(doc.total),
    ...(doc.taxPriceMode ? { taxPriceMode: doc.taxPriceMode, vat: money(doc.taxTotal), sd: money(doc.sdTotal) } : {}),
    ...(doc.memo ? { memo: doc.memo } : {}),
    lines: doc.lines.map((l) => ({
      account: `${l.account.code} ${l.account.name}`,
      ...(l.taxCodeId ? { taxCodeId: l.taxCodeId, rebatable: l.taxRebatable } : {}),
      ...(l.description ? { description: l.description } : {}),
      amount: money(l.amount),
    })),
  };
}
