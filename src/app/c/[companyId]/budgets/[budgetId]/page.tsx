import { PageHeader } from "@/components/page-header";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listAccounts } from "@/modules/accounts/service";
import { getBudget } from "@/modules/budgets/service";
import { listClasses } from "@/modules/tracking/classes";
import { listLocations } from "@/modules/tracking/locations";
import { BudgetEditor } from "../budget-editor";

export const metadata = { title: "Edit budget" };

export default async function BudgetDetailPage({
  params,
}: {
  params: Promise<{ companyId: string; budgetId: string }>;
}) {
  const { companyId, budgetId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "budgets.view");

  const [company, budget, accounts, classes, locations] = await Promise.all([
    getCompany(actor),
    getBudget(actor, budgetId),
    listAccounts(actor),
    listClasses(actor),
    listLocations(actor),
  ]);

  const plAccounts = accounts
    .filter((a) => a.accountType.class === "INCOME" || a.accountType.class === "EXPENSE")
    .map((a) => ({
      id: a.id,
      code: a.code,
      name: a.name,
      typeName: a.accountType.name,
      accountClass: a.accountType.class,
    }));

  const canManage = can(actor.role, "budgets.manage");

  return (
    <div className="grid gap-6">
      <PageHeader
        title={budget.name}
        description={`Fiscal year ${budget.fiscalYear} • Monthly Profit & Loss targets`}
      />
      <BudgetEditor
        companyId={companyId}
        budgetId={budget.id}
        initial={{
          name: budget.name,
          fiscalYear: budget.fiscalYear,
          classId: budget.classId,
          locationId: budget.locationId,
          lines: budget.lines.map((l) => ({
            accountId: l.accountId,
            month: l.month,
            amount: l.amount,
          })),
        }}
        accounts={plAccounts}
        classes={classes.map((c) => ({ id: c.id, name: c.name }))}
        locations={locations.map((l) => ({ id: l.id, name: l.name }))}
        startMonth={company.fiscalYearStartMonth}
        numberFormat={company.numberFormat}
        currency={company.homeCurrency}
        canEdit={canManage}
      />
    </div>
  );
}
