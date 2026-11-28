import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { getCurrencyExposureReport } from "@/reports/currencies/exposure";

export const metadata = { title: "Currency Exposure Report" };

export default async function CurrencyExposurePage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ asOf?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const asOf = sp.asOf || todayISO();
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);

  const report = await getCurrencyExposureReport(actor, asOf);
  const money = (v: string) => formatAmount(v, company.numberFormat);

  const longCount = report.rows.filter((r) => r.position === "LONG").length;
  const shortCount = report.rows.filter((r) => r.position === "SHORT").length;

  return (
    <>
      <PageHeader title="Currency Exposure Report">
        <form className="flex items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">
            As at
            <Input type="date" name="asOf" defaultValue={asOf} className="h-8 w-40" />
          </label>
          <Button type="submit" variant="outline" size="sm">Run report</Button>
        </form>
      </PageHeader>

      <div className="space-y-6">
        <ReportHeader
          company={company.name}
          title="Currency Exposure Report"
          period={`As of ${formatISODate(asOf, company.dateFormat)}`}
          basis={`Functional Currency: ${company.homeCurrency} (IAS 21)`}
        />

        {/* Summary Metric Cards */}
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="rounded-lg border bg-card p-4 shadow-xs">
            <div className="text-xs font-medium text-muted-foreground">Total Net Exposure</div>
            <div className="mt-1 text-2xl font-bold">
              {money(report.totalNetExposureHome)} {company.homeCurrency}
            </div>
          </div>
          <div className="rounded-lg border bg-card p-4 shadow-xs">
            <div className="text-xs font-medium text-muted-foreground">Active Foreign Currencies</div>
            <div className="mt-1 text-2xl font-bold">{report.rows.length}</div>
          </div>
          <div className="rounded-lg border bg-card p-4 shadow-xs">
            <div className="text-xs font-medium text-muted-foreground">Net Long Positions</div>
            <div className="mt-1 text-2xl font-bold text-emerald-600">{longCount}</div>
            <div className="mt-0.5 text-[0.7rem] text-muted-foreground">Assets &gt; Liabilities</div>
          </div>
          <div className="rounded-lg border bg-card p-4 shadow-xs">
            <div className="text-xs font-medium text-muted-foreground">Net Short Positions</div>
            <div className="mt-1 text-2xl font-bold text-rose-600">{shortCount}</div>
            <div className="mt-0.5 text-[0.7rem] text-muted-foreground">Liabilities &gt; Assets</div>
          </div>
        </div>

        {/* Exposure Table */}
        <div className="rounded-lg border bg-card shadow-xs">
          {report.rows.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              No foreign currency balances, open receivables, or open payables as of {formatISODate(asOf, company.dateFormat)}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b bg-muted/40 text-xs font-medium text-muted-foreground uppercase">
                  <tr>
                    <th className="px-4 py-3">Currency</th>
                    <th className="px-4 py-3 text-right">Bank / Cash (FC)</th>
                    <th className="px-4 py-3 text-right">Open AR (FC)</th>
                    <th className="px-4 py-3 text-right">Open AP (FC)</th>
                    <th className="px-4 py-3 text-right">Net Exposure (FC)</th>
                    <th className="px-4 py-3 text-right">Spot Rate</th>
                    <th className="px-4 py-3 text-right">Net Exposure ({company.homeCurrency})</th>
                    <th className="px-4 py-3 text-center">Position</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {report.rows.map((row) => (
                    <tr key={row.currency} className="hover:bg-muted/20">
                      <td className="px-4 py-3 font-semibold">{row.currency}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs">{money(row.bankBalanceFC)}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-amber-700">{money(row.arBalanceFC)}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-purple-700">{money(row.apBalanceFC)}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-medium">{money(row.netExposureFC)}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-muted-foreground">{row.spotRate}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold">
                        {money(row.netExposureHome)} {company.homeCurrency}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`rounded px-2 py-0.5 text-xs font-semibold uppercase ${
                            row.position === "LONG"
                              ? "bg-emerald-100 text-emerald-800"
                              : row.position === "SHORT"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {row.position}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
