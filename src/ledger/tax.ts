import { Prisma, type Tx } from "@/lib/db";
import { parseISODate, type ISODate } from "./dates";

/**
 * Tax control check (CLAUDE.md C2, G): the tax accounts must agree with the tax
 * lines of the documents that posted to them.
 *
 * For every posted sales or purchase document, what its CURRENT ledger entry
 * moved on Output VAT Payable, Supplementary Duty Payable and Input VAT
 * Receivable must equal what its tax lines say (signed: credit notes and vendor
 * credits reverse). A document that touches a tax account without tax lines, or
 * whose stored VAT total differs from its tax lines, is reported too.
 * Manual journals are not part of this check: they appear on both sides as entered.
 */

export interface TaxPostingIssue {
  documentId: string;
  documentType: string;
  docNo: string;
  problem: string;
}

export interface TaxPostingsCheck {
  issues: TaxPostingIssue[];
}

const TAX_DOC_TYPES = ["INVOICE", "SALES_RECEIPT", "CREDIT_NOTE", "BILL", "EXPENSE", "CHEQUE", "VENDOR_CREDIT"];
const TAX_ROLES = ["VAT_OUTPUT_PAYABLE", "SD_PAYABLE", "VAT_INPUT_RECEIVABLE"];

export async function verifyTaxPostings(tx: Tx, companyId: string, asOf: ISODate): Promise<TaxPostingsCheck> {
  parseISODate(asOf, "date");
  const mismatches = await tx.$queryRaw<{ id: string; type: string; doc_no: string; role: string; expected: string; actual: string }[]>(Prisma.sql`
    WITH exp AS (
      SELECT t.document_id, t.account_id,
             SUM(CASE WHEN t.direction = 'OUTPUT' THEN t.sign * t.amount ELSE -t.sign * t.amount END) AS e
        FROM document_tax_lines t
        JOIN accounts a ON a.id = t.account_id AND a.company_id = t.company_id AND a.system_role = ANY(${TAX_ROLES}::text[])
       WHERE t.company_id = ${companyId}::uuid
       GROUP BY t.document_id, t.account_id
    ), act AS (
      SELECT d.id AS document_id, l.account_id, SUM(l.home_credit - l.home_debit) AS a
        FROM documents d
        JOIN journal_lines l ON l.journal_entry_id = d.current_journal_entry_id AND l.company_id = d.company_id
        JOIN accounts a ON a.id = l.account_id AND a.company_id = l.company_id AND a.system_role = ANY(${TAX_ROLES}::text[])
       WHERE d.company_id = ${companyId}::uuid AND d.status::text = 'POSTED' AND d.type::text = ANY(${TAX_DOC_TYPES}::text[])
       GROUP BY d.id, l.account_id
    )
    SELECT d.id, d.type::text AS type, d.doc_no, a.system_role AS role,
           COALESCE(exp.e, 0)::text AS expected, COALESCE(act.a, 0)::text AS actual
      FROM exp
      FULL JOIN act ON act.document_id = exp.document_id AND act.account_id = exp.account_id
      JOIN documents d ON d.id = COALESCE(exp.document_id, act.document_id) AND d.company_id = ${companyId}::uuid
      JOIN accounts a ON a.id = COALESCE(exp.account_id, act.account_id)
     WHERE d.status::text = 'POSTED' AND d.type::text = ANY(${TAX_DOC_TYPES}::text[]) AND d.doc_date <= ${asOf}::date
       AND COALESCE(exp.e, 0) <> COALESCE(act.a, 0)
     ORDER BY d.doc_no
     LIMIT 200`);
  const totals = await tx.$queryRaw<{ id: string; type: string; doc_no: string; stored: string; lines: string }[]>(Prisma.sql`
    SELECT d.id, d.type::text AS type, d.doc_no, d.tax_total::text AS stored, COALESCE(SUM(t.amount) FILTER (WHERE t.component::text = 'VAT'), 0)::text AS lines
      FROM documents d
      LEFT JOIN document_tax_lines t ON t.document_id = d.id AND t.company_id = d.company_id
     WHERE d.company_id = ${companyId}::uuid AND d.status::text = 'POSTED' AND d.doc_date <= ${asOf}::date
       AND d.type::text = ANY(${TAX_DOC_TYPES}::text[])
     GROUP BY d.id
    HAVING d.tax_total <> COALESCE(SUM(t.amount) FILTER (WHERE t.component::text = 'VAT'), 0)
     ORDER BY d.doc_no
     LIMIT 200`);
  const label = (r: string) => (r === "VAT_OUTPUT_PAYABLE" ? "Output VAT Payable" : r === "SD_PAYABLE" ? "Supplementary Duty Payable" : "Input VAT Receivable");
  return {
    issues: [
      ...mismatches.map((m) => ({
        documentId: m.id, documentType: m.type, docNo: m.doc_no,
        problem: `${label(m.role)}: the ledger entry moved ${m.actual} but its tax lines say ${m.expected}`,
      })),
      ...totals.map((t) => ({
        documentId: t.id, documentType: t.type, docNo: t.doc_no,
        problem: `stored VAT total ${t.stored} differs from its tax lines (${t.lines})`,
      })),
    ],
  };
}
