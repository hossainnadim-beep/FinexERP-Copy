import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fiscalYearLabel } from "@/lib/format";
import { requireActor } from "@/lib/session";
import { getPack } from "@/localisation";
import { listAccounts } from "@/modules/accounts/service";
import { getCompany } from "@/modules/companies/service";
import { listFeatures } from "@/modules/features/service";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  const [company, accounts, features] = await Promise.all([getCompany(actor), listAccounts(actor), listFeatures(actor)]);
  const on = features.filter((f) => f.enabled);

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
      <PageHeader title={company.name} description="Company overview." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Company profile</CardTitle>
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
        <Card>
          <CardHeader>
            <CardTitle>Get started</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            <Link className="text-emerald-700 underline-offset-4 hover:underline" href={`/c/${companyId}/accounts`}>Review the Chart of Accounts</Link>
            <Link className="text-emerald-700 underline-offset-4 hover:underline" href={`/c/${companyId}/journals/new`}>Post a journal entry</Link>
            <Link className="text-emerald-700 underline-offset-4 hover:underline" href={`/c/${companyId}/reports/trial-balance`}>View the Trial Balance</Link>
            <Link className="text-emerald-700 underline-offset-4 hover:underline" href={`/c/${companyId}/settings`}>Complete the company settings</Link>
            <Link className="text-emerald-700 underline-offset-4 hover:underline" href={`/c/${companyId}/settings/users`}>Invite your team</Link>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
