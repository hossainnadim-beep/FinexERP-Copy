import type { Tx } from "@/lib/db";
import type { ISODate } from "./dates";
import { Decimal, ZERO } from "./money";

/**
 * Banking control checks (CLAUDE.md E2):
 *  - Undeposited Funds balance = payments / receipts waiting to be deposited
 *  - Reconciled balance = bank statement balance, and every ticked item still equals
 *    the ledger effect of its document
 */

export interface UndepositedReconciliation {
  /** Undeposited Funds control account balance (ledger). */
  control: string;
  /** Posted payments and sales receipts held in Undeposited Funds and not yet deposited. */
  subledger: string;
  difference: string;
}

export async function reconcileUndepositedFunds(tx: Tx, companyId: string, asOf: ISODate): Promise<UndepositedReconciliation> {
  const uf = await tx.account.findFirst({ where: { companyId, systemRole: "UNDEPOSITED_FUNDS" }, select: { id: true } });
  if (!uf) return { control: "0.00", subledger: "0.00", difference: "0.00" };
  const ctl = await tx.$queryRaw<{ v: string }[]>`
    SELECT COALESCE(SUM(home_debit - home_credit), 0)::text AS v
      FROM journal_lines WHERE company_id = ${companyId}::uuid AND account_id = ${uf.id}::uuid AND entry_date <= ${asOf}::date`;
  const held = await tx.$queryRaw<{ v: string }[]>`
    SELECT COALESCE(SUM(d.total - d.withholding_total), 0)::text AS v
      FROM documents d
     WHERE d.company_id = ${companyId}::uuid AND d.type::text IN ('PAYMENT', 'SALES_RECEIPT') AND d.status::text = 'POSTED'
       AND d.deposit_account_id = ${uf.id}::uuid AND d.doc_date <= ${asOf}::date
       AND NOT EXISTS (
         SELECT 1 FROM deposit_items i JOIN documents dep ON dep.id = i.deposit_id AND dep.company_id = i.company_id
          WHERE i.company_id = d.company_id AND i.source_document_id = d.id AND dep.doc_date <= ${asOf}::date)`;
  const control = new Decimal(ctl[0].v);
  const subledger = new Decimal(held[0].v);
  return { control: control.toFixed(2), subledger: subledger.toFixed(2), difference: control.minus(subledger).toFixed(2) };
}

export interface ReconciliationIssue {
  accountId: string;
  accountName: string;
  problem: string;
}

export interface BankReconciliationCheck {
  issues: ReconciliationIssue[];
}

/** Every finished reconciliation must still tie, and no ticked item may have drifted from the ledger. */
export async function verifyBankReconciliations(tx: Tx, companyId: string): Promise<BankReconciliationCheck> {
  const issues: ReconciliationIssue[] = [];
  const accounts = await tx.account.findMany({
    where: { companyId, reconciliations: { some: { status: "FINISHED" } } },
    select: { id: true, code: true, name: true, accountTypeCode: true },
  });
  for (const a of accounts) {
    const name = `${a.code} ${a.name}`;
    const sign = a.accountTypeCode === "CREDIT_CARD" ? -1 : 1;
    const latest = await tx.reconciliation.findFirst({
      where: { companyId, accountId: a.id, status: "FINISHED" }, orderBy: [{ statementDate: "desc" }, { finishedAt: "desc" }],
    });
    const items = await tx.reconciliationItem.findMany({
      where: { companyId, accountId: a.id, reconciliation: { status: "FINISHED" } },
      include: { document: { select: { docNo: true } } },
    });
    const cleared = items.reduce((s, i) => s.plus(i.amount), ZERO).times(sign);
    if (latest && !cleared.equals(latest.statementEndingBalance)) {
      issues.push({ accountId: a.id, accountName: name, problem: `reconciled balance ${cleared.toFixed(2)} differs from the statement balance ${latest.statementEndingBalance.toFixed(2)}` });
    }
    if (items.length) {
      const current = await tx.$queryRaw<{ document_id: string; v: string }[]>`
        SELECT e.source_id AS document_id, SUM(l.home_debit - l.home_credit)::text AS v
          FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id AND e.company_id = l.company_id
         WHERE l.company_id = ${companyId}::uuid AND l.account_id = ${a.id}::uuid
           AND e.source_id = ANY(${items.map((i) => i.documentId)}::uuid[])
         GROUP BY e.source_id`;
      const byDoc = new Map(current.map((c) => [c.document_id, new Decimal(c.v)]));
      for (const i of items) {
        const now = byDoc.get(i.documentId) ?? ZERO;
        if (!now.equals(i.amount)) {
          issues.push({ accountId: a.id, accountName: name, problem: `document ${i.document.docNo} was reconciled at ${i.amount.toFixed(2)} but the ledger now shows ${now.toFixed(2)}` });
        }
      }
    }
  }
  return { issues };
}
