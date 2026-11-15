import Link from "next/link";
import { IntegrityPanel } from "@/components/integrity-panel";
import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IntegrityError } from "@/ledger/integrity";
import { AppError } from "@/lib/errors";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { getCustomerBalances } from "@/reports/receivables";

export const metadata = { title: "Customer balances" };

export default async function CustomerBalancesPage({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ asOf?: string }> }) {
  const { companyId } = await params;
  const asOf = (await searchParams).asOf || todayISO();
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  let report: Awaited<ReturnType<typeof getCustomerBalances>> | null = null;
  let failure: IntegrityError | null = null;
  let error: string | null = null;
  try {
    report = await getCustomerBalances(actor, asOf);
  } catch (e) {
    if (e instanceof IntegrityError) failure = e;
    else if (e instanceof AppError) error = e.message;
    else throw e;
  }
  return (
    <>
      <PageHeader title="Customer balances">
        <form className="flex items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">As at<Input type="date" name="asOf" defaultValue={asOf} className="h-8 w-40" /></label>
          <Button type="submit" variant="outline" size="sm">Run report</Button>
        </form>
      </PageHeader>
      {error ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p> : null}
      {failure ? <IntegrityPanel result={failure.result} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} blockedReport="The report" /> : null}
      {report ? (
        <div className="max-w-2xl rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title="Customer Balance Summary" period={`As at ${formatISODate(asOf, company.dateFormat)}`} basis="Open items" />
          <table className="w-full text-sm" data-testid="customer-balances">
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.customerId} className="border-b">
                  <td className="py-1.5"><Link className="hover:underline" href={`/c/${companyId}/customers/${r.customerId}`}>{r.name}</Link></td>
                  <td className="py-1.5 text-right tabular-nums">{formatAmount(r.balance, company.numberFormat)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 font-semibold"><td className="py-2">Total</td><td className="py-2 text-right tabular-nums">{formatAmount(report.total, company.numberFormat)}</td></tr>
            </tfoot>
          </table>
        </div>
      ) : null}
    </>
  );
}
