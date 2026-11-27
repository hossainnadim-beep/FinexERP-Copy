import { withCompany } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { assertLedgerIntegrity } from "@/ledger/integrity";
import type { ISODate } from "@/ledger/dates";
import { Decimal, ZERO } from "@/ledger/money";
import { accountMovements, loadReportAccounts, type Basis, type ReportAccount } from "../engine/ledger-lines";
import { validateRange } from "../engine/periods";
import { PL_LAYOUT, type LayoutGroup } from "./layout";
import { fiscalMonthRange } from "@/modules/budgets/service";

export interface BudgetVsActualsRow {
  accountId: string;
  code: string;
  name: string;
  depth: number;
  actual: string;
  budget: string;
  variance: string;
  percentOfBudget: string;
}

export interface BudgetVsActualsGroup {
  key: string;
  label: string;
  rows: BudgetVsActualsRow[];
  totalActual: string;
  totalBudget: string;
  totalVariance: string;
  totalPercentOfBudget: string;
}

export interface BudgetVsActualsSummaryMetrics {
  actual: string;
  budget: string;
  variance: string;
  percentOfBudget: string;
}

export interface BudgetVsActualsReport {
  budgetId: string;
  budgetName: string;
  fiscalYear: number;
  from: ISODate;
  to: ISODate;
  basis: Basis;
  className: string | null;
  locationName: string | null;
  income: BudgetVsActualsGroup;
  costOfSales: BudgetVsActualsGroup;
  grossProfit: BudgetVsActualsSummaryMetrics;
  expenses: BudgetVsActualsGroup;
  netOperatingIncome: BudgetVsActualsSummaryMetrics;
  otherIncome: BudgetVsActualsGroup;
  otherExpenses: BudgetVsActualsGroup;
  netOtherIncome: BudgetVsActualsSummaryMetrics;
  netIncome: BudgetVsActualsSummaryMetrics;
}

function calcPercent(actual: Decimal, budget: Decimal): string {
  if (budget.isZero()) {
    return actual.isZero() ? "0.0%" : "—";
  }
  const pct = actual.dividedBy(budget).times(100);
  return `${pct.toFixed(1)}%`;
}

function buildBudgetGroup(
  group: LayoutGroup,
  accounts: ReportAccount[],
  actualMap: Map<string, Decimal>,
  budgetMap: Map<string, Decimal>,
  positive: "DEBIT" | "CREDIT",
): { group: BudgetVsActualsGroup; totalActual: Decimal; totalBudget: Decimal } {
  const members = accounts.filter((a) => group.types.includes(a.typeCode));
  const byId = new Map(members.map((a) => [a.id, a]));

  const byParent = new Map<string | null, ReportAccount[]>();
  for (const a of members) {
    const p = a.parentId && byId.has(a.parentId) ? a.parentId : null;
    byParent.set(p, [...(byParent.get(p) ?? []), a]);
  }

  const rows: BudgetVsActualsRow[] = [];
  let groupActual = ZERO;
  let groupBudget = ZERO;

  function walk(parentId: string | null, depth: number) {
    const children = (byParent.get(parentId) ?? []).sort((x, y) => x.code.localeCompare(y.code));
    for (const a of children) {
      const rawActual = actualMap.get(a.id) ?? ZERO;
      const actualAmt = positive === "CREDIT" ? rawActual.negated() : rawActual;
      const budgetAmt = budgetMap.get(a.id) ?? ZERO;

      const variance = actualAmt.minus(budgetAmt);
      const pct = calcPercent(actualAmt, budgetAmt);

      if (!actualAmt.isZero() || !budgetAmt.isZero()) {
        rows.push({
          accountId: a.id,
          code: a.code,
          name: a.name,
          depth,
          actual: actualAmt.toFixed(2),
          budget: budgetAmt.toFixed(2),
          variance: variance.toFixed(2),
          percentOfBudget: pct,
        });
        groupActual = groupActual.plus(actualAmt);
        groupBudget = groupBudget.plus(budgetAmt);
      }

      walk(a.id, depth + 1);
    }
  }

  walk(null, 0);

  const totalVariance = groupActual.minus(groupBudget);
  const totalPercent = calcPercent(groupActual, groupBudget);

  return {
    group: {
      key: group.key,
      label: group.label,
      rows,
      totalActual: groupActual.toFixed(2),
      totalBudget: groupBudget.toFixed(2),
      totalVariance: totalVariance.toFixed(2),
      totalPercentOfBudget: totalPercent,
    },
    totalActual: groupActual,
    totalBudget: groupBudget,
  };
}

export async function getBudgetVsActuals(
  actor: Actor,
  params: { budgetId: string; from?: ISODate; to?: ISODate; basis?: Basis },
): Promise<BudgetVsActualsReport> {
  assertCan(actor, "reports.view");

  return withCompany(actor.companyId, async (tx) => {
    const budget = await tx.budget.findFirst({
      where: { id: params.budgetId, companyId: actor.companyId },
      include: {
        class: { select: { name: true } },
        location: { select: { name: true } },
        lines: true,
      },
    });
    if (!budget) throw notFound("Budget not found.");

    const company = await tx.company.findUniqueOrThrow({
      where: { id: actor.companyId },
      select: { fiscalYearStartMonth: true, accountingMethod: true },
    });

    const startMonth = company.fiscalYearStartMonth;
    const defaultFrom = fiscalMonthRange(budget.fiscalYear, startMonth, 1).from;
    const defaultTo = fiscalMonthRange(budget.fiscalYear, startMonth, 12).to;

    const from = params.from ?? defaultFrom;
    const to = params.to ?? defaultTo;
    validateRange({ from, to });

    await assertLedgerIntegrity(tx, actor.companyId, to);

    const basis = params.basis ?? (company.accountingMethod === "CASH" ? "CASH" : "ACCRUAL");
    const accounts = await loadReportAccounts(tx, actor.companyId, basis);

    // 1. Identify which fiscal months (1..12) overlap with [from, to]
    const activeMonths = new Set<number>();
    for (let m = 1; m <= 12; m++) {
      const mRange = fiscalMonthRange(budget.fiscalYear, startMonth, m);
      if (mRange.from <= to && mRange.to >= from) {
        activeMonths.add(m);
      }
    }

    // 2. Sum budget lines for active months
    const budgetMap = new Map<string, Decimal>();
    for (const l of budget.lines) {
      if (activeMonths.has(l.month)) {
        const current = budgetMap.get(l.accountId) ?? ZERO;
        budgetMap.set(l.accountId, current.plus(l.amount));
      }
    }

    // 3. Query actual movements
    const actualMap = await accountMovements(tx, actor.companyId, { from, to }, basis);

    // 4. Build groups
    const income = buildBudgetGroup(PL_LAYOUT.income, accounts, actualMap, budgetMap, "CREDIT");
    const costOfSales = buildBudgetGroup(PL_LAYOUT.costOfSales, accounts, actualMap, budgetMap, "DEBIT");
    const expenses = buildBudgetGroup(PL_LAYOUT.expenses, accounts, actualMap, budgetMap, "DEBIT");
    const otherIncome = buildBudgetGroup(PL_LAYOUT.otherIncome, accounts, actualMap, budgetMap, "CREDIT");
    const otherExpenses = buildBudgetGroup(PL_LAYOUT.otherExpenses, accounts, actualMap, budgetMap, "DEBIT");

    // Summary calculations
    const grossProfitActual = income.totalActual.minus(costOfSales.totalActual);
    const grossProfitBudget = income.totalBudget.minus(costOfSales.totalBudget);

    const netOperatingActual = grossProfitActual.minus(expenses.totalActual);
    const netOperatingBudget = grossProfitBudget.minus(expenses.totalBudget);

    const netOtherActual = otherIncome.totalActual.minus(otherExpenses.totalActual);
    const netOtherBudget = otherIncome.totalBudget.minus(otherExpenses.totalBudget);

    const netIncomeActual = netOperatingActual.plus(netOtherActual);
    const netIncomeBudget = netOperatingBudget.plus(netOtherBudget);

    const summary = (actual: Decimal, bud: Decimal): BudgetVsActualsSummaryMetrics => ({
      actual: actual.toFixed(2),
      budget: bud.toFixed(2),
      variance: actual.minus(bud).toFixed(2),
      percentOfBudget: calcPercent(actual, bud),
    });

    return {
      budgetId: budget.id,
      budgetName: budget.name,
      fiscalYear: budget.fiscalYear,
      from,
      to,
      basis,
      className: budget.class?.name ?? null,
      locationName: budget.location?.name ?? null,
      income: income.group,
      costOfSales: costOfSales.group,
      grossProfit: summary(grossProfitActual, grossProfitBudget),
      expenses: expenses.group,
      netOperatingIncome: summary(netOperatingActual, netOperatingBudget),
      otherIncome: otherIncome.group,
      otherExpenses: otherExpenses.group,
      netOtherIncome: summary(netOtherActual, netOtherBudget),
      netIncome: summary(netIncomeActual, netIncomeBudget),
    };
  });
}
