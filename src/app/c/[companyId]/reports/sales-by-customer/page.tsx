import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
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
import { getSalesByCustomer } from "@/reports/management/lists";

export const metadata = { title: "Sales by Customer Summary" };

export default async function SalesByCustomerPage({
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

  const outcome = await runReport(() => getSalesByCustomer(actor, { from, to, basis }));
  const report = outcome.data;
  const money = (v: string) => formatAmount(v, company.numberFormat);
  const date = (iso: string) => formatISODate(iso, company.dateFormat);

  return (
    <>
      <PageHeader title="Sales by Customer Summary">
        <PeriodForm from={from} to={to} basis={basis} />
      </PageHeader>
      <ReportProblems outcome={outcome} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} report="The Sales by Customer Summary" money={money} />
      {report ? (
        <div className="max-w-3xl rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title="Sales by Customer Summary" period={`${date(report.from)} to ${date(report.to)}`} basis={BASIS_LABEL[report.basis]} />
          {report.rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nothing in this period.</p>
          ) : (
            <table className="w-full text-sm" data-testid="party-summary">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2">Customer</th>
                  <th className="w-44 py-2 text-right">Total ({company.homeCurrency})</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.partyId ?? "none"} className="border-b" data-testid={`summary-${r.name}`}>
                    <td className="py-1.5">
                      {r.partyId ? <Link href={`/c/${companyId}/customers/${r.partyId}`} className="hover:underline">{r.name}</Link> : <span className="italic">{r.name}</span>}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{money(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 font-semibold">
                  <td className="py-2">Total</td>
                  <td className="py-2 text-right tabular-nums" data-testid="summary-total">{money(report.total)}</td>
                </tr>
              </tfoot>
            </table>
          )}
          <p className="mt-4 text-xs text-muted-foreground">Income from invoices, sales receipts and credit notes. Income entered by manual journal, and unapplied payments on the cash basis, are not part of a sales transaction and are not included.</p>
          <CashBasisNote basis={report.basis} />
        </div>
      ) : null}
      <SaveReport companyId={companyId} reportKey="sales-by-customer" query={new URLSearchParams({ from, to, basis }).toString()} canShare={can(actor.role, "reports.manage")} />
    </>
  );
}
