import { Prisma, type Tx } from "@/lib/db";
import type { ISODate } from "./dates";
import { Decimal, ZERO } from "./money";

/**
 * Accounts Payable sub-ledger (CLAUDE.md E2) — the mirror of subledger.ts.
 *
 * Open items as at a date (positive = we owe the vendor):
 *   + bills:                       total − amounts applied to them up to the date
 *   − bill payments, vendor credits: total − amounts applied from them up to the date
 *   ± manual journal lines to AP:  net (credit − debit) per journal and vendor
 * The sum of open items per vendor must equal the vendor's balance in the AP
 * control account, and their total must equal the control account.
 */

export interface OpenPayable {
  documentId: string;
  type: string;
  docNo: string;
  /** The vendor's own bill number, when entered. */
  referenceNo: string | null;
  date: ISODate;
  dueDate: ISODate;
  vendorId: string;
  vendorName: string;
  total: Decimal;
  /** Signed: positive = owed to the vendor, negative = credit with the vendor. */
  open: Decimal;
}

export async function openPayables(tx: Tx, companyId: string, asOf: ISODate): Promise<OpenPayable[]> {
  const docs = await tx.$queryRaw<
    { id: string; type: string; doc_no: string; reference_no: string | null; doc_date: string; due_date: string; vendor_id: string; name: string; total: string; open: string }[]
  >(Prisma.sql`
    SELECT d.id, d.type::text AS type, d.doc_no, d.reference_no, d.doc_date::text AS doc_date,
           coalesce(d.due_date, d.doc_date)::text AS due_date, d.vendor_id, v.name, d.total::text AS total,
           (d.total - coalesce((
              SELECT sum(a.amount) FROM applications a
               WHERE a.applied_date <= ${asOf}::date
                 AND CASE WHEN d.type::text = 'BILL' THEN a.target_document_id = d.id
                          ELSE a.source_document_id = d.id END), 0))::text AS open
      FROM documents d
      JOIN vendors v ON v.id = d.vendor_id
     WHERE d.company_id = ${companyId}::uuid
       AND d.status::text = 'POSTED'
       AND d.type::text IN ('BILL', 'BILL_PAYMENT', 'VENDOR_CREDIT')
       AND d.doc_date <= ${asOf}::date`);
  const journals = await tx.$queryRaw<
    { id: string; doc_no: string; doc_date: string; vendor_id: string; name: string; open: string }[]
  >(Prisma.sql`
    SELECT doc.id, doc.doc_no, doc.doc_date::text AS doc_date, l.vendor_id, v.name,
           sum(l.home_credit - l.home_debit)::text AS open
      FROM journal_lines l
      JOIN journal_entries e ON e.id = l.journal_entry_id
      JOIN documents doc ON doc.id = e.source_id
      JOIN accounts a ON a.id = l.account_id
      JOIN vendors v ON v.id = l.vendor_id
     WHERE l.company_id = ${companyId}::uuid
       AND e.source_type::text = 'JOURNAL'
       AND a.account_type_code = 'ACCOUNTS_PAYABLE'
       AND l.entry_date <= ${asOf}::date
     GROUP BY doc.id, doc.doc_no, doc.doc_date, l.vendor_id, v.name`);

  const items: OpenPayable[] = [];
  for (const d of docs) {
    const open = new Decimal(d.open);
    if (open.isZero()) continue;
    const credit = d.type !== "BILL";
    items.push({
      documentId: d.id, type: d.type, docNo: d.doc_no, referenceNo: d.reference_no, date: d.doc_date, dueDate: d.due_date,
      vendorId: d.vendor_id, vendorName: d.name, total: new Decimal(d.total), open: credit ? open.negated() : open,
    });
  }
  for (const j of journals) {
    const open = new Decimal(j.open);
    if (open.isZero()) continue;
    items.push({
      documentId: j.id, type: "JOURNAL", docNo: j.doc_no, referenceNo: null, date: j.doc_date, dueDate: j.doc_date,
      vendorId: j.vendor_id, vendorName: j.name, total: open.abs(), open,
    });
  }
  return items.sort((a, b) => a.vendorName.localeCompare(b.vendorName) || a.date.localeCompare(b.date) || a.docNo.localeCompare(b.docNo));
}

/** Balance of each vendor in the AP control account(s), from the ledger (positive = we owe). */
export async function vendorLedgerBalances(tx: Tx, companyId: string, asOf: ISODate) {
  const rows = await tx.$queryRaw<{ vendor_id: string | null; balance: string }[]>(Prisma.sql`
    SELECT l.vendor_id, sum(l.home_credit - l.home_debit)::text AS balance
      FROM journal_lines l
      JOIN accounts a ON a.id = l.account_id
     WHERE l.company_id = ${companyId}::uuid
       AND a.account_type_code = 'ACCOUNTS_PAYABLE'
       AND l.entry_date <= ${asOf}::date
     GROUP BY l.vendor_id`);
  return new Map(rows.map((r) => [r.vendor_id ?? "", new Decimal(r.balance)]));
}

export interface PayablesReconciliation {
  /** AP control account balance (ledger). */
  control: string;
  /** Sum of open items (AP ageing). */
  subledger: string;
  difference: string;
  mismatches: { vendorId: string; name: string; ledger: string; openItems: string }[];
  /** Documents whose stored open balance disagrees with their applications. */
  balanceIssues: { documentId: string; type: string; docNo: string; stored: string; expected: string }[];
}

export async function reconcilePayables(tx: Tx, companyId: string, asOf: ISODate): Promise<PayablesReconciliation> {
  const items = await openPayables(tx, companyId, asOf);
  const ledger = await vendorLedgerBalances(tx, companyId, asOf);
  const byVendor = new Map<string, Decimal>();
  for (const i of items) byVendor.set(i.vendorId, (byVendor.get(i.vendorId) ?? ZERO).plus(i.open));
  const ids = new Set([...ledger.keys(), ...byVendor.keys()]);
  const names = await tx.vendor.findMany({ where: { companyId, id: { in: [...ids].filter(Boolean) } }, select: { id: true, name: true } });
  const mismatches: PayablesReconciliation["mismatches"] = [];
  let control = ZERO;
  let subledger = ZERO;
  for (const id of ids) {
    const l = ledger.get(id) ?? ZERO;
    const o = byVendor.get(id) ?? ZERO;
    control = control.plus(l);
    subledger = subledger.plus(o);
    if (!l.equals(o)) {
      mismatches.push({ vendorId: id, name: names.find((n) => n.id === id)?.name ?? "(no vendor)", ledger: l.toFixed(2), openItems: o.toFixed(2) });
    }
  }

  const bad = await tx.$queryRaw<{ id: string; type: string; doc_no: string; stored: string; expected: string }[]>(Prisma.sql`
    SELECT d.id, d.type::text AS type, d.doc_no, d.balance::text AS stored,
           (CASE WHEN d.status::text = 'POSTED' THEN d.total - coalesce((
              SELECT sum(a.amount) FROM applications a
               WHERE CASE WHEN d.type::text = 'BILL' THEN a.target_document_id = d.id
                          ELSE a.source_document_id = d.id END), 0)
                 ELSE 0 END)::text AS expected
      FROM documents d
     WHERE d.company_id = ${companyId}::uuid
       AND d.type::text IN ('BILL', 'BILL_PAYMENT', 'VENDOR_CREDIT')`);
  const balanceIssues = bad
    .filter((b) => !new Decimal(b.stored).equals(b.expected))
    .map((b) => ({ documentId: b.id, type: b.type, docNo: b.doc_no, stored: new Decimal(b.stored).toFixed(2), expected: new Decimal(b.expected).toFixed(2) }));

  return { control: control.toFixed(2), subledger: subledger.toFixed(2), difference: control.minus(subledger).toFixed(2), mismatches, balanceIssues };
}
