import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { bracketed, CompareSelect, IFRS_BASIS, ReportProblems, runReport } from "@/components/reports/ifrs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fiscalYearStart } from "@/ledger/dates";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { type Compare } from "@/reports/engine/periods";
import { getChangesInEquity } from "@/reports/ifrs/changes-in-equity";

export const metadata = { title: "Statement of Changes in Equity" };

export default async function ChangesInEquityPage({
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
  const compare: Compare = sp.compare === "NONE" || sp.compare === "PRIOR_PERIOD" ? sp.compare : "PRIOR_YEAR";

  const outcome = await runReport(() => getChangesInEquity(actor, { from, to, compare }));
  const soce = outcome.data;
  const plain = (v: string) => formatAmount(v, company.numberFormat);
  const money = bracketed(plain);
  const date = (iso: string) => formatISODate(iso, company.dateFormat);

  return (
    <>
      <PageHeader title="Statement of Changes in Equity">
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

      <ReportProblems outcome={outcome} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} report="The Statement of Changes in Equity" money={plain} />
      {soce ? (
        <div className="max-w-5xl rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title="Statement of Changes in Equity" period={`For the period ${date(from)} to ${date(to)}`} basis={IFRS_BASIS} />
          <table className="w-full text-sm" data-testid="ifrs-changes-in-equity">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th className="py-2 text-left font-normal">{company.homeCurrency}</th>
                {soce.components.map((c) => (
                  <th key={c.key} className="w-40 py-2 text-right font-medium">{c.label}</th>
                ))}
                <th className="w-40 py-2 text-right font-medium">Total equity</th>
              </tr>
            </thead>
            {/* Earlier period first, as the statement reads forward in time. */}
            {[...soce.periods].reverse().map((p, index) => (
              <tbody key={p.range.from} data-testid={`soce-period-${index}`}>
                <tr>
                  <td colSpan={99} className="pt-4 pb-1 font-semibold">{date(p.range.from)} to {date(p.range.to)}</td>
                </tr>
                {p.rows.map((r) => (
                  <tr key={r.key} className={r.key === "closing" ? "border-t-2 border-b-2 font-semibold" : r.key === "opening" ? "font-medium" : ""} data-testid={`soce-${r.key}`}>
                    <td className={`py-1 ${r.key === "opening" || r.key === "closing" ? "" : "pl-4"}`}>
                      {r.key === "opening" ? `Balance at ${date(p.range.from)}` : r.key === "closing" ? `Balance at ${date(p.range.to)}` : r.label}
                    </td>
                    {r.amounts.map((a, i) => (
                      <td key={i} className="py-1 text-right tabular-nums">{money(a)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          <p className="mt-4 text-xs text-muted-foreground">
            Prior-period adjustments are entries posted directly to Retained Earnings (IAS 8). Dividends and drawings are equity accounts with a debit normal balance.
          </p>
        </div>
      ) : null}
    </>
  );
}
