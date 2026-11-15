import type { Tx } from "@/lib/db";
import { validation } from "@/lib/errors";
import type { ISODate } from "@/ledger/dates";
import { Decimal } from "@/ledger/money";

export { closingOverrideSchema, isoDate, money, optionalText, systemAccountId, maxDate } from "@/modules/sales/common";

/** Accounts that have a bank / card statement: Bank and Credit Card account types. */
export const STATEMENT_ACCOUNT_TYPES = ["BANK", "CREDIT_CARD"] as const;

/** +1 for a bank (statement balance = money held), −1 for a credit card (statement balance = amount owed). */
export const statementSign = (accountTypeCode: string): 1 | -1 => (accountTypeCode === "CREDIT_CARD" ? -1 : 1);

/** A bank or credit-card account of this company that can take part in banking. */
export async function loadStatementAccount(tx: Tx, companyId: string, accountId: string, opts: { allowInactive?: boolean } = {}) {
  const a = await tx.account.findFirst({ where: { id: accountId, companyId } });
  if (!a) throw validation("Account not found in this company.");
  if (!(STATEMENT_ACCOUNT_TYPES as readonly string[]).includes(a.accountTypeCode)) {
    throw validation(`Account ${a.code} ${a.name} is not a bank or credit card account.`);
  }
  if (!a.isActive && !opts.allowInactive) throw validation(`Account ${a.code} ${a.name} is inactive.`);
  return a;
}

/** Book balance of one account in home currency, debit-positive, up to and including `asOf`. */
export async function bookBalance(tx: Tx, companyId: string, accountId: string, asOf?: ISODate): Promise<Decimal> {
  const rows = await tx.$queryRaw<{ bal: Decimal | null }[]>`
    SELECT COALESCE(SUM(home_debit - home_credit), 0) AS bal
      FROM journal_lines
     WHERE company_id = ${companyId}::uuid AND account_id = ${accountId}::uuid
       AND (${asOf ?? null}::date IS NULL OR entry_date <= ${asOf ?? null}::date)`;
  return new Decimal(rows[0]?.bal ?? 0);
}

export interface NetItem {
  documentId: string;
  docNo: string;
  type: string;
  date: ISODate;
  /** Debit-positive net effect of the document on the account. */
  amount: Decimal;
  party: string | null;
  memo: string | null;
  referenceNo: string | null;
}

/**
 * The NET effect of every document on one account (original entry + reversal + new entry
 * collapse into one item, so edits and voids never show up as separate lines).
 * Documents whose net effect is nil (voided) are left out.
 */
export async function netItemsForAccount(
  tx: Tx,
  companyId: string,
  accountId: string,
  opts: { from?: ISODate; upTo?: ISODate; documentIds?: string[] } = {},
): Promise<NetItem[]> {
  const rows = await tx.$queryRaw<
    { id: string; doc_no: string; type: string; date: Date; amount: string; party: string | null; memo: string | null; reference_no: string | null }[]
  >`
    SELECT d.id, d.doc_no, d.type::text AS type,
           COALESCE(ce.entry_date, d.doc_date) AS date,
           SUM(l.home_debit - l.home_credit)::text AS amount,
           COALESCE(c.name, v.name) AS party, d.memo, d.reference_no
      FROM journal_lines l
      JOIN journal_entries e ON e.id = l.journal_entry_id AND e.company_id = l.company_id
      JOIN documents d ON d.id = e.source_id AND d.company_id = e.company_id
      LEFT JOIN journal_entries ce ON ce.id = d.current_journal_entry_id AND ce.company_id = d.company_id
      LEFT JOIN customers c ON c.id = d.customer_id AND c.company_id = d.company_id
      LEFT JOIN vendors v ON v.id = d.vendor_id AND v.company_id = d.company_id
     WHERE l.company_id = ${companyId}::uuid AND l.account_id = ${accountId}::uuid
       AND (${opts.documentIds ? opts.documentIds : null}::uuid[] IS NULL OR d.id = ANY(${opts.documentIds ?? []}::uuid[]))
     GROUP BY d.id, d.doc_no, d.type, ce.entry_date, d.doc_date, c.name, v.name, d.memo, d.reference_no
    HAVING SUM(l.home_debit - l.home_credit) <> 0
       AND (${opts.upTo ?? null}::date IS NULL OR COALESCE(ce.entry_date, d.doc_date) <= ${opts.upTo ?? null}::date)
       AND (${opts.from ?? null}::date IS NULL OR COALESCE(ce.entry_date, d.doc_date) >= ${opts.from ?? null}::date)
     ORDER BY COALESCE(ce.entry_date, d.doc_date), d.doc_no`;
  return rows.map((r) => ({
    documentId: r.id,
    docNo: r.doc_no,
    type: r.type,
    date: r.date.toISOString().slice(0, 10) as ISODate,
    amount: new Decimal(r.amount),
    party: r.party,
    memo: r.memo,
    referenceNo: r.reference_no,
  }));
}

/** Friendly service-level guard; the database trigger is the backstop. */
export async function assertNotReconciled(tx: Tx, companyId: string, documentId: string, label: string) {
  const n = await tx.reconciliationItem.count({ where: { companyId, documentId } });
  if (n > 0) throw validation(`${label} is part of a bank reconciliation and cannot be changed. Undo the reconciliation first.`);
}

/** A payment or sales receipt that sits in a posted deposit cannot change or be voided. */
export async function assertNotDeposited(tx: Tx, companyId: string, documentId: string, label: string) {
  const item = await tx.depositItem.findFirst({ where: { companyId, sourceDocumentId: documentId }, include: { deposit: { select: { docNo: true } } } });
  if (item) throw validation(`${label} was deposited in bank deposit ${item.deposit.docNo}. Void that deposit first.`);
}

/**
 * A voided document can no longer match a bank line: return the line to "for review".
 * (Only used by void paths; an edit that changes the amount shows as a mismatch in the feed.)
 */
export async function releaseBankMatches(tx: Tx, companyId: string, documentId: string) {
  await tx.bankTransaction.updateMany({
    where: { companyId, matchedDocumentId: documentId },
    data: { status: "PENDING", matchedDocumentId: null, appliedRuleId: null, resolvedBy: null, resolvedAt: null },
  });
}

const GUARD_LABEL: Record<string, string> = {
  PAYMENT: "Payment", SALES_RECEIPT: "Sales receipt", REFUND: "Refund", EXPENSE: "Expense", CHEQUE: "Cheque",
  BILL_PAYMENT: "Bill payment", JOURNAL: "Journal entry", BANK_DEPOSIT: "Bank deposit", TRANSFER: "Transfer",
};

/**
 * Called by every edit / void path of a document that can touch a bank account:
 *  - a reconciled document cannot change until its reconciliation is undone,
 *  - a payment / sales receipt inside a bank deposit cannot change until the deposit is voided,
 *  - voiding releases the bank line the document was matched to.
 */
export async function guardBankLocked(
  tx: Tx, companyId: string, doc: { id: string; type: string; docNo: string }, mode: "edit" | "void",
) {
  const label = `${GUARD_LABEL[doc.type] ?? "Document"} ${doc.docNo}`;
  await assertNotReconciled(tx, companyId, doc.id, label);
  if (doc.type === "PAYMENT" || doc.type === "SALES_RECEIPT") await assertNotDeposited(tx, companyId, doc.id, label);
  if (mode === "void") await releaseBankMatches(tx, companyId, doc.id);
}
