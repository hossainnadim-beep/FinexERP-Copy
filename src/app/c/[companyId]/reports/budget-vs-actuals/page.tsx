import Link from "next/link";
import { NativeSelect } from "@/components/form";
import { IntegrityPanel } from "@/components/integrity-panel";
import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { BasisSelect, CashBasisNote } from "@/components/reports/statement";
import { SaveReport } from "@/components/reports/save-report";
import { ExportButton } from "@/components/reports/export-button";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { IntegrityError } from "@/ledger/integrity";
import { AppError } from "@/lib/errors";
import { formatAmount, formatISODate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listBudgets, fiscalMonthRange } from "@/modules/budgets/service";
import { parseBasis } from "@/reports/engine/ledger-lines";
import {
  getBudgetVsActuals,
  type BudgetVsActualsGroup,
  type BudgetVsActualsReport,
  type BudgetVsActualsRow,
  type BudgetVsActualsSummaryMetrics,
} from "@/reports/management/budget-vs-actuals";

export const metadata = { title: "Budget vs Actuals" };

export default async function BudgetVsActualsPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ budgetId?: string; from?: string; to?: string; basis?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");

  const [company, allBudgets] = await Promise.all([getCompany(actor), listBudgets(actor)]);

  if (allBudgets.length === 0) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Budget vs Actuals" />
        <div className="rounded-lg border border-dashed p-8 text-center">
          <h3 className="text-sm font-semibold">No budgets found</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            You need to create a budget first before running a Budget vs Actuals variance report.
          </p>
          {can(actor.role, "budgets.manage") && (
            <div className="mt-4">
              <Link href={`/c/${companyId}/budgets/new`} className={buttonVariants({ size: "sm" })}>
                Create budget
              </Link>
            </div>
          )}
        </div>
      </div>
    );
  }

  const selectedBudgetId = sp.budgetId && allBudgets.some((b) => b.id === sp.budgetId)
    ? sp.budgetId
    : allBudgets[0].id;

  const currentBudgetMeta = allBudgets.find((b) => b.id === selectedBudgetId)!;
  const startMonth = company.fiscalYearStartMonth;
  const defaultFrom = fiscalMonthRange(currentBudgetMeta.fiscalYear, startMonth, 1).from;
  const defaultTo = fiscalMonthRange(currentBudgetMeta.fiscalYear, startMonth, 12).to;

  const from = sp.from || defaultFrom;
  const to = sp.to || defaultTo;
  const basis = parseBasis(sp.basis, company.accountingMethod);

  let report: BudgetVsActualsReport | null = null;
  let failure: IntegrityError | null = null;
  let error: string | null = null;

  try {
    report = await getBudgetVsActuals(actor, { budgetId: selectedBudgetId, from, to, basis });
  } catch (e) {
    if (e instanceof IntegrityError) failure = e;
    else if (e instanceof AppError) error = e.message;
    else throw e;
  }

  const money = (v: string) => formatAmount(v, company.numberFormat);
  const date = (iso: string) => formatISODate(iso, company.dateFormat);

  const queryObj: Record<string, string> = {
    budgetId: selectedBudgetId,
    from,
    to,
    basis,
  };
  const queryString = new URLSearchParams(queryObj).toString();

  function renderRow(r: BudgetVsActualsRow) {
    const glHref = `/c/${companyId}/reports/general-ledger?from=${from}&to=${to}&account=${r.accountId}&basis=${basis}`;
    const varNum = parseFloat(r.variance);
    return (
      <tr key={r.accountId} className="border-b/50 hover:bg-muted/10 text-xs">
        <td className="py-1.5 pl-2 pr-3" style={{ paddingLeft: `${r.depth * 1.25 + 0.5}rem` }}>
          <Link href={glHref} className="font-medium hover:underline">
            <span className="font-mono text-muted-foreground mr-1">[{r.code}]</span>
            {r.name}
          </Link>
        </td>
        <td className="py-1.5 px-3 text-right tabular-nums">{money(r.actual)}</td>
        <td className="py-1.5 px-3 text-right tabular-nums">{money(r.budget)}</td>
        <td className={`py-1.5 px-3 text-right tabular-nums font-medium ${varNum < 0 ? "text-destructive" : ""}`}>
          {money(r.variance)}
        </td>
        <td className="py-1.5 px-3 text-right tabular-nums text-muted-foreground">{r.percentOfBudget}</td>
      </tr>
    );
  }

  function renderGroup(group: BudgetVsActualsGroup) {
    if (group.rows.length === 0) return null;
    const varNum = parseFloat(group.totalVariance);
    return (
      <>
        <tr className="border-b bg-muted/20 font-semibold text-muted-foreground">
          <td colSpan={5} className="py-1.5 px-2 uppercase tracking-wider text-[0.68rem]">
            {group.label}
          </td>
        </tr>
        {group.rows.map(renderRow)}
        <tr className="border-b bg-muted/10 font-medium text-xs">
          <td className="py-1.5 px-2 font-semibold">Total {group.label}</td>
          <td className="py-1.5 px-3 text-right tabular-nums font-semibold">{money(group.totalActual)}</td>
          <td className="py-1.5 px-3 text-right tabular-nums font-semibold">{money(group.totalBudget)}</td>
          <td className={`py-1.5 px-3 text-right tabular-nums font-semibold ${varNum < 0 ? "text-destructive" : ""}`}>
            {money(group.totalVariance)}
          </td>
          <td className="py-1.5 px-3 text-right tabular-nums font-semibold">{group.totalPercentOfBudget}</td>
        </tr>
      </>
    );
  }

  function renderSummary(label: string, metrics: BudgetVsActualsSummaryMetrics, testId?: string) {
    const varNum = parseFloat(metrics.variance);
    return (
      <tr className="border-b-2 bg-muted/40 font-bold text-xs" data-testid={testId}>
        <td className="py-2 px-2 text-foreground">{label}</td>
        <td className="py-2 px-3 text-right tabular-nums">{money(metrics.actual)}</td>
        <td className="py-2 px-3 text-right tabular-nums">{money(metrics.budget)}</td>
        <td className={`py-2 px-3 text-right tabular-nums ${varNum < 0 ? "text-destructive" : ""}`}>
          {money(metrics.variance)}
        </td>
        <td className="py-2 px-3 text-right tabular-nums">{metrics.percentOfBudget}</td>
      </tr>
    );
  }

  return (
    <>
      <PageHeader title="Budget vs Actuals">
        <form className="flex flex-wrap items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Budget
            <NativeSelect name="budgetId" defaultValue={selectedBudgetId} className="w-48">
              {allBudgets.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} (FY{b.fiscalYear})
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            From
            <Input type="date" name="from" defaultValue={from} className="h-8 w-36" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            To
            <Input type="date" name="to" defaultValue={to} className="h-8 w-36" />
          </label>
          <BasisSelect basis={basis} />
          <Button type="submit" variant="outline" size="sm">
            Run report
          </Button>
          <ExportButton
            companyId={companyId}
            report="budget-vs-actuals"
            queryString={queryString}
          />
        </form>
      </PageHeader>

      {error && (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {failure && (
        <IntegrityPanel
          result={failure.result}
          companyId={companyId}
          numberFormat={company.numberFormat}
          dateFormat={company.dateFormat}
          blockedReport="Budget vs Actuals"
        />
      )}

      {report && (
        <div className="max-w-5xl rounded-lg border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-4">
            <div>
              <ReportHeader
                company={company.name}
                title={`Budget vs Actuals: ${report.budgetName}`}
                period={`${date(from)} to ${date(to)}`}
                basis={report.basis === "CASH" ? "Cash basis" : "Accrual basis"}
              />
              {(report.className || report.locationName) && (
                <div className="mt-2 flex items-center gap-2">
                  {report.className && <Badge variant="secondary">Class: {report.className}</Badge>}
                  {report.locationName && <Badge variant="outline">Location: {report.locationName}</Badge>}
                </div>
              )}
            </div>
            <div className="text-right text-xs text-muted-foreground">
              <p>Currency: {company.homeCurrency}</p>
              <p>Variance = Actual − Budget</p>
            </div>
          </div>

          <div className="overflow-x-auto mt-4">
            <table className="w-full text-xs" data-testid="budget-vs-actuals-table">
              <thead>
                <tr className="border-b text-muted-foreground font-medium">
                  <th className="py-2 px-2 text-left">Account</th>
                  <th className="py-2 px-3 text-right w-28">Actual</th>
                  <th className="py-2 px-3 text-right w-28">Budget</th>
                  <th className="py-2 px-3 text-right w-28">Variance</th>
                  <th className="py-2 px-3 text-right w-24">% of Budget</th>
                </tr>
              </thead>
              <tbody>
                {renderGroup(report.income)}
                {renderGroup(report.costOfSales)}
                {renderSummary("Gross Profit", report.grossProfit, "gross-profit")}
                {renderGroup(report.expenses)}
                {renderSummary("Net Operating Income", report.netOperatingIncome, "net-operating-income")}
                {renderGroup(report.otherIncome)}
                {renderGroup(report.otherExpenses)}
                {renderSummary("Net Other Income", report.netOtherIncome, "net-other-income")}
                {renderSummary("Net Income", report.netIncome, "net-income")}
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-xs text-muted-foreground">
            Click any account to view the detailed General Ledger breakdown for this period.
          </p>
          <CashBasisNote basis={report.basis} />
        </div>
      )}

      <SaveReport
        companyId={companyId}
        reportKey="budget-vs-actuals"
        query={queryString}
        canShare={can(actor.role, "reports.manage")}
      />
    </>
  );
}
