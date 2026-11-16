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
export const TAX_ROLES = ["VAT_OUTPUT_PAYABLE", "SD_PAYABLE", "VAT_INPUT_RECEIVABLE"];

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
  // Payments with deductions (L3, L4): VDS Payable, TDS Payable, VDS Receivable and Advance Income Tax must
  // agree with the CURRENT deductions of each posted payment; the stored total and the certificates must too.
  const WH_ROLES = ["VDS_PAYABLE", "TDS_PAYABLE", "VDS_RECEIVABLE", "ADVANCE_INCOME_TAX"];
  const whMismatches = await tx.$queryRaw<{ id: string; type: string; doc_no: string; role: string; expected: string; actual: string }[]>(Prisma.sql`
    WITH exp AS (
      SELECT w.payment_document_id AS document_id, w.account_id,
             SUM(CASE WHEN w.direction = 'DEDUCTED_BY_US' THEN w.amount ELSE -w.amount END) AS e
        FROM withholdings w
       WHERE w.company_id = ${companyId}::uuid AND w.is_current
       GROUP BY w.payment_document_id, w.account_id
    ), act AS (
      SELECT d.id AS document_id, l.account_id, SUM(l.home_credit - l.home_debit) AS a
        FROM documents d
        JOIN journal_lines l ON l.journal_entry_id = d.current_journal_entry_id AND l.company_id = d.company_id
        JOIN accounts a ON a.id = l.account_id AND a.company_id = l.company_id AND a.system_role = ANY(${WH_ROLES}::text[])
       WHERE d.company_id = ${companyId}::uuid AND d.status::text = 'POSTED' AND d.type::text IN ('BILL_PAYMENT', 'PAYMENT')
       GROUP BY d.id, l.account_id
    )
    SELECT d.id, d.type::text AS type, d.doc_no, a.name AS role,
           COALESCE(exp.e, 0)::text AS expected, COALESCE(act.a, 0)::text AS actual
      FROM exp
      FULL JOIN act ON act.document_id = exp.document_id AND act.account_id = exp.account_id
      JOIN documents d ON d.id = COALESCE(exp.document_id, act.document_id) AND d.company_id = ${companyId}::uuid
      JOIN accounts a ON a.id = COALESCE(exp.account_id, act.account_id)
     WHERE d.status::text = 'POSTED' AND d.doc_date <= ${asOf}::date AND COALESCE(exp.e, 0) <> COALESCE(act.a, 0)
     ORDER BY d.doc_no
     LIMIT 200`);
  const whTotals = await tx.$queryRaw<{ id: string; type: string; doc_no: string; problem: string }[]>(Prisma.sql`
    SELECT d.id, d.type::text AS type, d.doc_no,
           CASE
             WHEN d.status::text <> 'POSTED' AND COALESCE(SUM(w.amount), 0) <> 0 THEN 'is not posted but still has current deductions'
             WHEN d.withholding_total <> COALESCE(SUM(w.amount) FILTER (WHERE w.is_current), 0) AND d.status::text = 'POSTED'
               THEN 'stored deductions ' || d.withholding_total::text || ' differ from its recorded deductions ' || COALESCE(SUM(w.amount) FILTER (WHERE w.is_current), 0)::text
             ELSE 'has a deduction without a valid certificate record'
           END AS problem
      FROM documents d
      LEFT JOIN withholdings w ON w.payment_document_id = d.id AND w.company_id = d.company_id AND w.is_current
     WHERE d.company_id = ${companyId}::uuid AND d.type::text IN ('BILL_PAYMENT', 'PAYMENT') AND d.doc_date <= ${asOf}::date
     GROUP BY d.id
    HAVING (d.status::text <> 'POSTED' AND COALESCE(SUM(w.amount), 0) <> 0)
        OR (d.status::text = 'POSTED' AND d.withholding_total <> COALESCE(SUM(w.amount) FILTER (WHERE w.is_current), 0))
        OR EXISTS (SELECT 1 FROM withholdings w2 LEFT JOIN tax_certificates c ON c.withholding_id = w2.id
                    WHERE w2.payment_document_id = d.id AND w2.is_current AND (c.id IS NULL OR c.status::text = 'VOID'))
     ORDER BY d.doc_no
     LIMIT 200`);
  const label = (r: string) => (r === "VAT_OUTPUT_PAYABLE" ? "Output VAT Payable" : r === "SD_PAYABLE" ? "Supplementary Duty Payable" : "Input VAT Receivable");
  return {
    issues: [
      ...whMismatches.map((m) => ({
        documentId: m.id, documentType: m.type, docNo: m.doc_no,
        problem: `${m.role}: the ledger entry moved ${m.actual} but its recorded deductions say ${m.expected}`,
      })),
      ...whTotals.map((t) => ({ documentId: t.id, documentType: t.type, docNo: t.doc_no, problem: t.problem })),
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
