import { withCompany, type Tx } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { assertLedgerIntegrity } from "@/ledger/integrity";
import type { ISODate } from "@/ledger/dates";
import { type Decimal, ZERO } from "@/ledger/money";
import { InterlinkChecks } from "../engine/interlink";
import { accountMovements, isProfitOrLoss, loadReportAccounts, type Basis, type ReportAccount } from "../engine/ledger-lines";
import { comparativeRange, validateRange, type Compare, type DateRange } from "../engine/periods";
import { addAll, buildGroup, fixed, PL_LAYOUT, subAll, type ReportGroup } from "./layout";

/**
 * Profit and Loss — management report in QuickBooks Online layout:
 *
 *   Income − Cost of Goods Sold = Gross Profit
 *   Gross Profit − Expenses     = Net Operating Income
 *   Other Income − Other Expenses = Net Other Income
 *   Net Operating Income + Net Other Income = Net Income
 *
 * One column per period; the first column is the period asked for, the
 * second (optional) is the comparative.
 */
export interface ProfitAndLoss {
  basis: Basis;
  columns: DateRange[];
  income: ReportGroup;
  costOfSales: ReportGroup;
  grossProfit: string[];
  expenses: ReportGroup;
  netOperatingIncome: string[];
  otherIncome: ReportGroup;
  otherExpenses: ReportGroup;
  netOtherIncome: string[];
  netIncome: string[];
}

/** Calculation only (no permission or integrity check): shared with the Balance Sheet interlink. */
export async function profitAndLossTx(
  tx: Tx,
  companyId: string,
  accounts: ReportAccount[],
  columns: DateRange[],
  basis: Basis,
): Promise<{ report: ProfitAndLoss; netIncome: Decimal[] }> {
  const movements: Map<string, Decimal>[] = [];
  for (const c of columns) movements.push(await accountMovements(tx, companyId, c, basis));

  const income = buildGroup(PL_LAYOUT.income, accounts, movements, "CREDIT");
  const costOfSales = buildGroup(PL_LAYOUT.costOfSales, accounts, movements, "DEBIT");
  const expenses = buildGroup(PL_LAYOUT.expenses, accounts, movements, "DEBIT");
  const otherIncome = buildGroup(PL_LAYOUT.otherIncome, accounts, movements, "CREDIT");
  const otherExpenses = buildGroup(PL_LAYOUT.otherExpenses, accounts, movements, "DEBIT");

  const grossProfit = subAll(income.totals, costOfSales.totals);
  const netOperatingIncome = subAll(grossProfit, expenses.totals);
  const netOtherIncome = subAll(otherIncome.totals, otherExpenses.totals);
  const netIncome = addAll(netOperatingIncome, netOtherIncome);

  // Interlink: the layout must account for every income and expense account.
  // Net income = − (net debit movement of all profit or loss accounts).
  const checks = new InterlinkChecks("The Profit and Loss");
  columns.forEach((c, i) => {
    let ledger = ZERO;
    for (const a of accounts) if (isProfitOrLoss(a)) ledger = ledger.minus(movements[i].get(a.id) ?? ZERO);
    checks.equal("Net income = income less expenses in the ledger", `${c.from} to ${c.to}`, netIncome[i], ledger);
  });
  checks.assert();

  return {
    netIncome,
    report: {
      basis,
      columns,
      income: income.group,
      costOfSales: costOfSales.group,
      grossProfit: fixed(grossProfit),
      expenses: expenses.group,
      netOperatingIncome: fixed(netOperatingIncome),
      otherIncome: otherIncome.group,
      otherExpenses: otherExpenses.group,
      netOtherIncome: fixed(netOtherIncome),
      netIncome: fixed(netIncome),
    },
  };
}

export async function getProfitAndLoss(
  actor: Actor,
  params: { from: ISODate; to: ISODate; compare?: Compare; basis?: Basis },
): Promise<ProfitAndLoss> {
  assertCan(actor, "reports.view");
  const range = { from: params.from, to: params.to };
  validateRange(range);
  const comparative = comparativeRange(range, params.compare ?? "NONE");
  const columns = comparative ? [range, comparative] : [range];
  return withCompany(actor.companyId, async (tx) => {
    await assertLedgerIntegrity(tx, actor.companyId, params.to);
    const basis = params.basis ?? "ACCRUAL";
    const accounts = await loadReportAccounts(tx, actor.companyId, basis);
    return (await profitAndLossTx(tx, actor.companyId, accounts, columns, basis)).report;
  });
}
