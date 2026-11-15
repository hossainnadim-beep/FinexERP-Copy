import { PageHeader } from "@/components/page-header";
import { can } from "@/lib/rbac";
import { requireActor } from "@/lib/session";
import { getPack } from "@/localisation";
import { getCompany } from "@/modules/companies/service";
import { SettingsForm } from "./settings-form";

export const metadata = { title: "Company settings" };

export default async function SettingsPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  const c = await getCompany(actor);
  return (
    <>
      <PageHeader title="Company settings" />
      <SettingsForm
        companyId={companyId}
        canEdit={can(actor.role, "company.settings.edit")}
        values={{
          name: c.name, legalName: c.legalName ?? "", address: c.address ?? "", phone: c.phone ?? "", email: c.email ?? "",
          fiscalYearStartMonth: c.fiscalYearStartMonth, accountingMethod: c.accountingMethod, numberFormat: c.numberFormat,
          dateFormat: c.dateFormat, expenseAnalysis: c.expenseAnalysis, ociPresentation: c.ociPresentation,
          interestPaidClass: c.interestPaidClass, interestReceivedClass: c.interestReceivedClass,
          dividendsReceivedClass: c.dividendsReceivedClass, dividendsPaidClass: c.dividendsPaidClass,
          bin: c.bin ?? "", etin: c.etin ?? "", rjscNo: c.rjscNo ?? "", tradeLicence: c.tradeLicence ?? "",
          vatCircle: c.vatCircle ?? "", taxCircle: c.taxCircle ?? "",
          homeCurrency: c.homeCurrency, countryPackName: getPack(c.countryPack).name,
        }}
      />
    </>
  );
}
