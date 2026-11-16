import { NativeSelect } from "@/components/form";
import { IntegrityPanel } from "@/components/integrity-panel";
import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { BasisSelect, CashBasisNote, GroupBlock, InterlinkPanel, StatementTable, TotalRow } from "@/components/reports/statement";
import { SaveReport } from "@/components/reports/save-report";
import { ExportButton } from "@/components/reports/export-button";
import { can } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fiscalYearStart } from "@/ledger/dates";
import { IntegrityError } from "@/ledger/integrity";
import { AppError } from "@/lib/errors";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { InterlinkError } from "@/reports/engine/interlink";
import { BASIS_LABEL, parseBasis } from "@/reports/engine/ledger-lines";
import { COMPARE_OPTIONS, parseCompare } from "@/reports/engine/periods";
import type { ReportRow } from "@/reports/management/layout";
import { getProfitAndLoss, type ProfitAndLoss } from "@/reports/management/profit-and-loss";

export const metadata = { title: "Profit and Loss" };

export default async function ProfitAndLossPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ from?: string; to?: string; compare?: string; basis?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  const to = sp.to || todayISO();
  const from = sp.from || fiscalYearStart(to, company.fiscalYearStartMonth);
  const compare = parseCompare(sp.compare);
  const basis = parseBasis(sp.basis, company.accountingMethod);

  let pl: ProfitAndLoss | null = null;
  let failure: IntegrityError | null = null;
  let untied: InterlinkError | null = null;
  let error: string | null = null;
  try {
    pl = await getProfitAndLoss(actor, { from, to, compare, basis });
  } catch (e) {
    if (e instanceof IntegrityError) failure = e;
    else if (e instanceof InterlinkError) untied = e;
    else if (e instanceof AppError) error = e.message;
    else throw e;
  }
  const money = (v: string) => formatAmount(v, company.numberFormat);
  const date = (iso: string) => formatISODate(iso, company.dateFormat);
  // Drill-down (J4): an account opens its General Ledger for the report period.
  const href = (r: ReportRow) => (r.accountId ? `/c/${companyId}/reports/general-ledger?from=${from}&to=${to}&account=${r.accountId}&basis=${basis}` : null);
  const span = pl?.columns.length ?? 1;
  const empty = pl ? [pl.income, pl.costOfSales, pl.expenses, pl.otherIncome, pl.otherExpenses].every((g) => g.rows.length === 0) : false;

  return (
    <>
      <PageHeader title="Profit and Loss">
        <form className="flex flex-wrap items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">
            From
            <Input type="date" name="from" defaultValue={from} className="h-8 w-40" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            To
            <Input type="date" name="to" defaultValue={to} className="h-8 w-40" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Compare with
            <NativeSelect name="compare" defaultValue={compare} className="w-40">
              {COMPARE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </NativeSelect>
          </label>
          <BasisSelect basis={basis} />
          <Button type="submit" variant="outline" size="sm">Run report</Button>
          <ExportButton companyId={companyId} report="profit-and-loss" queryString={new URLSearchParams({ from, to, compare, basis }).toString()} />
        </form>
      </PageHeader>

      {error ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p> : null}
      {failure ? (
        <IntegrityPanel result={failure.result} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} blockedReport="The Profit and Loss" />
      ) : null}
      {untied ? <InterlinkPanel error={untied} money={money} /> : null}
      {pl ? (
        <div className="max-w-4xl rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title="Profit and Loss" period={`${date(from)} to ${date(to)}`} basis={BASIS_LABEL[pl.basis]} />
          {empty ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No income or expenses in this period.</p>
          ) : (
            <StatementTable testId="profit-and-loss" columns={pl.columns.map((c) => `${date(c.from)} – ${date(c.to)} (${company.homeCurrency})`)}>
              <GroupBlock group={pl.income} money={money} href={href} span={span} />
              <GroupBlock group={pl.costOfSales} money={money} href={href} span={span} />
              <TotalRow label="Gross Profit" amounts={pl.grossProfit} money={money} testId="gross-profit" strong />
              <GroupBlock group={pl.expenses} money={money} href={href} span={span} />
              <TotalRow label="Net Operating Income" amounts={pl.netOperatingIncome} money={money} testId="net-operating-income" strong />
              <GroupBlock group={pl.otherIncome} money={money} href={href} span={span} />
              <GroupBlock group={pl.otherExpenses} money={money} href={href} span={span} />
              <TotalRow label="Net Other Income" amounts={pl.netOtherIncome} money={money} testId="net-other-income" />
              <TotalRow label="Net Income" amounts={pl.netIncome} money={money} testId="net-income" strong />
            </StatementTable>
          )}
          <p className="mt-4 text-xs text-muted-foreground">Click an account to open its General Ledger for the period.</p>
          <CashBasisNote basis={pl.basis} />
        </div>
      ) : null}
      <SaveReport companyId={companyId} reportKey="profit-and-loss" query={new URLSearchParams({ from, to, compare, basis }).toString()} canShare={can(actor.role, "reports.manage")} />
    </>
  );
}
