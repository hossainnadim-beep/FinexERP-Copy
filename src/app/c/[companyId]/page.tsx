import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatAmount, fiscalYearLabel } from "@/lib/format";
import { requireActor } from "@/lib/session";
import { getPack } from "@/localisation";
import { listAccounts } from "@/modules/accounts/service";
import { getCompany } from "@/modules/companies/service";
import { listFeatures } from "@/modules/features/service";
import { getDashboardMetrics } from "@/modules/reports/dashboard";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  const [company, accounts, features, metrics] = await Promise.all([
    getCompany(actor),
    listAccounts(actor),
    listFeatures(actor),
    getDashboardMetrics(actor),
  ]);
  const on = features.filter((f) => f.enabled);

  const money = (v: string) => formatAmount(v, company.numberFormat);

  const facts: [string, string][] = [
    ["Country pack", getPack(company.countryPack).name],
    ["Home currency", company.homeCurrency],
    ["Fiscal year", fiscalYearLabel(company.fiscalYearStartMonth)],
    ["Default report basis", company.accountingMethod === "ACCRUAL" ? "Accrual" : "Cash"],
    ["Active accounts", String(accounts.length)],
    ["Tax features on", on.length ? on.map((f) => f.name).join(", ") : "None"],
  ];

  return (
    <>
      <PageHeader title={company.name} description="Financial overview and dashboard." />

      {/* Quick Actions */}
      <div className="flex flex-wrap gap-2 mb-6">
        <Link
          href={`/c/${companyId}/sales/invoices/new`}
          className="inline-flex items-center rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white shadow-xs hover:bg-emerald-700"
        >
          + New invoice
        </Link>
        <Link
          href={`/c/${companyId}/purchases/bills/new`}
          className="inline-flex items-center rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white shadow-xs hover:bg-emerald-700"
        >
          + New bill
        </Link>
        <Link
          href={`/c/${companyId}/journals/new`}
          className="inline-flex items-center rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium hover:bg-accent hover:text-accent-foreground"
        >
          + New journal
        </Link>
        <Link
          href={`/c/${companyId}/reports/profit-and-loss`}
          className="inline-flex items-center rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium hover:bg-accent hover:text-accent-foreground"
        >
          Profit &amp; Loss
        </Link>
        <Link
          href={`/c/${companyId}/reports/auditor-pack`}
          className="inline-flex items-center rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium hover:bg-accent hover:text-accent-foreground"
        >
          Auditor pack
        </Link>
      </div>

      {/* KPI Cards Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        {/* MTD Performance */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              This Month (MTD)
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1.5">
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-muted-foreground">Income:</span>
              <span className="font-semibold text-sm tabular-nums text-emerald-700">{money(metrics.mtd.income)}</span>
            </div>
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-muted-foreground">Expenses:</span>
              <span className="font-medium text-sm tabular-nums text-rose-700">{money(metrics.mtd.expenses)}</span>
            </div>
            <div className="flex justify-between items-baseline border-t pt-1.5 mt-1">
              <span className="text-xs font-medium">Net profit:</span>
              <span
                className={`font-semibold text-sm tabular-nums ${
                  metrics.mtd.netProfit.startsWith("-") ? "text-destructive" : "text-emerald-700"
                }`}
              >
                {money(metrics.mtd.netProfit)}
              </span>
            </div>
          </CardContent>
        </Card>

        {/* YTD Performance */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Year to Date (YTD)
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1.5">
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-muted-foreground">Income:</span>
              <span className="font-semibold text-sm tabular-nums text-emerald-700">{money(metrics.ytd.income)}</span>
            </div>
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-muted-foreground">Expenses:</span>
              <span className="font-medium text-sm tabular-nums text-rose-700">{money(metrics.ytd.expenses)}</span>
            </div>
            <div className="flex justify-between items-baseline border-t pt-1.5 mt-1">
              <span className="text-xs font-medium">Net profit:</span>
              <span
                className={`font-semibold text-sm tabular-nums ${
                  metrics.ytd.netProfit.startsWith("-") ? "text-destructive" : "text-emerald-700"
                }`}
              >
                {money(metrics.ytd.netProfit)}
              </span>
            </div>
          </CardContent>
        </Card>

        {/* Receivables */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Receivables (A/R)
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1.5">
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-muted-foreground">Open invoices:</span>
              <span className="font-semibold text-sm tabular-nums">{money(metrics.receivables.total)}</span>
            </div>
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-muted-foreground">Overdue:</span>
              <span className="font-medium text-sm tabular-nums text-amber-700">{money(metrics.receivables.overdue)}</span>
            </div>
            <div className="pt-1 mt-1 text-right">
              <Link href={`/c/${companyId}/reports/ar-ageing`} className="text-xs text-emerald-700 hover:underline">
                View ageing →
              </Link>
            </div>
          </CardContent>
        </Card>

        {/* Payables */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Payables (A/P)
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1.5">
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-muted-foreground">Open bills:</span>
              <span className="font-semibold text-sm tabular-nums">{money(metrics.payables.total)}</span>
            </div>
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-muted-foreground">Overdue:</span>
              <span className="font-medium text-sm tabular-nums text-rose-700">{money(metrics.payables.overdue)}</span>
            </div>
            <div className="pt-1 mt-1 text-right">
              <Link href={`/c/${companyId}/reports/ap-ageing`} className="text-xs text-emerald-700 hover:underline">
                View ageing →
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Cash & Bank Balances + Profile Grid */}
      <div className="grid gap-4 lg:grid-cols-2 mb-6">
        {/* Bank & Cash Accounts */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-semibold">Bank &amp; Cash Accounts</CardTitle>
            <Badge variant="outline" className="tabular-nums font-semibold">
              Total: {money(metrics.totalCash)}
            </Badge>
          </CardHeader>
          <CardContent>
            {metrics.cashAndBank.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">No cash or bank accounts found.</p>
            ) : (
              <ul className="divide-y text-sm">
                {metrics.cashAndBank.map((b) => (
                  <li key={b.id} className="py-2.5 flex justify-between items-center">
                    <div>
                      <span className="font-mono text-xs text-muted-foreground mr-2">[{b.code}]</span>
                      <span className="font-medium">{b.name}</span>
                    </div>
                    <span className="font-semibold tabular-nums">{money(b.balance)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Company profile */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold">Company profile</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[11rem_1fr] gap-y-2 text-sm">
              {facts.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="font-medium">{v}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
