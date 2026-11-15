import { Prisma, withCompany } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { fiscalYearStart, parseISODate, type ISODate } from "@/ledger/dates";
import { assertLedgerIntegrity, IntegrityError } from "@/ledger/integrity";
import { Decimal, ZERO } from "@/ledger/money";

/**
 * Trial Balance as at a date (management report, QBO layout).
 *
 * Year-end close is automatic (CLAUDE.md I1): income and expense accounts
 * show only the current fiscal year to date; the profit or loss of all
 * earlier years is included in Retained Earnings. No closing entry exists in
 * the ledger — the roll-forward is calculated here, so the totals still tie.
 *
 * Phase 2 is accrual basis only; the Cash/Accrual toggle arrives in Phase 7.
 */

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  accountType: string;
  accountClass: string;
  debit: string;
  credit: string;
  /** Balance on the opposite side to the account's normal balance (flagged, never hidden — B). */
  abnormal: boolean;
  /** Retained Earnings includes prior years' profit or loss. */
  includesPriorYearEarnings: boolean;
}

export interface TrialBalance {
  asOf: ISODate;
  basis: "ACCRUAL";
  fiscalYearStart: ISODate;
  rows: TrialBalanceRow[];
  totalDebit: string;
  totalCredit: string;
  /** Prior years' profit (credit-positive) rolled into Retained Earnings. */
  priorYearEarnings: string;
}

export async function getTrialBalance(actor: Actor, asOf: ISODate): Promise<TrialBalance> {
  assertCan(actor, "reports.view");
  parseISODate(asOf, "report date"); // validates; dates go to SQL as ISO text
  return withCompany(actor.companyId, async (tx) => {
    const integrity = await assertLedgerIntegrity(tx, actor.companyId, asOf);
    const company = await tx.company.findUniqueOrThrow({
      where: { id: actor.companyId },
      select: { fiscalYearStartMonth: true },
    });
    const fyStart = fiscalYearStart(asOf, company.fiscalYearStartMonth);

    const accounts = await tx.account.findMany({
      where: { companyId: actor.companyId },
      include: { accountType: true },
      orderBy: { code: "asc" },
    });
    const sums = await tx.$queryRaw<{ account_id: string; in_fy: boolean; d: string; c: string }[]>(Prisma.sql`
      SELECT account_id, (entry_date >= ${fyStart}::date) AS in_fy,
             sum(home_debit)::text AS d, sum(home_credit)::text AS c
        FROM journal_lines
       WHERE company_id = ${actor.companyId}::uuid AND entry_date <= ${asOf}::date
       GROUP BY account_id, in_fy`);

    // Net balance per account, debit-positive.
    let priorYearPL = ZERO; // debit-positive net of income/expense accounts before this fiscal year
    const net = new Map<string, Decimal>();
    const classOf = new Map(accounts.map((a) => [a.id, a.accountType.class]));
    for (const s of sums) {
      const amount = new Decimal(s.d).minus(s.c);
      const isPL = classOf.get(s.account_id) === "INCOME" || classOf.get(s.account_id) === "EXPENSE";
      if (isPL && !s.in_fy) {
        priorYearPL = priorYearPL.plus(amount);
        continue;
      }
      net.set(s.account_id, (net.get(s.account_id) ?? ZERO).plus(amount));
    }
    const retained = accounts.find((a) => a.systemRole === "RETAINED_EARNINGS");
    if (!retained) throw new Error("The Retained Earnings system account is missing");
    if (!priorYearPL.isZero()) net.set(retained.id, (net.get(retained.id) ?? ZERO).plus(priorYearPL));

    const rows: TrialBalanceRow[] = [];
    let totalDebit = ZERO;
    let totalCredit = ZERO;
    for (const a of accounts) {
      const balance = net.get(a.id) ?? ZERO;
      if (balance.isZero()) continue;
      const side = balance.isPositive() ? "DEBIT" : "CREDIT";
      const normalSide = (a.accountType.normalBalance === "DEBIT") !== a.isContra ? "DEBIT" : "CREDIT";
      // Exchange gain/loss and rounding are two-way accounts by nature.
      const twoWay = a.systemRole === "FX_GAIN_LOSS" || a.systemRole === "ROUNDING";
      if (side === "DEBIT") totalDebit = totalDebit.plus(balance);
      else totalCredit = totalCredit.plus(balance.abs());
      rows.push({
        accountId: a.id,
        code: a.code,
        name: a.name,
        accountType: a.accountType.name,
        accountClass: a.accountType.class,
        debit: side === "DEBIT" ? balance.toFixed(2) : "",
        credit: side === "CREDIT" ? balance.abs().toFixed(2) : "",
        abnormal: side !== normalSide && !twoWay,
        includesPriorYearEarnings: a.id === retained.id && !priorYearPL.isZero(),
      });
    }

    // Interlink check (G): total debits = total credits. Never display a report that does not tie.
    if (!totalDebit.equals(totalCredit)) {
      throw new IntegrityError({ ...integrity, ok: false, trialBalanceDifference: totalDebit.minus(totalCredit).toFixed(2) });
    }
    return {
      asOf,
      basis: "ACCRUAL",
      fiscalYearStart: fyStart,
      rows,
      totalDebit: totalDebit.toFixed(2),
      totalCredit: totalCredit.toFixed(2),
      priorYearEarnings: priorYearPL.negated().toFixed(2),
    };
  });
}
