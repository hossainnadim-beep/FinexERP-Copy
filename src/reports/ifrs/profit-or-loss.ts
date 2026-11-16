import { withCompany, type Tx } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { assertLedgerIntegrity } from "@/ledger/integrity";
import type { ISODate } from "@/ledger/dates";
import { type Decimal, ZERO } from "@/ledger/money";
import { InterlinkChecks } from "../engine/interlink";
import { accountMovements, isProfitOrLoss, loadReportAccounts, type ReportAccount } from "../engine/ledger-lines";
import { comparativeRange, validateRange, type Compare, type DateRange } from "../engine/periods";
import { heading, line, loadPresentation, subtotal, type PlGroup, type Presentation, type StatementRow } from "../engine/presentation";

/**
 * Statement of Profit or Loss and Other Comprehensive Income — IAS 1
 * (CLAUDE.md G2, G3). Accrual basis only.
 *
 * Amounts are shown as contributions to profit: income positive, expenses
 * negative, so every subtotal is a plain sum.
 *
 *   By function:  Revenue + Cost of sales = Gross profit
 *                 + Other income + Distribution + Administrative + Other expenses = Operating profit
 *   By nature:    Revenue + Other income + each expense nature = Operating profit
 *   Then:         + Finance income + Finance costs + Share of associates = Profit before tax
 *                 + Income tax = Profit from continuing operations
 *                 + Discontinued operations = Profit for the period
 *   OCI:          items that will not / may be reclassified = Other comprehensive income
 *                 Profit + OCI = Total comprehensive income
 *
 * The layout comes from the presentation group of each account's statement
 * line item (configuration, J3). "Operating profit" is a commonly used
 * subtotal, not an IAS 1 requirement.
 */
export interface IfrsProfitOrLoss {
  basis: "ACCRUAL";
  columns: DateRange[];
  analysis: "FUNCTION" | "NATURE";
  ociPresentation: "SINGLE_STATEMENT" | "TWO_STATEMENTS";
  /** Statement of Profit or Loss, ending with "Profit for the period". */
  rows: StatementRow[];
  /** Other comprehensive income, ending with "Total comprehensive income". */
  ociRows: StatementRow[];
  /** Note: operating expenses analysed by nature (always given; required when the statement is by function — G2). */
  expensesByNature: StatementRow[];
  profit: string[];
  otherComprehensiveIncome: string[];
  totalComprehensiveIncome: string[];
}

const OPERATING_EXPENSE_GROUPS: PlGroup[] = ["COST_OF_SALES", "DISTRIBUTION_COSTS", "ADMINISTRATIVE_EXPENSES", "OTHER_EXPENSES"];
const add = (a: Decimal[], b: Decimal[]) => a.map((v, i) => v.plus(b[i]));

export async function ifrsProfitOrLossTx(
  tx: Tx,
  companyId: string,
  accounts: ReportAccount[],
  presentation: Presentation,
  columns: DateRange[],
  settings: { analysis: "FUNCTION" | "NATURE"; ociPresentation: "SINGLE_STATEMENT" | "TWO_STATEMENTS" },
): Promise<{ report: IfrsProfitOrLoss; profit: Decimal[]; oci: Decimal[] }> {
  const movements: Map<string, Decimal>[] = [];
  for (const c of columns) movements.push(await accountMovements(tx, companyId, c, "ACCRUAL"));
  const zero = columns.map(() => ZERO);
  const itemOf = (a: ReportAccount) => presentation.lineItems.get(a.lineItemCode);
  const groupLabel = (g: PlGroup) => presentation.ordered.find((i) => i.plGroup === g)?.label ?? g;
  const group = (g: PlGroup) => line(g, groupLabel(g), accounts, movements, -1, (a) => isProfitOrLoss(a) && itemOf(a)?.plGroup === g);

  const g = Object.fromEntries(
    (["REVENUE", "COST_OF_SALES", "OTHER_INCOME", "DISTRIBUTION_COSTS", "ADMINISTRATIVE_EXPENSES", "OTHER_EXPENSES", "FINANCE_INCOME", "FINANCE_COSTS",
      "SHARE_OF_ASSOCIATES", "INCOME_TAX_EXPENSE", "DISCONTINUED_OPERATIONS"] as PlGroup[]).map((k) => [k, group(k)]),
  ) as Record<PlGroup, ReturnType<typeof group>>;
  const shown = (x: { row: StatementRow }) => x.row.accounts.length > 0;

  // Operating expenses by nature (statement lines when analysed by nature; a note otherwise).
  const isOperatingExpense = (a: ReportAccount) => isProfitOrLoss(a) && OPERATING_EXPENSE_GROUPS.includes(itemOf(a)?.plGroup as PlGroup);
  const known = new Set(presentation.natures.map((n) => n.code));
  const fallback = presentation.natures[presentation.natures.length - 1]?.code ?? "OTHER";
  const natureOf = (a: ReportAccount) => (a.expenseNatureCode && known.has(a.expenseNatureCode) ? a.expenseNatureCode : fallback);
  const natureLines = (sign: 1 | -1) =>
    presentation.natures
      .map((n) => line(`nature:${n.code}`, n.label, accounts, movements, sign, (a) => isOperatingExpense(a) && natureOf(a) === n.code))
      .filter(shown);

  const operatingExpenses = OPERATING_EXPENSE_GROUPS.reduce((t, k) => add(t, g[k].totals), zero);
  const grossProfit = add(g.REVENUE.totals, g.COST_OF_SALES.totals);
  const operatingProfit = add(add(g.REVENUE.totals, g.OTHER_INCOME.totals), operatingExpenses);
  const profitBeforeTax = add(add(add(operatingProfit, g.FINANCE_INCOME.totals), g.FINANCE_COSTS.totals), g.SHARE_OF_ASSOCIATES.totals);
  const profitContinuing = add(profitBeforeTax, g.INCOME_TAX_EXPENSE.totals);
  const profit = add(profitContinuing, g.DISCONTINUED_OPERATIONS.totals);

  const rows: StatementRow[] = [g.REVENUE.row]; // Revenue is always shown (IAS 1 minimum line item)
  if (settings.analysis === "FUNCTION") {
    if (shown(g.COST_OF_SALES)) rows.push(g.COST_OF_SALES.row);
    rows.push(subtotal("grossProfit", "Gross profit", grossProfit));
    for (const k of ["OTHER_INCOME", "DISTRIBUTION_COSTS", "ADMINISTRATIVE_EXPENSES", "OTHER_EXPENSES"] as PlGroup[]) if (shown(g[k])) rows.push(g[k].row);
  } else {
    if (shown(g.OTHER_INCOME)) rows.push(g.OTHER_INCOME.row);
    rows.push(...natureLines(-1).map((n) => n.row));
  }
  rows.push(subtotal("operatingProfit", "Operating profit", operatingProfit));
  for (const k of ["FINANCE_INCOME", "FINANCE_COSTS", "SHARE_OF_ASSOCIATES"] as PlGroup[]) if (shown(g[k])) rows.push(g[k].row);
  rows.push(subtotal("profitBeforeTax", "Profit before tax", profitBeforeTax));
  if (shown(g.INCOME_TAX_EXPENSE)) rows.push(g.INCOME_TAX_EXPENSE.row);
  if (shown(g.DISCONTINUED_OPERATIONS)) {
    rows.push(subtotal("profitContinuing", "Profit from continuing operations", profitContinuing), g.DISCONTINUED_OPERATIONS.row);
  }
  rows.push(subtotal("profit", "Profit for the period", profit, "total"));

  // Other comprehensive income: items that will not be reclassified first (G3).
  const ociItems = presentation.ordered.filter((i) => i.statement === "OCI").sort((a, b) => Number(a.ociReclassifiable) - Number(b.ociReclassifiable));
  let oci = zero;
  const ociRows: StatementRow[] = [heading("oci", "Other comprehensive income")];
  for (const item of ociItems) {
    const l = line(`oci:${item.code}`, item.label, accounts, movements, -1, (a) => isProfitOrLoss(a) && a.lineItemCode === item.code);
    oci = add(oci, l.totals);
    if (shown(l)) ociRows.push(l.row);
  }
  const tci = add(profit, oci);
  ociRows.push(subtotal("otherComprehensiveIncome", "Other comprehensive income for the period", oci));
  ociRows.push(subtotal("totalComprehensiveIncome", "Total comprehensive income for the period", tci, "total"));

  // Interlink (G): every income and expense account must sit in a profit or loss or OCI line.
  const checks = new InterlinkChecks("The Statement of Profit or Loss");
  columns.forEach((c, i) => {
    let ledger = ZERO;
    for (const a of accounts) if (isProfitOrLoss(a)) ledger = ledger.minus(movements[i].get(a.id) ?? ZERO);
    checks.equal("Total comprehensive income = income less expenses in the ledger (an income or expense account is mapped to a line item outside profit or loss and OCI)", `${c.from} to ${c.to}`, tci[i], ledger);
  });
  checks.assert();

  const byNature = natureLines(1);
  const expensesByNature = [
    ...byNature.map((n) => n.row),
    subtotal("totalOperatingExpenses", "Total operating expenses", byNature.reduce((t, n) => add(t, n.totals), zero), "total"),
  ];
  return {
    profit,
    oci,
    report: {
      basis: "ACCRUAL", columns, analysis: settings.analysis, ociPresentation: settings.ociPresentation, rows, ociRows, expensesByNature,
      profit: profit.map((v) => v.toFixed(2)),
      otherComprehensiveIncome: oci.map((v) => v.toFixed(2)),
      totalComprehensiveIncome: tci.map((v) => v.toFixed(2)),
    },
  };
}

export async function getIfrsProfitOrLoss(actor: Actor, params: { from: ISODate; to: ISODate; compare?: Compare }): Promise<IfrsProfitOrLoss> {
  assertCan(actor, "reports.view");
  const range = { from: params.from, to: params.to };
  validateRange(range);
  const comparative = comparativeRange(range, params.compare ?? "PRIOR_YEAR");
  return withCompany(actor.companyId, async (tx) => {
    await assertLedgerIntegrity(tx, actor.companyId, params.to);
    const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { expenseAnalysis: true, ociPresentation: true } });
    const accounts = await loadReportAccounts(tx, actor.companyId);
    const presentation = await loadPresentation(tx);
    const result = await ifrsProfitOrLossTx(tx, actor.companyId, accounts, presentation, comparative ? [range, comparative] : [range], {
      analysis: company.expenseAnalysis, ociPresentation: company.ociPresentation,
    });
    return result.report;
  });
}
