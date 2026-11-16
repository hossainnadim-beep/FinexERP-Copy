import { z } from "zod";
import { Prisma, withCompany } from "@/lib/db";
import { notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { addDays, fiscalYearStart, nextFiscalYearStart, parseISODate, type ISODate } from "@/ledger/dates";
import { assertLedgerIntegrity } from "@/ledger/integrity";
import { Decimal, ZERO } from "@/ledger/money";
import { cashAdjustments, isVirtualAccount } from "./engine/cash-basis";
import { isProfitOrLoss, loadReportAccounts, type Basis } from "./engine/ledger-lines";

/**
 * General Ledger for a date range (management report, accrual or cash basis).
 *
 * On the cash basis the calculated adjustment lines of engine/cash-basis.ts
 * are listed next to the ledger lines, marked "Cash basis:", each linked to
 * the document it belongs to. They are not ledger entries.
 *
 * Each account shows its opening balance, every journal line with a running
 * balance, and its closing balance. Each line links back to its journal
 * entry and source document (J4).
 *
 * Automatic year-end close (I1) is shown, not hidden: at the first day of a
 * fiscal year inside the range, income and expense accounts are brought back
 * to zero and Retained Earnings receives the year's profit or loss, through
 * calculated "Year-end close" lines. These are not ledger entries. The
 * closing balance of every account therefore equals the Trial Balance at
 * the end date.
 */

export interface GeneralLedgerLine {
  date: ISODate;
  /** Null for a calculated year-end close line. */
  entryId: string | null;
  entryNo: number | null;
  documentId: string | null;
  documentType: string | null;
  docNo: string | null;
  description: string;
  debit: string;
  credit: string;
  /** Running balance, debit-positive. */
  balance: string;
  isReversal: boolean;
  yearEndClose: boolean;
}

export interface GeneralLedgerAccount {
  accountId: string;
  code: string;
  name: string;
  accountType: string;
  opening: string;
  lines: GeneralLedgerLine[];
  totalDebit: string;
  totalCredit: string;
  closing: string;
}

export interface GeneralLedger {
  from: ISODate;
  to: ISODate;
  basis: Basis;
  accounts: GeneralLedgerAccount[];
}

export async function getGeneralLedger(
  actor: Actor,
  params: { from: ISODate; to: ISODate; accountId?: string | null; basis?: Basis },
): Promise<GeneralLedger> {
  assertCan(actor, "reports.view");
  parseISODate(params.from, "start date"); // validate; dates go to SQL as ISO text
  parseISODate(params.to, "end date");
  if (params.from > params.to) throw validation("The start date must be on or before the end date.");
  if (params.accountId && !isVirtualAccount(params.accountId) && !z.uuid().safeParse(params.accountId).success) throw notFound("Account not found.");

  return withCompany(actor.companyId, async (tx) => {
    await assertLedgerIntegrity(tx, actor.companyId, params.to);
    const company = await tx.company.findUniqueOrThrow({
      where: { id: actor.companyId },
      select: { fiscalYearStartMonth: true },
    });
    const basis = params.basis ?? "ACCRUAL";
    const accounts = await loadReportAccounts(tx, actor.companyId, basis);
    const adjustments = basis === "CASH" ? await cashAdjustments(tx, actor.companyId) : [];
    if (params.accountId && !accounts.some((a) => a.id === params.accountId)) throw notFound("Account not found.");
    const retained = accounts.find((a) => a.systemRole === "RETAINED_EARNINGS");
    if (!retained) throw new Error("The Retained Earnings system account is missing");
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const isPL = (id: string) => {
      const a = byId.get(id);
      return a ? isProfitOrLoss(a) : false;
    };

    // ── Opening balances at `from` (same roll-forward rule as the Trial Balance) ──
    const fyOfFrom = fiscalYearStart(params.from, company.fiscalYearStartMonth);
    const before = await tx.$queryRaw<{ account_id: string; in_fy: boolean; d: string; c: string }[]>(Prisma.sql`
      SELECT account_id, (entry_date >= ${fyOfFrom}::date) AS in_fy,
             sum(home_debit)::text AS d, sum(home_credit)::text AS c
        FROM journal_lines
       WHERE company_id = ${actor.companyId}::uuid AND entry_date < ${params.from}::date
       GROUP BY account_id, in_fy`);
    const balance = new Map<string, Decimal>();
    for (const s of before) {
      const amount = new Decimal(s.d).minus(s.c);
      const target = isPL(s.account_id) && !s.in_fy ? retained.id : s.account_id;
      balance.set(target, (balance.get(target) ?? ZERO).plus(amount));
    }
    for (const adj of adjustments) {
      if (adj.date >= params.from) continue;
      const target = isPL(adj.accountId) && adj.date < fyOfFrom ? retained.id : adj.accountId;
      balance.set(target, (balance.get(target) ?? ZERO).plus(adj.amount));
    }
    const opening = new Map(balance);

    // ── Lines in the range ──
    const raw = await tx.$queryRaw<
      {
        account_id: string; entry_date: string; entry_id: string | null; entry_no: number | null; is_reversal: boolean;
        source_id: string; source_type: string; doc_no: string | null; description: string | null; memo: string | null;
        d: string; c: string;
      }[]
    >(Prisma.sql`
      SELECT l.account_id, l.entry_date::text AS entry_date, e.id AS entry_id, e.entry_no, e.is_reversal,
             e.source_id, e.source_type::text AS source_type, doc.doc_no,
             l.description, e.memo, l.home_debit::text AS d, l.home_credit::text AS c
        FROM journal_lines l
        JOIN journal_entries e ON e.id = l.journal_entry_id
        LEFT JOIN documents doc ON doc.id = e.source_id
       WHERE l.company_id = ${actor.companyId}::uuid
         AND l.entry_date >= ${params.from}::date AND l.entry_date <= ${params.to}::date
       ORDER BY l.entry_date, e.entry_no, l.line_no`);
    if (adjustments.length > 0) {
      for (const adj of adjustments) {
        if (adj.date < params.from || adj.date > params.to) continue;
        raw.push({
          account_id: adj.accountId, entry_date: adj.date, entry_id: null, entry_no: null, is_reversal: false,
          source_id: adj.documentId, source_type: adj.documentType, doc_no: adj.docNo, description: adj.description, memo: null,
          d: adj.amount.isPositive() ? adj.amount.toFixed(4) : "0", c: adj.amount.isNegative() ? adj.amount.abs().toFixed(4) : "0",
        });
      }
      // Stable: ledger lines keep their order; adjustments follow the ledger lines of the same date.
      raw.sort((a, b) => a.entry_date.localeCompare(b.entry_date));
    }

    // ── Fiscal-year boundaries inside the range (from < boundary <= to) ──
    const boundaries: ISODate[] = [];
    for (let b = nextFiscalYearStart(fyOfFrom); b <= params.to; b = nextFiscalYearStart(b)) {
      boundaries.push(b);
      if (boundaries.length > 50) throw validation("Choose a shorter date range.");
    }

    const out = new Map<string, { lines: GeneralLedgerLine[]; debit: Decimal; credit: Decimal }>();
    const bucket = (id: string) => {
      let b = out.get(id);
      if (!b) out.set(id, (b = { lines: [], debit: ZERO, credit: ZERO }));
      return b;
    };
    const push = (accountId: string, amount: Decimal, line: Omit<GeneralLedgerLine, "debit" | "credit" | "balance">) => {
      const b = bucket(accountId);
      const next = (balance.get(accountId) ?? ZERO).plus(amount);
      balance.set(accountId, next);
      if (amount.isPositive()) b.debit = b.debit.plus(amount);
      else b.credit = b.credit.plus(amount.abs());
      b.lines.push({
        ...line,
        debit: amount.isPositive() ? amount.toFixed(2) : "",
        credit: amount.isNegative() ? amount.abs().toFixed(2) : "",
        balance: next.toFixed(2),
      });
    };
    const closeYear = (boundary: ISODate) => {
      const yearEnd = addDays(boundary, -1);
      let profitDebitPositive = ZERO;
      for (const a of accounts) {
        if (!isPL(a.id)) continue;
        const bal = balance.get(a.id) ?? ZERO;
        if (bal.isZero()) continue;
        profitDebitPositive = profitDebitPositive.plus(bal);
        push(a.id, bal.negated(), {
          date: boundary, entryId: null, entryNo: null, documentId: null, documentType: null, docNo: null,
          description: `Year-end close: balance for the year ended ${yearEnd} transferred to Retained Earnings`,
          isReversal: false, yearEndClose: true,
        });
      }
      if (!profitDebitPositive.isZero()) {
        push(retained.id, profitDebitPositive, {
          date: boundary, entryId: null, entryNo: null, documentId: null, documentType: null, docNo: null,
          description: `Year-end close: profit or loss for the year ended ${yearEnd}`,
          isReversal: false, yearEndClose: true,
        });
      }
    };

    let nextBoundary = 0;
    for (const r of raw) {
      const date = r.entry_date;
      while (nextBoundary < boundaries.length && boundaries[nextBoundary] <= date) closeYear(boundaries[nextBoundary++]);
      push(r.account_id, new Decimal(r.d).minus(r.c), {
        date,
        entryId: r.entry_id,
        entryNo: r.entry_no,
        documentId: r.source_id,
        documentType: r.source_type,
        docNo: r.doc_no,
        description: r.description ?? r.memo ?? "",
        isReversal: r.is_reversal,
        yearEndClose: false,
      });
    }
    while (nextBoundary < boundaries.length) closeYear(boundaries[nextBoundary++]);

    const result: GeneralLedgerAccount[] = [];
    for (const a of accounts) {
      if (params.accountId && a.id !== params.accountId) continue;
      const b = out.get(a.id);
      const open = opening.get(a.id) ?? ZERO;
      if (!b && open.isZero() && !params.accountId) continue;
      result.push({
        accountId: a.id,
        code: a.code,
        name: a.name,
        accountType: a.typeName,
        opening: open.toFixed(2),
        lines: b?.lines ?? [],
        totalDebit: (b?.debit ?? ZERO).toFixed(2),
        totalCredit: (b?.credit ?? ZERO).toFixed(2),
        closing: (balance.get(a.id) ?? ZERO).toFixed(2),
      });
    }
    return { from: params.from, to: params.to, basis, accounts: result };
  });
}
