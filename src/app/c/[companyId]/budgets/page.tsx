import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAmount } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listBudgets } from "@/modules/budgets/service";

export const metadata = { title: "Budgets" };

export default async function BudgetsPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "budgets.view");
  const [company, budgets] = await Promise.all([getCompany(actor), listBudgets(actor)]);
  const base = `/c/${companyId}/budgets`;
  const canManage = can(actor.role, "budgets.manage");

  return (
    <>
      <PageHeader
        title="Budgets"
        description="Profit & Loss budgets across 12 monthly periods. Used for Budget vs Actuals variance reporting."
      >
        {canManage ? (
          <Link href={`${base}/new`} className={buttonVariants({ size: "sm" })}>
            Create budget
          </Link>
        ) : null}
      </PageHeader>

      {budgets.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <h3 className="text-sm font-semibold">No budgets created yet</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Create a budget to plan monthly revenue and expenses and track performance in Budget vs Actuals.
          </p>
          {canManage ? (
            <div className="mt-4">
              <Link href={`${base}/new`} className={buttonVariants({ size: "sm" })}>
                Create your first budget
              </Link>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Budget name</TableHead>
                <TableHead className="w-28">Fiscal Year</TableHead>
                <TableHead>Dimension</TableHead>
                <TableHead className="text-right">Income ({company.homeCurrency})</TableHead>
                <TableHead className="text-right">Expenses ({company.homeCurrency})</TableHead>
                <TableHead className="text-right">Net Profit / (Loss)</TableHead>
                <TableHead className="w-48 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {budgets.map((b) => {
                const net = parseFloat(b.netBudget);
                return (
                  <TableRow key={b.id} data-testid={`budget-row-${b.id}`}>
                    <TableCell>
                      <Link href={`${base}/${b.id}`} className="font-semibold hover:underline">
                        {b.name}
                      </Link>
                    </TableCell>
                    <TableCell>{b.fiscalYear}</TableCell>
                    <TableCell>
                      {b.className || b.locationName ? (
                        <div className="flex flex-wrap gap-1">
                          {b.className && <Badge variant="secondary">Class: {b.className}</Badge>}
                          {b.locationName && <Badge variant="outline">Location: {b.locationName}</Badge>}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">Company-wide</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-emerald-700">
                      {formatAmount(b.totalIncome, company.numberFormat)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-rose-700">
                      {formatAmount(b.totalExpenses, company.numberFormat)}
                    </TableCell>
                    <TableCell
                      className={`text-right font-medium tabular-nums ${
                        net < 0 ? "text-destructive" : "text-emerald-700"
                      }`}
                    >
                      {formatAmount(b.netBudget, company.numberFormat)}
                    </TableCell>
                    <TableCell className="text-right space-x-2">
                      <Link
                        href={`/c/${companyId}/reports/budget-vs-actuals?budgetId=${b.id}`}
                        className={buttonVariants({ variant: "outline", size: "xs" })}
                      >
                        Report
                      </Link>
                      {canManage && (
                        <Link href={`${base}/${b.id}`} className={buttonVariants({ variant: "ghost", size: "xs" })}>
                          Edit
                        </Link>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
