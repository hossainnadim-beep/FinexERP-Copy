import { z } from "zod";
import { withCompany } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { assertLedgerIntegrity } from "@/ledger/integrity";
import type { ISODate } from "@/ledger/dates";
import { Decimal, ZERO } from "@/ledger/money";
import { isVirtualAccount } from "../engine/cash-basis";
import { detailLines, type DetailLine } from "../engine/detail-lines";
import { InterlinkChecks } from "../engine/interlink";
import { loadReportAccounts, type Basis, type ReportAccount } from "../engine/ledger-lines";
import { validateRange } from "../engine/periods";

/**
 * List reports in QuickBooks Online style, each with the Cash/Accrual
 * toggle (CLAUDE.md H6): Journal, Transaction Detail by Account, Sales by
 * Customer Summary and Expenses by Vendor Summary. All read the ledger
 * through engine/detail-lines.ts, so they agree with the Profit and Loss and
 * the Trial Balance on the same basis.
 */

export interface ListLine {
  date: ISODate;
  documentId: string;
  documentType: string;
  docNo: string | null;
  entryNo: number | null;
  partyName: string | null;
  accountId: string;
  accountCode: string;
  accountName: string;
  description: string;
  debit: string;
  credit: string;
  isReversal: boolean;
  cashBasisAdjustment: boolean;
}

function toListLine(l: DetailLine, account: ReportAccount | undefined): ListLine {
  return {
    date: l.date, documentId: l.documentId, documentType: l.documentType, docNo: l.docNo, entryNo: l.entryNo, partyName: l.partyName,
    accountId: l.accountId, accountCode: account?.code ?? "", accountName: account?.name ?? "",
    description: l.description,
    debit: l.amount.isPositive() ? l.amount.toFixed(2) : "",
    credit: l.amount.isNegative() ? l.amount.abs().toFixed(2) : "",
    isReversal: l.isReversal, cashBasisAdjustment: l.cashBasisAdjustment,
  };
}

async function load(actor: Actor, params: { from: ISODate; to: ISODate; basis?: Basis }) {
  assertCan(actor, "reports.view");
  validateRange(params);
  const basis = params.basis ?? "ACCRUAL";
  return withCompany(actor.companyId, async (tx) => {
    await assertLedgerIntegrity(tx, actor.companyId, params.to);
    const accounts = await loadReportAccounts(tx, actor.companyId, basis);
    const lines = await detailLines(tx, actor.companyId, { from: params.from, to: params.to }, basis);
    return { basis, accounts, byId: new Map(accounts.map((a) => [a.id, a])), lines };
  });
}

// ───────────────────────────── Journal ─────────────────────────────

export interface JournalReportEntry {
  key: string;
  date: ISODate;
  entryNo: number | null;
  documentId: string;
  documentType: string;
  docNo: string | null;
  isReversal: boolean;
  /** True for a group of calculated cash-basis adjustment lines (not a ledger entry). */
  cashBasisAdjustment: boolean;
  lines: ListLine[];
  totalDebit: string;
  totalCredit: string;
}

export interface JournalReport {
  from: ISODate;
  to: ISODate;
  basis: Basis;
  entries: JournalReportEntry[];
  totalDebit: string;
  totalCredit: string;
}

/** Journal: every entry of the period with its debit and credit lines. */
export async function getJournalReport(actor: Actor, params: { from: ISODate; to: ISODate; basis?: Basis }): Promise<JournalReport> {
  const { basis, byId, lines } = await load(actor, params);
  const groups = new Map<string, DetailLine[]>();
  for (const l of lines) groups.set(l.groupKey, [...(groups.get(l.groupKey) ?? []), l]);
  let totalDebit = ZERO;
  let totalCredit = ZERO;
  const checks = new InterlinkChecks("The Journal");
  const entries: JournalReportEntry[] = [];
  for (const [key, group] of groups) {
    const debit = group.reduce((t, l) => (l.amount.isPositive() ? t.plus(l.amount) : t), ZERO);
    const credit = group.reduce((t, l) => (l.amount.isNegative() ? t.plus(l.amount.abs()) : t), ZERO);
    const first = group[0];
    checks.equal(`Debits = credits in ${first.cashBasisAdjustment ? "the cash basis adjustment for" : "the entry of"} ${first.documentType} ${first.docNo ?? ""}`, first.date, debit, credit);
    totalDebit = totalDebit.plus(debit);
    totalCredit = totalCredit.plus(credit);
    entries.push({
      key, date: first.date, entryNo: first.entryNo, documentId: first.documentId, documentType: first.documentType, docNo: first.docNo,
      isReversal: first.isReversal, cashBasisAdjustment: first.cashBasisAdjustment,
      lines: group.map((l) => toListLine(l, byId.get(l.accountId))),
      totalDebit: debit.toFixed(2), totalCredit: credit.toFixed(2),
    });
  }
  checks.assert();
  return { from: params.from, to: params.to, basis, entries, totalDebit: totalDebit.toFixed(2), totalCredit: totalCredit.toFixed(2) };
}

// ─────────────────────── Transaction Detail by Account ───────────────────────

export interface TransactionDetailAccount {
  accountId: string;
  code: string;
  name: string;
  accountType: string;
  lines: (ListLine & { /** Running total of the period, debit-positive. */ balance: string })[];
  totalDebit: string;
  totalCredit: string;
  /** Net movement of the period, debit-positive. */
  net: string;
}

export interface TransactionDetail {
  from: ISODate;
  to: ISODate;
  basis: Basis;
  accounts: TransactionDetailAccount[];
  totalDebit: string;
  totalCredit: string;
}

/** Transaction Detail by Account: the period's transactions under each account, with a running total. */
export async function getTransactionDetail(
  actor: Actor,
  params: { from: ISODate; to: ISODate; basis?: Basis; accountId?: string | null },
): Promise<TransactionDetail> {
  if (params.accountId && !isVirtualAccount(params.accountId) && !z.uuid().safeParse(params.accountId).success) throw notFound("Account not found.");
  const { basis, accounts, lines } = await load(actor, params);
  if (params.accountId && !accounts.some((a) => a.id === params.accountId)) throw notFound("Account not found.");
  const byAccount = new Map<string, DetailLine[]>();
  for (const l of lines) byAccount.set(l.accountId, [...(byAccount.get(l.accountId) ?? []), l]);
  let totalDebit = ZERO;
  let totalCredit = ZERO;
  const out: TransactionDetailAccount[] = [];
  for (const a of accounts) {
    if (params.accountId && a.id !== params.accountId) continue;
    const group = byAccount.get(a.id);
    if (!group) continue;
    let balance = ZERO;
    let debit = ZERO;
    let credit = ZERO;
    const rows = group.map((l) => {
      balance = balance.plus(l.amount);
      if (l.amount.isPositive()) debit = debit.plus(l.amount);
      else credit = credit.plus(l.amount.abs());
      return { ...toListLine(l, a), balance: balance.toFixed(2) };
    });
    totalDebit = totalDebit.plus(debit);
    totalCredit = totalCredit.plus(credit);
    out.push({ accountId: a.id, code: a.code, name: a.name, accountType: a.typeName, lines: rows, totalDebit: debit.toFixed(2), totalCredit: credit.toFixed(2), net: balance.toFixed(2) });
  }
  return { from: params.from, to: params.to, basis, accounts: out, totalDebit: totalDebit.toFixed(2), totalCredit: totalCredit.toFixed(2) };
}

// ───────────────────── Sales by Customer / Expenses by Vendor ─────────────────────

export interface PartySummaryRow {
  /** Null for documents with no customer / vendor (e.g. a sales receipt with no name). */
  partyId: string | null;
  name: string;
  amount: string;
}

export interface PartySummary {
  from: ISODate;
  to: ISODate;
  basis: Basis;
  rows: PartySummaryRow[];
  total: string;
}

const SALES_TYPES = ["INVOICE", "SALES_RECEIPT", "CREDIT_NOTE"];
const PURCHASE_TYPES = ["BILL", "EXPENSE", "CHEQUE", "VENDOR_CREDIT"];

function summarise(
  lines: DetailLine[],
  byId: Map<string, ReportAccount>,
  pick: (l: DetailLine, a: ReportAccount) => boolean,
  partyOf: (l: DetailLine) => string | null,
  sign: 1 | -1,
  noParty: string,
) {
  const totals = new Map<string, { name: string; amount: Decimal }>();
  let total = ZERO;
  for (const l of lines) {
    const a = byId.get(l.accountId);
    if (!a || !pick(l, a)) continue;
    const id = partyOf(l);
    const amount = sign === 1 ? l.amount : l.amount.negated();
    const row = totals.get(id ?? "") ?? { name: id ? (l.partyName ?? "") : noParty, amount: ZERO };
    row.amount = row.amount.plus(amount);
    totals.set(id ?? "", row);
    total = total.plus(amount);
  }
  const rows: PartySummaryRow[] = [...totals.entries()]
    .filter(([, r]) => !r.amount.isZero())
    .map(([id, r]) => ({ partyId: id || null, name: r.name, amount: r.amount.toFixed(2) }))
    .sort((x, y) => (x.partyId === null ? 1 : y.partyId === null ? -1 : x.name.localeCompare(y.name)));
  return { rows, total: total.toFixed(2) };
}

/**
 * Sales by Customer Summary: income from invoices, sales receipts and credit
 * notes, per customer. Income posted by manual journals, and unapplied cash
 * payments on the cash basis, belong to no sales document and are not in it.
 */
export async function getSalesByCustomer(actor: Actor, params: { from: ISODate; to: ISODate; basis?: Basis }): Promise<PartySummary> {
  const { basis, byId, lines } = await load(actor, params);
  const s = summarise(lines, byId, (l, a) => SALES_TYPES.includes(l.documentType) && a.accountClass === "INCOME", (l) => l.documentCustomerId, -1, "No customer");
  return { from: params.from, to: params.to, basis, ...s };
}

/**
 * Expenses by Vendor Summary: expense-account amounts from bills, expenses,
 * cheques and vendor credits, per vendor. Lines coded to Balance Sheet
 * accounts (an asset bought on a bill) are not expenses and are not in it.
 */
export async function getExpensesByVendor(actor: Actor, params: { from: ISODate; to: ISODate; basis?: Basis }): Promise<PartySummary> {
  const { basis, byId, lines } = await load(actor, params);
  const s = summarise(lines, byId, (l, a) => PURCHASE_TYPES.includes(l.documentType) && a.accountClass === "EXPENSE", (l) => l.documentVendorId, 1, "No vendor");
  return { from: params.from, to: params.to, basis, ...s };
}

// ───────────────────── Sales by Product/Service Summary ─────────────────────

export interface ProductSummaryRow {
  itemId: string | null;
  name: string;
  sku: string | null;
  type: string;
  quantity: string;
  amount: string;
  averagePrice: string;
}

export interface ProductSummary {
  from: ISODate;
  to: ISODate;
  basis: Basis;
  rows: ProductSummaryRow[];
  totalQuantity: string;
  totalAmount: string;
}

/**
 * Sales by Product/Service Summary: income from invoices, sales receipts and credit
 * notes, broken down per product or service sold. On cash basis, amounts and quantities
 * are recognized proportionally to the cash applied to each sales document.
 */
export async function getSalesByProduct(actor: Actor, params: { from: ISODate; to: ISODate; basis?: Basis }): Promise<ProductSummary> {
  const { basis, byId, lines } = await load(actor, params);

  // 1. Collect income recognized per sales document in the period
  const docIncome = new Map<string, Decimal>();
  for (const l of lines) {
    const a = byId.get(l.accountId);
    if (!a || !SALES_TYPES.includes(l.documentType) || a.accountClass !== "INCOME") continue;
    const recognized = docIncome.get(l.documentId) ?? ZERO;
    docIncome.set(l.documentId, recognized.plus(l.amount.negated()));
  }

  if (docIncome.size === 0) {
    return {
      from: params.from,
      to: params.to,
      basis,
      rows: [],
      totalQuantity: "0.00",
      totalAmount: "0.00",
    };
  }

  // 2. Fetch document lines for all involved sales documents
  const docLines = await withCompany(actor.companyId, (tx) =>
    tx.documentLine.findMany({
      where: {
        companyId: actor.companyId,
        documentId: { in: [...docIncome.keys()] },
      },
      include: {
        item: true,
        document: { select: { id: true, type: true } },
      },
    }),
  );

  // 3. Compute total line amount per document to determine line weight
  const docLineSums = new Map<string, Decimal>();
  for (const dl of docLines) {
    const s = docLineSums.get(dl.documentId) ?? ZERO;
    docLineSums.set(dl.documentId, s.plus(dl.amount));
  }

  // 4. Group by item
  const itemMap = new Map<
    string,
    {
      itemId: string | null;
      name: string;
      sku: string | null;
      type: string;
      quantity: Decimal;
      amount: Decimal;
    }
  >();

  for (const dl of docLines) {
    const totalRecognized = docIncome.get(dl.documentId) ?? ZERO;
    const docSum = docLineSums.get(dl.documentId) ?? ZERO;
    const ratio = docSum.isZero() ? new Decimal(1) : totalRecognized.dividedBy(docSum);

    const lineQty = dl.quantity.times(ratio);
    const lineAmt = dl.amount.times(ratio);

    const key = dl.itemId ?? `no-item-${dl.description ?? "uncategorized"}`;
    const existing = itemMap.get(key) ?? {
      itemId: dl.itemId,
      name: dl.item?.name ?? (dl.description || "Uncategorized item"),
      sku: dl.item?.sku ?? null,
      type: dl.item?.type === "NON_INVENTORY" ? "Product" : dl.item?.type === "SERVICE" ? "Service" : "Product",
      quantity: ZERO,
      amount: ZERO,
    };

    existing.quantity = existing.quantity.plus(lineQty);
    existing.amount = existing.amount.plus(lineAmt);
    itemMap.set(key, existing);
  }

  let totalQty = ZERO;
  let totalAmt = ZERO;

  const rows: ProductSummaryRow[] = [...itemMap.values()]
    .filter((r) => !r.amount.isZero() || !r.quantity.isZero())
    .map((r) => {
      totalQty = totalQty.plus(r.quantity);
      totalAmt = totalAmt.plus(r.amount);
      const avg = r.quantity.isZero() ? ZERO : r.amount.dividedBy(r.quantity);
      return {
        itemId: r.itemId,
        name: r.name,
        sku: r.sku,
        type: r.type,
        quantity: r.quantity.toFixed(2),
        amount: r.amount.toFixed(2),
        averagePrice: avg.toFixed(2),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    from: params.from,
    to: params.to,
    basis,
    rows,
    totalQuantity: totalQty.toFixed(2),
    totalAmount: totalAmt.toFixed(2),
  };
}
