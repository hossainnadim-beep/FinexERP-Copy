import { Prisma, type Tx } from "@/lib/db";
import type { ISODate } from "./dates";
import { Decimal, ZERO } from "./money";

/**
 * Accounts Receivable sub-ledger (CLAUDE.md E2).
 *
 * Open items as at a date:
 *   + invoices and refunds:        total − amounts applied to them up to the date
 *   − payments and credit notes:   total − amounts applied from them up to the date
 *   ± manual journal lines to AR:  net amount per journal and customer
 * The sum of open items per customer must equal the customer's balance in
 * the AR control account, and their total must equal the control account.
 */

export interface OpenItem {
  documentId: string;
  type: string;
  docNo: string;
  date: ISODate;
  dueDate: ISODate;
  customerId: string;
  customerName: string;
  total: Decimal;
  /** Signed: positive = owed by the customer, negative = credit. */
  open: Decimal;
}

export async function openReceivables(tx: Tx, companyId: string, asOf: ISODate): Promise<OpenItem[]> {
  const docs = await tx.$queryRaw<
    { id: string; type: string; doc_no: string; doc_date: string; due_date: string; customer_id: string; name: string; total: string; open: string }[]
  >(Prisma.sql`
    SELECT d.id, d.type::text AS type, d.doc_no, d.doc_date::text AS doc_date,
           coalesce(d.due_date, d.doc_date)::text AS due_date, d.customer_id, c.name, d.total::text AS total,
           (d.total - coalesce((
              SELECT sum(a.amount) FROM applications a
               WHERE a.applied_date <= ${asOf}::date
                 AND CASE WHEN d.type::text IN ('INVOICE', 'REFUND') THEN a.target_document_id = d.id
                          ELSE a.source_document_id = d.id END), 0))::text AS open
      FROM documents d
      JOIN customers c ON c.id = d.customer_id
     WHERE d.company_id = ${companyId}::uuid
       AND d.status::text = 'POSTED'
       AND d.type::text IN ('INVOICE', 'REFUND', 'PAYMENT', 'CREDIT_NOTE')
       AND d.doc_date <= ${asOf}::date`);
  const journals = await tx.$queryRaw<
    { id: string; doc_no: string; doc_date: string; customer_id: string; name: string; open: string }[]
  >(Prisma.sql`
    SELECT doc.id, doc.doc_no, doc.doc_date::text AS doc_date, l.customer_id, c.name,
           sum(l.home_debit - l.home_credit)::text AS open
      FROM journal_lines l
      JOIN journal_entries e ON e.id = l.journal_entry_id
      JOIN documents doc ON doc.id = e.source_id
      JOIN accounts a ON a.id = l.account_id
      JOIN customers c ON c.id = l.customer_id
     WHERE l.company_id = ${companyId}::uuid
       AND e.source_type::text = 'JOURNAL'
       AND a.account_type_code = 'ACCOUNTS_RECEIVABLE'
       AND l.entry_date <= ${asOf}::date
     GROUP BY doc.id, doc.doc_no, doc.doc_date, l.customer_id, c.name`);

  const items: OpenItem[] = [];
  for (const d of docs) {
    const open = new Decimal(d.open);
    if (open.isZero()) continue;
    const credit = d.type === "PAYMENT" || d.type === "CREDIT_NOTE";
    items.push({
      documentId: d.id, type: d.type, docNo: d.doc_no, date: d.doc_date, dueDate: d.due_date,
      customerId: d.customer_id, customerName: d.name, total: new Decimal(d.total), open: credit ? open.negated() : open,
    });
  }
  for (const j of journals) {
    const open = new Decimal(j.open);
    if (open.isZero()) continue;
    items.push({
      documentId: j.id, type: "JOURNAL", docNo: j.doc_no, date: j.doc_date, dueDate: j.doc_date,
      customerId: j.customer_id, customerName: j.name, total: open.abs(), open,
    });
  }
  return items.sort((a, b) => a.customerName.localeCompare(b.customerName) || a.date.localeCompare(b.date) || a.docNo.localeCompare(b.docNo));
}

/** Balance of each customer in the AR control account(s), from the ledger. */
export async function customerLedgerBalances(tx: Tx, companyId: string, asOf: ISODate) {
  const rows = await tx.$queryRaw<{ customer_id: string | null; balance: string }[]>(Prisma.sql`
    SELECT l.customer_id, sum(l.home_debit - l.home_credit)::text AS balance
      FROM journal_lines l
      JOIN accounts a ON a.id = l.account_id
     WHERE l.company_id = ${companyId}::uuid
       AND a.account_type_code = 'ACCOUNTS_RECEIVABLE'
       AND l.entry_date <= ${asOf}::date
     GROUP BY l.customer_id`);
  return new Map(rows.map((r) => [r.customer_id ?? "", new Decimal(r.balance)]));
}

export interface ReceivablesReconciliation {
  /** AR control account balance (ledger). */
  control: string;
  /** Sum of open items (AR ageing). */
  subledger: string;
  difference: string;
  mismatches: { customerId: string; name: string; ledger: string; openItems: string }[];
  /** Documents whose stored open balance disagrees with their applications. */
  balanceIssues: { documentId: string; type: string; docNo: string; stored: string; expected: string }[];
}

export async function reconcileReceivables(tx: Tx, companyId: string, asOf: ISODate): Promise<ReceivablesReconciliation> {
  const items = await openReceivables(tx, companyId, asOf);
  const ledger = await customerLedgerBalances(tx, companyId, asOf);
  const byCustomer = new Map<string, { name: string; open: Decimal }>();
  for (const i of items) {
    const row = byCustomer.get(i.customerId) ?? { name: i.customerName, open: ZERO };
    row.open = row.open.plus(i.open);
    byCustomer.set(i.customerId, row);
  }
  const ids = new Set([...ledger.keys(), ...byCustomer.keys()]);
  const names = await tx.customer.findMany({ where: { companyId, id: { in: [...ids].filter(Boolean) } }, select: { id: true, name: true } });
  const mismatches: ReceivablesReconciliation["mismatches"] = [];
  let control = ZERO;
  let subledger = ZERO;
  for (const id of ids) {
    const l = ledger.get(id) ?? ZERO;
    const o = byCustomer.get(id)?.open ?? ZERO;
    control = control.plus(l);
    subledger = subledger.plus(o);
    if (!l.equals(o)) {
      mismatches.push({
        customerId: id,
        name: names.find((n) => n.id === id)?.name ?? "(no customer)",
        ledger: l.toFixed(2),
        openItems: o.toFixed(2),
      });
    }
  }

  // Stored balance vs applications (all dates).
  const bad = await tx.$queryRaw<{ id: string; type: string; doc_no: string; stored: string; expected: string }[]>(Prisma.sql`
    SELECT d.id, d.type::text AS type, d.doc_no, d.balance::text AS stored,
           (CASE WHEN d.status::text = 'POSTED' THEN d.total - coalesce((
              SELECT sum(a.amount) FROM applications a
               WHERE CASE WHEN d.type::text IN ('INVOICE', 'REFUND') THEN a.target_document_id = d.id
                          ELSE a.source_document_id = d.id END), 0)
                 ELSE 0 END)::text AS expected
      FROM documents d
     WHERE d.company_id = ${companyId}::uuid
       AND d.type::text IN ('INVOICE', 'REFUND', 'PAYMENT', 'CREDIT_NOTE')`);
  const balanceIssues = bad
    .filter((b) => !new Decimal(b.stored).equals(b.expected))
    .map((b) => ({ documentId: b.id, type: b.type, docNo: b.doc_no, stored: new Decimal(b.stored).toFixed(2), expected: new Decimal(b.expected).toFixed(2) }));

  return {
    control: control.toFixed(2),
    subledger: subledger.toFixed(2),
    difference: control.minus(subledger).toFixed(2),
    mismatches,
    balanceIssues,
  };
}
