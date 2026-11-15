import { z } from "zod";
import { Prisma, withCompany } from "@/lib/db";
import { notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, type ISODate } from "@/ledger/dates";
import { assertLedgerIntegrity } from "@/ledger/integrity";
import { Decimal, ZERO } from "@/ledger/money";
import { customerLedgerBalances, openReceivables } from "@/ledger/subledger";

/**
 * Receivables reports. AR Ageing and Open Invoices are always open-item
 * reports (no cash/accrual toggle — CLAUDE.md H7). Every report first runs the
 * integrity check, which includes AR sub-ledger = AR control (E2).
 */

export const AGEING_BUCKETS = ["Current", "1 – 30", "31 – 60", "61 – 90", "91 and over"] as const;

const daysBetween = (from: ISODate, to: ISODate) =>
  Math.round((parseISODate(to).getTime() - parseISODate(from).getTime()) / 86_400_000);

function bucketOf(daysPastDue: number): number {
  if (daysPastDue <= 0) return 0;
  if (daysPastDue <= 30) return 1;
  if (daysPastDue <= 60) return 2;
  if (daysPastDue <= 90) return 3;
  return 4;
}

export interface AgeingRow {
  customerId: string;
  customerName: string;
  buckets: string[]; // one per AGEING_BUCKETS
  total: string;
  items: {
    documentId: string; type: string; docNo: string; date: ISODate; dueDate: ISODate;
    daysPastDue: number; bucket: number; total: string; open: string;
  }[];
}

export async function getArAgeing(actor: Actor, asOf: ISODate) {
  assertCan(actor, "reports.view");
  parseISODate(asOf, "report date");
  return withCompany(actor.companyId, async (tx) => {
    const integrity = await assertLedgerIntegrity(tx, actor.companyId, asOf);
    const items = await openReceivables(tx, actor.companyId, asOf);
    const rows = new Map<string, { name: string; buckets: Decimal[]; items: AgeingRow["items"] }>();
    const totals = AGEING_BUCKETS.map(() => ZERO);
    for (const i of items) {
      const days = daysBetween(i.dueDate, asOf);
      const b = bucketOf(days);
      const row = rows.get(i.customerId) ?? { name: i.customerName, buckets: AGEING_BUCKETS.map(() => ZERO), items: [] };
      row.buckets[b] = row.buckets[b].plus(i.open);
      totals[b] = totals[b].plus(i.open);
      row.items.push({
        documentId: i.documentId, type: i.type, docNo: i.docNo, date: i.date, dueDate: i.dueDate,
        daysPastDue: Math.max(days, 0), bucket: b, total: i.total.toFixed(2), open: i.open.toFixed(2),
      });
      rows.set(i.customerId, row);
    }
    const out: AgeingRow[] = [...rows.entries()].map(([customerId, r]) => ({
      customerId,
      customerName: r.name,
      buckets: r.buckets.map((b) => b.toFixed(2)),
      total: r.buckets.reduce((a, b) => a.plus(b), ZERO).toFixed(2),
      items: r.items,
    }));
    const grand = totals.reduce((a, b) => a.plus(b), ZERO);
    return {
      asOf,
      rows: out.sort((a, b) => a.customerName.localeCompare(b.customerName)),
      totals: totals.map((t) => t.toFixed(2)),
      total: grand.toFixed(2),
      /** AR control account balance; equal to `total` (checked by the integrity check). */
      controlBalance: integrity.receivables.control,
    };
  });
}

/** Customer balances (open item = ledger), as at a date. */
export async function getCustomerBalances(actor: Actor, asOf: ISODate) {
  assertCan(actor, "reports.view");
  parseISODate(asOf, "report date");
  return withCompany(actor.companyId, async (tx) => {
    await assertLedgerIntegrity(tx, actor.companyId, asOf);
    const balances = await customerLedgerBalances(tx, actor.companyId, asOf);
    const customers = await tx.customer.findMany({ where: { companyId: actor.companyId }, orderBy: { name: "asc" } });
    const rows = customers
      .map((c) => ({ customerId: c.id, name: c.name, balance: balances.get(c.id) ?? ZERO }))
      .filter((r) => !r.balance.isZero());
    return {
      asOf,
      rows: rows.map((r) => ({ ...r, balance: r.balance.toFixed(2) })),
      total: rows.reduce((a, r) => a.plus(r.balance), ZERO).toFixed(2),
    };
  });
}

/**
 * Customer statement (balance-forward): opening balance, every AR movement in
 * the period, and the closing balance — all from the ledger.
 */
export async function getCustomerStatement(actor: Actor, customerId: string, from: ISODate, to: ISODate) {
  assertCan(actor, "reports.view");
  parseISODate(from, "start date");
  parseISODate(to, "end date");
  if (from > to) throw validation("The start date must be on or before the end date.");
  if (!z.uuid().safeParse(customerId).success) throw notFound("Customer not found.");
  return withCompany(actor.companyId, async (tx) => {
    await assertLedgerIntegrity(tx, actor.companyId, to);
    const customer = await tx.customer.findFirst({ where: { id: customerId, companyId: actor.companyId } });
    if (!customer) throw notFound("Customer not found.");
    const [opening] = await tx.$queryRaw<{ balance: string | null }[]>(Prisma.sql`
      SELECT sum(l.home_debit - l.home_credit)::text AS balance
        FROM journal_lines l JOIN accounts a ON a.id = l.account_id
       WHERE l.company_id = ${actor.companyId}::uuid AND l.customer_id = ${customerId}::uuid
         AND a.account_type_code = 'ACCOUNTS_RECEIVABLE' AND l.entry_date < ${from}::date`);
    const moves = await tx.$queryRaw<
      { entry_no: number; entry_date: string; is_reversal: boolean; source_id: string; source_type: string; doc_no: string; due_date: string | null; amount: string }[]
    >(Prisma.sql`
      SELECT e.entry_no, e.entry_date::text AS entry_date, e.is_reversal, e.source_id, e.source_type::text AS source_type,
             doc.doc_no, doc.due_date::text AS due_date, sum(l.home_debit - l.home_credit)::text AS amount
        FROM journal_lines l
        JOIN journal_entries e ON e.id = l.journal_entry_id
        JOIN documents doc ON doc.id = e.source_id
        JOIN accounts a ON a.id = l.account_id
       WHERE l.company_id = ${actor.companyId}::uuid AND l.customer_id = ${customerId}::uuid
         AND a.account_type_code = 'ACCOUNTS_RECEIVABLE'
         AND l.entry_date >= ${from}::date AND l.entry_date <= ${to}::date
       GROUP BY e.id, doc.doc_no, doc.due_date
       ORDER BY e.entry_date, e.entry_no`);
    let balance = new Decimal(opening?.balance ?? 0);
    const openingBalance = balance;
    const lines = moves.map((m) => {
      const amount = new Decimal(m.amount);
      balance = balance.plus(amount);
      return {
        date: m.entry_date,
        documentId: m.source_id,
        type: m.source_type,
        docNo: m.doc_no,
        dueDate: m.due_date,
        isReversal: m.is_reversal,
        entryNo: m.entry_no,
        charge: amount.isPositive() ? amount.toFixed(2) : "",
        credit: amount.isNegative() ? amount.abs().toFixed(2) : "",
        balance: balance.toFixed(2),
      };
    });
    return {
      customer: { id: customer.id, name: customer.name, billingAddress: customer.billingAddress },
      from,
      to,
      opening: openingBalance.toFixed(2),
      lines,
      closing: balance.toFixed(2),
    };
  });
}
