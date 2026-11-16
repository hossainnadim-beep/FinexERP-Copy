import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { bracketed, CompareSelect, IFRS_BASIS, IfrsRows, IfrsTable, ReportProblems, runReport } from "@/components/reports/ifrs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { type Compare } from "@/reports/engine/periods";
import type { StatementRow } from "@/reports/engine/presentation";
import { getFinancialPosition } from "@/reports/ifrs/financial-position";

export const metadata = { title: "Statement of Financial Position" };

export default async function FinancialPositionPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ asOf?: string; compare?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  const asOf = sp.asOf || todayISO();
  const compare: Compare = sp.compare === "NONE" || sp.compare === "PRIOR_PERIOD" ? sp.compare : "PRIOR_YEAR";

  const outcome = await runReport(() => getFinancialPosition(actor, { asOf, compare }));
  const sfp = outcome.data;
  const plain = (v: string) => formatAmount(v, company.numberFormat);
  const date = (iso: string) => formatISODate(iso, company.dateFormat);
  const fyStart = sfp?.fiscalYearStarts[0] ?? asOf;
  const noteHref = (r: StatementRow) => `/c/${companyId}/reports/ifrs/notes?from=${fyStart}&to=${asOf}&compare=${compare}#${encodeURIComponent(r.key)}`;

  return (
    <>
      <PageHeader title="Statement of Financial Position">
        <form className="flex flex-wrap items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">
            As at
            <Input type="date" name="asOf" defaultValue={asOf} className="h-8 w-40" />
          </label>
          <CompareSelect compare={compare} asAt />
          <Button type="submit" variant="outline" size="sm">Run report</Button>
        </form>
      </PageHeader>

      <ReportProblems outcome={outcome} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} report="The Statement of Financial Position" money={plain} />
      {sfp ? (
        <div className="max-w-4xl rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title="Statement of Financial Position" period={`As at ${date(sfp.columns[0])}`} basis={IFRS_BASIS} />
          <IfrsTable testId="ifrs-financial-position" columns={sfp.columns.map((c) => `${date(c)} (${company.homeCurrency})`)}>
            <IfrsRows rows={sfp.rows} money={bracketed(plain)} noteHref={noteHref} />
          </IfrsTable>
          <p className="mt-4 text-xs text-muted-foreground">
            Retained earnings is the profit of earlier fiscal years less distributions; profit for the period is the fiscal year from {date(fyStart)}. Other comprehensive income accumulates in its own reserve. Click a line to see the accounts behind it.
          </p>
        </div>
      ) : null}
    </>
  );
}
