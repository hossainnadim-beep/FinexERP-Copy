import { reconcileUndepositedFunds, verifyBankReconciliations, type BankReconciliationCheck, type UndepositedReconciliation } from "./banking";
import { Prisma, withCompany, type Tx } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { parseISODate, type ISODate } from "./dates";
import { Decimal, ZERO } from "./money";
import { reconcilePayables, type PayablesReconciliation } from "./payables";
import { reconcileReceivables, type ReceivablesReconciliation } from "./subledger";
import { verifyTaxPostings, type TaxPostingsCheck } from "./tax";

/**
 * Ledger integrity checks (CLAUDE.md C2, C3).
 *
 * verifyAccountingEquation() runs before every report, after every posting
 * batch in the tests, and on demand from the Data Integrity screen. If
 * anything fails, reports are BLOCKED and the offending entries are listed.
 * A difference is never plugged.
 */

export interface UnbalancedEntry {
  entryId: string;
  entryNo: number;
  entryDate: ISODate;
  documentId: string;
  documentType: string;
  docNo: string | null;
  lineCount: number;
  debit: string;
  credit: string;
  homeDebit: string;
  homeCredit: string;
  problem: string;
}

export interface DocumentLinkIssue {
  documentId: string;
  documentType: string;
  docNo: string;
  problem: string;
}

export interface IntegrityResult {
  asOf: ISODate;
  ok: boolean;
  // Assets = Liabilities + Equity, where equity includes profit not yet closed
  assets: string;
  liabilities: string;
  /** Equity accounts as posted (capital, retained earnings, reserves, less drawings). */
  equity: string;
  income: string;
  expenses: string;
  /** Income − expenses for all periods up to the date (flows into equity). */
  netIncome: string;
  /** Assets − (Liabilities + Equity + Net income). Must be zero. */
  equationDifference: string;
  trialBalanceDebits: string;
  trialBalanceCredits: string;
  /** Total debits − total credits. Must be zero. */
  trialBalanceDifference: string;
  unbalancedEntries: UnbalancedEntry[];
  documentLinkIssues: DocumentLinkIssue[];
  /** AR sub-ledger (open items) vs AR control account (E2). */
  receivables: ReceivablesReconciliation;
  /** AP sub-ledger (open items) vs AP control account (E2). */
  payables: PayablesReconciliation;
  /** Undeposited Funds vs payments waiting to be deposited (E2). */
  undepositedFunds: UndepositedReconciliation;
  /** Finished bank reconciliations still tie to their statements (E2). */
  bankReconciliations: BankReconciliationCheck;
  /** Tax accounts agree with the tax lines of the documents that posted to them (Phase 6, only when tax is used). */
  taxPostings: TaxPostingsCheck;
}

export class IntegrityError extends AppError {
  constructor(public readonly result: IntegrityResult) {
    super(
      "INTEGRITY",
      `The ledger failed its integrity check as at ${result.asOf}; reports are blocked until it is resolved.`,
    );
    this.name = "AppError";
  }
}

export async function verifyAccountingEquationTx(tx: Tx, companyId: string, asOf: ISODate): Promise<IntegrityResult> {
  parseISODate(asOf, "date"); // validates; dates are passed to SQL as ISO text, never as JS Dates

  const byClass = await tx.$queryRaw<{ class: string; d: string; c: string }[]>(Prisma.sql`
    SELECT t.class::text AS class,
           coalesce(sum(l.home_debit), 0)::text AS d,
           coalesce(sum(l.home_credit), 0)::text AS c
      FROM journal_lines l
      JOIN accounts a ON a.id = l.account_id
      JOIN account_types t ON t.code = a.account_type_code
     WHERE l.company_id = ${companyId}::uuid AND l.entry_date <= ${asOf}::date
     GROUP BY t.class`);
  const net = (cls: string, side: "debit" | "credit") => {
    const row = byClass.find((r) => r.class === cls);
    if (!row) return ZERO;
    const d = new Decimal(row.d);
    const c = new Decimal(row.c);
    return side === "debit" ? d.minus(c) : c.minus(d);
  };
  const assets = net("ASSET", "debit");
  const liabilities = net("LIABILITY", "credit");
  const equity = net("EQUITY", "credit");
  const income = net("INCOME", "credit");
  const expenses = net("EXPENSE", "debit");
  const netIncome = income.minus(expenses);
  const equationDifference = assets.minus(liabilities.plus(equity).plus(netIncome));
  const tbDebits = byClass.reduce((s, r) => s.plus(r.d), ZERO);
  const tbCredits = byClass.reduce((s, r) => s.plus(r.c), ZERO);

  // Entries that do not balance or have fewer than two lines (the database
  // triggers make this impossible; the check proves it).
  const bad = await tx.$queryRaw<
    {
      id: string; entry_no: number; entry_date: string; source_id: string; source_type: string; doc_no: string | null;
      n: number; d: string; c: string; hd: string; hc: string;
    }[]
  >(Prisma.sql`
    SELECT e.id, e.entry_no, e.entry_date::text AS entry_date, e.source_id, e.source_type::text AS source_type, doc.doc_no,
           count(l.id)::int AS n,
           coalesce(sum(l.debit), 0)::text AS d, coalesce(sum(l.credit), 0)::text AS c,
           coalesce(sum(l.home_debit), 0)::text AS hd, coalesce(sum(l.home_credit), 0)::text AS hc
      FROM journal_entries e
      LEFT JOIN journal_lines l ON l.journal_entry_id = e.id
      LEFT JOIN documents doc ON doc.id = e.source_id
     WHERE e.company_id = ${companyId}::uuid AND e.entry_date <= ${asOf}::date
     GROUP BY e.id, doc.doc_no
    HAVING count(l.id) < 2
        OR coalesce(sum(l.debit), 0) <> coalesce(sum(l.credit), 0)
        OR coalesce(sum(l.home_debit), 0) <> coalesce(sum(l.home_credit), 0)
     ORDER BY e.entry_no
     LIMIT 200`);
  const unbalancedEntries: UnbalancedEntry[] = bad.map((b) => ({
    entryId: b.id,
    entryNo: b.entry_no,
    entryDate: b.entry_date,
    documentId: b.source_id,
    documentType: b.source_type,
    docNo: b.doc_no,
    lineCount: b.n,
    debit: b.d,
    credit: b.c,
    homeDebit: b.hd,
    homeCredit: b.hc,
    problem:
      b.n < 2
        ? `has ${b.n} line(s); at least two are required`
        : b.d !== b.c
          ? `debits ${b.d} do not equal credits ${b.c}`
          : `home-currency debits ${b.hd} do not equal credits ${b.hc}`,
  }));

  // Two-way document ↔ entry links (A6).
  const links = await tx.$queryRaw<{ id: string; type: string; doc_no: string; problem: string }[]>(Prisma.sql`
    SELECT d.id, d.type::text AS type, d.doc_no,
           CASE
             WHEN e.id IS NULL THEN 'has no ledger entry'
             WHEN e.is_reversal THEN 'points to a reversing entry'
             WHEN d.status = 'POSTED' AND r.id IS NOT NULL THEN 'is posted but its ledger entry has been reversed'
             ELSE 'is void but its ledger entry has not been reversed'
           END AS problem
      FROM documents d
      LEFT JOIN journal_entries e ON e.id = d.current_journal_entry_id
      LEFT JOIN journal_entries r ON r.reverses_entry_id = e.id
     WHERE d.company_id = ${companyId}::uuid
       AND d.status::text <> 'NON_POSTING' -- estimates never post
       AND (e.id IS NULL OR e.is_reversal
            OR (d.status = 'POSTED' AND r.id IS NOT NULL)
            OR (d.status = 'VOID' AND r.id IS NULL))
     ORDER BY d.doc_no
     LIMIT 200`);
  const documentLinkIssues = links.map((l) => ({
    documentId: l.id,
    documentType: l.type,
    docNo: l.doc_no,
    problem: l.problem,
  }));

  const receivables = await reconcileReceivables(tx, companyId, asOf);
  const payables = await reconcilePayables(tx, companyId, asOf);
  const undepositedFunds = await reconcileUndepositedFunds(tx, companyId, asOf);
  const bankReconciliations = await verifyBankReconciliations(tx, companyId);
  const taxPostings = await verifyTaxPostings(tx, companyId, asOf);
  const tbDifference = tbDebits.minus(tbCredits);
  return {
    asOf,
    ok:
      equationDifference.isZero() &&
      tbDifference.isZero() &&
      unbalancedEntries.length === 0 &&
      documentLinkIssues.length === 0 &&
      receivables.mismatches.length === 0 &&
      receivables.balanceIssues.length === 0 &&
      payables.mismatches.length === 0 &&
      payables.balanceIssues.length === 0 &&
      new Decimal(undepositedFunds.difference).isZero() &&
      bankReconciliations.issues.length === 0 &&
      taxPostings.issues.length === 0,
    receivables,
    payables,
    undepositedFunds,
    bankReconciliations,
    taxPostings,
    assets: assets.toFixed(2),
    liabilities: liabilities.toFixed(2),
    equity: equity.toFixed(2),
    income: income.toFixed(2),
    expenses: expenses.toFixed(2),
    netIncome: netIncome.toFixed(2),
    equationDifference: equationDifference.toFixed(2),
    trialBalanceDebits: tbDebits.toFixed(2),
    trialBalanceCredits: tbCredits.toFixed(2),
    trialBalanceDifference: tbDifference.toFixed(2),
    unbalancedEntries,
    documentLinkIssues,
  };
}

/** Assets = Liabilities + Equity, as at a date (C2). */
export async function verifyAccountingEquation(companyId: string, asOf: ISODate): Promise<IntegrityResult> {
  return withCompany(companyId, (tx) => verifyAccountingEquationTx(tx, companyId, asOf));
}

/** Called at the start of every report: throws IntegrityError, so no report can show figures that do not tie. */
export async function assertLedgerIntegrity(tx: Tx, companyId: string, asOf: ISODate): Promise<IntegrityResult> {
  const result = await verifyAccountingEquationTx(tx, companyId, asOf);
  if (!result.ok) throw new IntegrityError(result);
  return result;
}
