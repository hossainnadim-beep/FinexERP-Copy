import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listAccounts } from "@/modules/accounts/service";
import { listClasses } from "@/modules/tracking/classes";
import { listLocations } from "@/modules/tracking/locations";
import { BudgetEditor } from "../budget-editor";

export const metadata = { title: "New budget" };

export default async function NewBudgetPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "budgets.manage");

  const [company, accounts, classes, locations] = await Promise.all([
    getCompany(actor),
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

  const currentYear = new Date().getFullYear();

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Create budget"
        description="Enter monthly revenue and expense targets for the fiscal year."
      />
      <BudgetEditor
        companyId={companyId}
        budgetId={null}
        initial={{
          name: `FY${currentYear} Operating Budget`,
          fiscalYear: currentYear,
          classId: null,
          locationId: null,
          lines: [],
        }}
        accounts={plAccounts}
        classes={classes.map((c) => ({ id: c.id, name: c.name }))}
        locations={locations.map((l) => ({ id: l.id, name: l.name }))}
        startMonth={company.fiscalYearStartMonth}
        numberFormat={company.numberFormat}
        currency={company.homeCurrency}
        canEdit={true}
      />
    </div>
  );
}
