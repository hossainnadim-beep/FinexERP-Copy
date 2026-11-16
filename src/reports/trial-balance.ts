import { withCompany } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, type ISODate } from "@/ledger/dates";
import { assertLedgerIntegrity, IntegrityError } from "@/ledger/integrity";
import { type Decimal, ZERO } from "@/ledger/money";
import { balancesAsAt, loadReportAccounts, type Basis } from "./engine/ledger-lines";

/**
 * Trial Balance as at a date (management report, QBO layout).
 *
 * Year-end close is automatic (CLAUDE.md I1): income and expense accounts
 * show only the current fiscal year to date; the profit or loss of all
 * earlier years is included in Retained Earnings. No closing entry exists in
 * the ledger — the roll-forward is calculated here, so the totals still tie.
 *
 * Accrual or cash basis (H6). On the cash basis the two report-only
 * "Unapplied" accounts can appear; they have no account code.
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
  basis: Basis;
  fiscalYearStart: ISODate;
  rows: TrialBalanceRow[];
  totalDebit: string;
  totalCredit: string;
  /** Prior years' profit (credit-positive) rolled into Retained Earnings. */
  priorYearEarnings: string;
}

export async function getTrialBalance(actor: Actor, asOf: ISODate, basis: Basis = "ACCRUAL"): Promise<TrialBalance> {
  assertCan(actor, "reports.view");
  parseISODate(asOf, "report date"); // validates; dates go to SQL as ISO text
  return withCompany(actor.companyId, async (tx) => {
    const integrity = await assertLedgerIntegrity(tx, actor.companyId, asOf);
    const company = await tx.company.findUniqueOrThrow({
      where: { id: actor.companyId },
      select: { fiscalYearStartMonth: true },
    });
    // Balances come from the report engine (Phase 7), with the year-end roll-forward applied.
    const accounts = await loadReportAccounts(tx, actor.companyId, basis);
    const asAt = await balancesAsAt(tx, actor.companyId, accounts, asOf, company.fiscalYearStartMonth, basis);
    const fyStart = asAt.fiscalYearStart;
    const priorYearPL = asAt.priorYearEarnings.negated(); // debit-positive
    const net = new Map<string, Decimal>(asAt.balances); // debit-positive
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
      if (side === "DEBIT") totalDebit = totalDebit.plus(balance);
      else totalCredit = totalCredit.plus(balance.abs());
      rows.push({
        accountId: a.id,
        code: a.code,
        name: a.name,
        accountType: a.typeName,
        accountClass: a.accountClass,
        debit: side === "DEBIT" ? balance.toFixed(2) : "",
        credit: side === "CREDIT" ? balance.abs().toFixed(2) : "",
        abnormal: side !== a.normalSide && !a.twoWay, // exchange gain/loss and rounding are two-way by nature
        includesPriorYearEarnings: a.id === retained.id && !priorYearPL.isZero(),
      });
    }

    // Interlink check (G): total debits = total credits. Never display a report that does not tie.
    if (!totalDebit.equals(totalCredit)) {
      throw new IntegrityError({ ...integrity, ok: false, trialBalanceDifference: totalDebit.minus(totalCredit).toFixed(2) });
    }
    return {
      asOf,
      basis,
      fiscalYearStart: fyStart,
      rows,
      totalDebit: totalDebit.toFixed(2),
      totalCredit: totalCredit.toFixed(2),
      priorYearEarnings: priorYearPL.negated().toFixed(2),
    };
  });
}
