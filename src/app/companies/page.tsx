import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { prisma } from "@/lib/db";
import { fiscalYearLabel } from "@/lib/format";
import { ROLE_LABELS } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { listPacks } from "@/localisation";
import { listCompaniesForUser } from "@/modules/companies/service";
import { logoutAction } from "../(auth)/actions";
import { NewCompanyForm } from "./new-company-form";

export const metadata = { title: "Companies" };

export default async function CompaniesPage() {
  const user = await requireUser();
  const companies = await listCompaniesForUser(user.id);
  const isOwner = (await prisma.orgMembership.count({ where: { userId: user.id, role: "OWNER" } })) > 0;
  const packs = listPacks().map((p) => ({
    code: p.code,
    name: p.name,
    homeCurrency: p.defaults.homeCurrency,
    fiscalYearStartMonth: p.defaults.fiscalYearStartMonth,
  }));

  return (
    <main className="mx-auto max-w-5xl p-6">
      <header className="mb-6 flex items-center justify-between">
        <div>
          <div className="text-xl font-semibold tracking-tight text-emerald-700">FinexERP</div>
          <p className="text-sm text-muted-foreground">Signed in as {user.name} ({user.email})</p>
        </div>
        <form action={logoutAction}>
          <Button type="submit" variant="outline" size="sm">Sign out</Button>
        </form>
      </header>

      <div className="grid gap-6 md:grid-cols-[1fr_22rem]">
        <section>
          <h1 className="mb-3 text-lg font-medium">Your companies</h1>
          {companies.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
              {isOwner ? "No companies yet. Create your first company to get started." : "You have not been given access to any company yet."}
            </p>
          ) : (
            <ul className="grid gap-3" data-testid="company-list">
              {companies.map(({ company, role }) => (
                <li key={company.id}>
                  <Link href={`/c/${company.id}`} className="flex items-center justify-between rounded-lg border bg-card p-4 transition-colors hover:border-emerald-600/50 hover:bg-emerald-50/40">
                    <div>
                      <div className="font-medium">{company.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {company.homeCurrency} · Fiscal year {fiscalYearLabel(company.fiscalYearStartMonth)}
                      </div>
                    </div>
                    <Badge variant="secondary">{ROLE_LABELS[role]}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {isOwner ? (
          <Card className="h-fit">
            <CardHeader>
              <CardTitle>New company</CardTitle>
              <CardDescription>You will be its Admin. A default Chart of Accounts is created for you.</CardDescription>
            </CardHeader>
            <CardContent>
              <NewCompanyForm packs={packs} />
            </CardContent>
          </Card>
        ) : null}
      </div>
    </main>
  );
}
