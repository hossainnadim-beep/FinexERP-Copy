import { NativeSelect } from "@/components/form";
import { IntegrityPanel } from "@/components/integrity-panel";
import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { AccountRows, BasisSelect, CashBasisNote, GroupBlock, HeadingRow, InterlinkPanel, StatementTable, TotalRow } from "@/components/reports/statement";
import { SaveReport } from "@/components/reports/save-report";
import { ExportButton } from "@/components/reports/export-button";
import { can } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IntegrityError } from "@/ledger/integrity";
import { AppError } from "@/lib/errors";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { InterlinkError } from "@/reports/engine/interlink";
import { BASIS_LABEL, parseBasis } from "@/reports/engine/ledger-lines";
import { COMPARE_OPTIONS, parseCompare } from "@/reports/engine/periods";
import { getBalanceSheet, type BalanceSheet } from "@/reports/management/balance-sheet";
import type { ReportRow } from "@/reports/management/layout";

export const metadata = { title: "Balance Sheet" };

export default async function BalanceSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ asOf?: string; compare?: string; basis?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const asOf = sp.asOf || todayISO();
  const compare = parseCompare(sp.compare);
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  const basis = parseBasis(sp.basis, company.accountingMethod);

  let bs: BalanceSheet | null = null;
  let failure: IntegrityError | null = null;
  let untied: InterlinkError | null = null;
  let error: string | null = null;
  try {
    bs = await getBalanceSheet(actor, { asOf, compare, basis });
  } catch (e) {
    if (e instanceof IntegrityError) failure = e;
    else if (e instanceof InterlinkError) untied = e;
    else if (e instanceof AppError) error = e.message;
    else throw e;
  }
  const money = (v: string) => formatAmount(v, company.numberFormat);
  const date = (iso: string) => formatISODate(iso, company.dateFormat);
  const fyStart = bs?.fiscalYearStarts[0] ?? asOf;
  // Drill-down (J4): an account opens its General Ledger for the fiscal year to date;
  // Net Income opens the Profit and Loss it comes from.
  const href = (r: ReportRow) =>
    r.accountId
      ? `/c/${companyId}/reports/general-ledger?from=${fyStart}&to=${asOf}&account=${r.accountId}&basis=${basis}`
      : `/c/${companyId}/reports/profit-and-loss?from=${fyStart}&to=${asOf}&basis=${basis}`;
  const span = bs?.columns.length ?? 1;

  return (
    <>
      <PageHeader title="Balance Sheet">
        <form className="flex flex-wrap items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">
            As at
            <Input type="date" name="asOf" defaultValue={asOf} className="h-8 w-40" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Compare with
            <NativeSelect name="compare" defaultValue={compare} className="w-40">
              {COMPARE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.value === "PRIOR_PERIOD" ? "Previous month" : o.label}</option>
              ))}
            </NativeSelect>
          </label>
          <BasisSelect basis={basis} />
          <Button type="submit" variant="outline" size="sm">Run report</Button>
          <ExportButton companyId={companyId} report="balance-sheet" queryString={new URLSearchParams({ asOf, compare, basis }).toString()} />
        </form>
      </PageHeader>

      {error ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p> : null}
      {failure ? (
        <IntegrityPanel result={failure.result} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} blockedReport="The Balance Sheet" />
      ) : null}
      {untied ? <InterlinkPanel error={untied} money={money} /> : null}
      {bs ? (
        <div className="max-w-4xl rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title="Balance Sheet" period={`As at ${date(bs.columns[0])}`} basis={BASIS_LABEL[bs.basis]} />
          <StatementTable testId="balance-sheet" columns={bs.columns.map((c) => `${date(c)} (${company.homeCurrency})`)}>
            <HeadingRow label="Assets" span={span} />
            <HeadingRow label="Current Assets" span={span} level={1} />
            {bs.currentAssets.map((g) => (
              <GroupBlock key={g.key} group={g} money={money} href={href} span={span} level={2} />
            ))}
            <TotalRow label="Total Current Assets" amounts={bs.totalCurrentAssets} money={money} testId="total-current-assets" level={1} />
            <GroupBlock group={bs.fixedAssets} money={money} href={href} span={span} level={1} />
            <GroupBlock group={bs.otherAssets} money={money} href={href} span={span} level={1} />
            <TotalRow label="Total Assets" amounts={bs.totalAssets} money={money} testId="total-assets" strong />

            <HeadingRow label="Liabilities and Equity" span={span} />
            <HeadingRow label="Liabilities" span={span} level={1} />
            <HeadingRow label="Current Liabilities" span={span} level={2} />
            {bs.currentLiabilities.map((g) => (
              <GroupBlock key={g.key} group={g} money={money} href={href} span={span} level={3} />
            ))}
            <TotalRow label="Total Current Liabilities" amounts={bs.totalCurrentLiabilities} money={money} testId="total-current-liabilities" level={2} />
            <GroupBlock group={bs.longTermLiabilities} money={money} href={href} span={span} level={2} />
            <TotalRow label="Total Liabilities" amounts={bs.totalLiabilities} money={money} testId="total-liabilities" level={1} />
            <HeadingRow label="Equity" span={span} level={1} />
            <AccountRows rows={bs.equity.rows} money={money} href={href} level={2} />
            <TotalRow label="Total Equity" amounts={bs.totalEquity} money={money} testId="total-equity" level={1} />
            <TotalRow label="Total Liabilities and Equity" amounts={bs.totalLiabilitiesAndEquity} money={money} testId="total-liabilities-and-equity" strong />
          </StatementTable>
          <p className="mt-4 text-xs text-muted-foreground">
            Retained Earnings includes the profit of earlier fiscal years, which close automatically. Net Income is the fiscal year from {date(fyStart)} to {date(asOf)}; click it to open the Profit and Loss. Click an account to open its General Ledger.
          </p>
          <CashBasisNote basis={bs.basis} />
        </div>
      ) : null}
      <SaveReport companyId={companyId} reportKey="balance-sheet" query={new URLSearchParams({ asOf, compare, basis }).toString()} canShare={can(actor.role, "reports.manage")} />
    </>
  );
}
