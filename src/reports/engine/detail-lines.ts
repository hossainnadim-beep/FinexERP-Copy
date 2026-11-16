import { Prisma, type Tx } from "@/lib/db";
import type { ISODate } from "@/ledger/dates";
import { Decimal } from "@/ledger/money";
import { cashAdjustments } from "./cash-basis";
import type { Basis } from "./ledger-lines";
import type { DateRange } from "./periods";

/**
 * Line-level view of the ledger for the list reports (Journal, Transaction
 * Detail by Account, Sales by Customer, Expenses by Vendor).
 *
 * On the cash basis the calculated adjustment lines of cash-basis.ts are
 * added, grouped per document and date, so the list reports agree with the
 * cash-basis Profit and Loss and Trial Balance. They are not ledger entries.
 */
export interface DetailLine {
  date: ISODate;
  /** Null for a cash-basis adjustment line. */
  entryId: string | null;
  entryNo: number | null;
  /** Groups the lines of one journal entry, or of one document's adjustments on one date. */
  groupKey: string;
  isReversal: boolean;
  documentId: string;
  documentType: string;
  docNo: string | null;
  /** Customer or vendor of the line, else of the document. */
  partyName: string | null;
  /** Customer / vendor of the DOCUMENT (used by the sales and expense summaries). */
  documentCustomerId: string | null;
  documentVendorId: string | null;
  accountId: string;
  description: string;
  /** Debit-positive, home currency. */
  amount: Decimal;
  cashBasisAdjustment: boolean;
}

export async function detailLines(tx: Tx, companyId: string, range: DateRange, basis: Basis): Promise<DetailLine[]> {
  const rows = await tx.$queryRaw<
    {
      entry_date: string; entry_id: string; entry_no: number; is_reversal: boolean; source_id: string; source_type: string; doc_no: string | null;
      party: string | null; doc_customer: string | null; doc_vendor: string | null; account_id: string; description: string | null; memo: string | null; amount: string;
    }[]
  >(Prisma.sql`
    SELECT l.entry_date::text AS entry_date, e.id AS entry_id, e.entry_no, e.is_reversal,
           e.source_id, e.source_type::text AS source_type, doc.doc_no,
           coalesce(lc.name, lv.name, dc.name, dv.name) AS party,
           doc.customer_id AS doc_customer, doc.vendor_id AS doc_vendor,
           l.account_id, l.description, e.memo, (l.home_debit - l.home_credit)::text AS amount
      FROM journal_lines l
      JOIN journal_entries e ON e.id = l.journal_entry_id
      LEFT JOIN documents doc ON doc.id = e.source_id
      LEFT JOIN customers lc ON lc.id = l.customer_id
      LEFT JOIN vendors lv ON lv.id = l.vendor_id
      LEFT JOIN customers dc ON dc.id = doc.customer_id
      LEFT JOIN vendors dv ON dv.id = doc.vendor_id
     WHERE l.company_id = ${companyId}::uuid
       AND l.entry_date >= ${range.from}::date AND l.entry_date <= ${range.to}::date
     ORDER BY l.entry_date, e.entry_no, l.line_no`);
  const lines: DetailLine[] = rows.map((r) => ({
    date: r.entry_date, entryId: r.entry_id, entryNo: r.entry_no, groupKey: r.entry_id, isReversal: r.is_reversal,
    documentId: r.source_id, documentType: r.source_type, docNo: r.doc_no, partyName: r.party,
    documentCustomerId: r.doc_customer, documentVendorId: r.doc_vendor,
    accountId: r.account_id, description: r.description ?? r.memo ?? "", amount: new Decimal(r.amount), cashBasisAdjustment: false,
  }));
  if (basis !== "CASH") return lines;

  const adjustments = (await cashAdjustments(tx, companyId)).filter((a) => a.date >= range.from && a.date <= range.to);
  if (adjustments.length === 0) return lines;
  const ids = [...new Set(adjustments.map((a) => a.documentId))];
  const docs = await tx.$queryRaw<{ id: string; customer_id: string | null; vendor_id: string | null; party: string | null }[]>(Prisma.sql`
    SELECT d.id, d.customer_id, d.vendor_id, coalesce(c.name, v.name) AS party
      FROM documents d
      LEFT JOIN customers c ON c.id = d.customer_id
      LEFT JOIN vendors v ON v.id = d.vendor_id
     WHERE d.company_id = ${companyId}::uuid AND d.id = ANY(${ids}::uuid[])`);
  const docOf = new Map(docs.map((d) => [d.id, d]));
  for (const a of adjustments) {
    const d = docOf.get(a.documentId);
    lines.push({
      date: a.date, entryId: null, entryNo: null, groupKey: `cash:${a.documentId}:${a.date}`, isReversal: false,
      documentId: a.documentId, documentType: a.documentType, docNo: a.docNo, partyName: d?.party ?? null,
      documentCustomerId: d?.customer_id ?? null, documentVendorId: d?.vendor_id ?? null,
      accountId: a.accountId, description: a.description, amount: a.amount, cashBasisAdjustment: true,
    });
  }
  // Stable: ledger lines keep their order; adjustments follow the ledger lines of the same date.
  return lines.sort((x, y) => x.date.localeCompare(y.date));
}
