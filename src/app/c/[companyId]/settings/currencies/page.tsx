import { PageHeader } from "@/components/page-header";
import { can } from "@/lib/rbac";
import { requireActor } from "@/lib/session";
import { listExchangeRates } from "@/modules/currencies/rates";
import { getCompany } from "@/modules/companies/service";
import { CurrenciesClient } from "./currencies-client";

export const metadata = { title: "Currencies & Exchange Rates" };

export default async function CurrenciesPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  const company = await getCompany(actor);
  const rawRates = await listExchangeRates(actor);

  const rates = rawRates.map((r) => ({
    id: r.id,
    fromCurrency: r.fromCurrency,
    toCurrency: r.toCurrency,
    rateDate: r.rateDate.toISOString().slice(0, 10),
    rate: r.rate.toString(),
    source: r.source,
    createdAt: r.createdAt.toISOString().replace("T", " ").slice(0, 16),
  }));

  return (
    <>
      <PageHeader title="Currencies & Exchange Rates" />
      <CurrenciesClient
        companyId={companyId}
        homeCurrency={company.homeCurrency}
        rates={rates}
        canEdit={can(actor.role, "closing.manage")}
      />
    </>
  );
}
