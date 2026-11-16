import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { ExportButton } from "@/components/reports/export-button";
import { ReportProblems, runReport } from "@/components/reports/ifrs";
import { PeriodForm } from "@/components/reports/list";
import { SaveReport } from "@/components/reports/save-report";
import { CashBasisNote } from "@/components/reports/statement";
import { fiscalYearStart } from "@/ledger/dates";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { BASIS_LABEL, parseBasis } from "@/reports/engine/ledger-lines";
import { getSalesByProduct } from "@/reports/management/lists";

export const metadata = { title: "Sales by Product/Service Summary" };

export default async function SalesByProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ from?: string; to?: string; basis?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  const basis = parseBasis(sp.basis, company.accountingMethod);
  const to = sp.to || todayISO();
  const from = sp.from || fiscalYearStart(to, company.fiscalYearStartMonth);

  const outcome = await runReport(() => getSalesByProduct(actor, { from, to, basis }));
  const report = outcome.data;
  const money = (v: string) => formatAmount(v, company.numberFormat);
  const date = (iso: string) => formatISODate(iso, company.dateFormat);

  return (
    <>
      <PageHeader title="Sales by Product/Service Summary">
        <PeriodForm from={from} to={to} basis={basis} />
        <ExportButton companyId={companyId} report="sales-by-product" queryString={new URLSearchParams({ from, to, basis }).toString()} />
      </PageHeader>
      <ReportProblems outcome={outcome} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} report="The Sales by Product/Service Summary" money={money} />
      {report ? (
        <div className="max-w-4xl rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title="Sales by Product/Service Summary" period={`${date(report.from)} to ${date(report.to)}`} basis={BASIS_LABEL[report.basis]} />
          {report.rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nothing in this period.</p>
          ) : (
            <table className="w-full text-sm" data-testid="product-summary">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2">Product / Service</th>
                  <th className="py-2">SKU</th>
                  <th className="py-2">Type</th>
                  <th className="w-28 py-2 text-right">Quantity</th>
                  <th className="w-36 py-2 text-right">Total ({company.homeCurrency})</th>
                  <th className="w-36 py-2 text-right">Avg Price ({company.homeCurrency})</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.itemId ?? r.name} className="border-b" data-testid={`summary-${r.name}`}>
                    <td className="py-1.5 font-medium">
                      {r.itemId ? (
                        <Link href={`/c/${companyId}/items/${r.itemId}`} className="hover:underline">
                          {r.name}
                        </Link>
                      ) : (
                        <span>{r.name}</span>
                      )}
                    </td>
                    <td className="py-1.5 text-xs text-muted-foreground font-mono">{r.sku || "—"}</td>
                    <td className="py-1.5 text-xs text-muted-foreground">{r.type}</td>
                    <td className="py-1.5 text-right tabular-nums">{r.quantity}</td>
                    <td className="py-1.5 text-right tabular-nums font-medium">{money(r.amount)}</td>
                    <td className="py-1.5 text-right tabular-nums text-muted-foreground">{money(r.averagePrice)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 font-semibold">
                  <td colSpan={3} className="py-2">Total</td>
                  <td className="py-2 text-right tabular-nums">{report.totalQuantity}</td>
                  <td className="py-2 text-right tabular-nums font-semibold" data-testid="summary-total">{money(report.totalAmount)}</td>
                  <td className="py-2" />
                </tr>
              </tfoot>
            </table>
          )}
          <p className="mt-4 text-xs text-muted-foreground">Income from sales documents broken down by product or service. On the cash basis, line revenues and quantities are recognized proportionally to the cash applied to each document.</p>
          <CashBasisNote basis={report.basis} />
        </div>
      ) : null}
      <SaveReport companyId={companyId} reportKey="sales-by-product" query={new URLSearchParams({ from, to, basis }).toString()} canShare={can(actor.role, "reports.manage")} />
    </>
  );
}
