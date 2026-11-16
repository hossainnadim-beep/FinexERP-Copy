import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { bracketed, CompareSelect, IFRS_BASIS, IfrsRows, IfrsTable, ReportProblems, runReport } from "@/components/reports/ifrs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fiscalYearStart } from "@/ledger/dates";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { type Compare } from "@/reports/engine/periods";
import type { StatementRow } from "@/reports/engine/presentation";
import { getIfrsProfitOrLoss } from "@/reports/ifrs/profit-or-loss";

export const metadata = { title: "Statement of Profit or Loss" };

export default async function IfrsProfitOrLossPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ from?: string; to?: string; compare?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  const to = sp.to || todayISO();
  const from = sp.from || fiscalYearStart(to, company.fiscalYearStartMonth);
  // IFRS requires comparative information (I3), so the previous year is shown unless switched off.
  const compare: Compare = sp.compare === "NONE" || sp.compare === "PRIOR_PERIOD" ? sp.compare : "PRIOR_YEAR";

  const outcome = await runReport(() => getIfrsProfitOrLoss(actor, { from, to, compare }));
  const pl = outcome.data;
  const plain = (v: string) => formatAmount(v, company.numberFormat);
  const money = bracketed(plain);
  const date = (iso: string) => formatISODate(iso, company.dateFormat);
  const noteHref = (r: StatementRow) => `/c/${companyId}/reports/ifrs/notes?from=${from}&to=${to}&compare=${compare}#${encodeURIComponent(r.key)}`;
  const columns = pl?.columns.map((c) => `${date(c.from)} – ${date(c.to)} (${company.homeCurrency})`) ?? [];
  const single = pl?.ociPresentation === "SINGLE_STATEMENT";

  return (
    <>
      <PageHeader title="Statement of Profit or Loss">
        <form className="flex flex-wrap items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">
            From
            <Input type="date" name="from" defaultValue={from} className="h-8 w-40" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            To
            <Input type="date" name="to" defaultValue={to} className="h-8 w-40" />
          </label>
          <CompareSelect compare={compare} />
          <Button type="submit" variant="outline" size="sm">Run report</Button>
        </form>
      </PageHeader>

      <ReportProblems outcome={outcome} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} report="The Statement of Profit or Loss" money={plain} />
      {pl ? (
        <div className="grid max-w-4xl gap-6">
          <div className="rounded-lg border bg-card p-5">
            <ReportHeader
              company={company.name}
              title={single ? "Statement of Profit or Loss and Other Comprehensive Income" : "Statement of Profit or Loss"}
              period={`For the period ${date(from)} to ${date(to)}`}
              basis={IFRS_BASIS}
            />
            <IfrsTable testId="ifrs-profit-or-loss" columns={columns}>
              <IfrsRows rows={pl.rows} money={money} noteHref={noteHref} />
              {single ? <IfrsRows rows={pl.ociRows} money={money} noteHref={noteHref} /> : null}
            </IfrsTable>
            <p className="mt-4 text-xs text-muted-foreground">
              Expenses are analysed by {pl.analysis === "FUNCTION" ? "function; the analysis by nature is in the notes" : "nature"}. Income is positive and expenses are in brackets. Click a line to see the accounts behind it.
            </p>
          </div>
          {single ? null : (
            <div className="rounded-lg border bg-card p-5">
              <ReportHeader company={company.name} title="Statement of Comprehensive Income" period={`For the period ${date(from)} to ${date(to)}`} basis={IFRS_BASIS} />
              <IfrsTable testId="ifrs-comprehensive-income" columns={columns}>
                <IfrsRows rows={[{ kind: "subtotal", key: "profitBroughtDown", label: "Profit for the period", amounts: pl.profit, accounts: [], abnormal: false }]} money={money} />
                <IfrsRows rows={pl.ociRows} money={money} noteHref={noteHref} />
              </IfrsTable>
            </div>
          )}
        </div>
      ) : null}
    </>
  );
}
