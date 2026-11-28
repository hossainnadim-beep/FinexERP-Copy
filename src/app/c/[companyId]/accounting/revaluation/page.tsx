import { PageHeader } from "@/components/page-header";
import { can } from "@/lib/rbac";
import { requireActor } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { withCompany } from "@/lib/db";
import { getExchangeRate } from "@/modules/currencies/rates";
import { RevaluationClient } from "./revaluation-client";

export const metadata = { title: "Period-End FX Revaluation (IAS 21)" };

export default async function RevaluationPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  const company = await getCompany(actor);
  const home = company.homeCurrency;

  const today = new Date().toISOString().slice(0, 10);

  const { activeCurrencies, initialRates } = await withCompany(companyId, async (tx) => {
    const bankAccounts = await tx.account.findMany({
      where: { companyId, currency: { not: home }, isActive: true },
      select: { currency: true },
    });
    const openInvoices = await tx.document.findMany({
      where: { companyId, type: "INVOICE", status: "POSTED", currency: { not: home }, balance: { gt: 0 } },
      select: { currency: true },
    });
    const openBills = await tx.document.findMany({
      where: { companyId, type: "BILL", status: "POSTED", currency: { not: home }, balance: { gt: 0 } },
      select: { currency: true },
    });

    const currencies = [...new Set([
      ...bankAccounts.map((a) => a.currency),
      ...openInvoices.map((i) => i.currency),
      ...openBills.map((b) => b.currency),
    ])].sort();

    const rates: Record<string, string> = {};
    for (const curr of currencies) {
      const rate = await getExchangeRate(tx, companyId, curr, home, today);
      rates[curr] = rate ? rate.toFixed(4) : "1.0000";
    }

    return { activeCurrencies: currencies, initialRates: rates };
  });

  return (
    <>
      <PageHeader title="Period-End FX Revaluation (IAS 21)" />
      <RevaluationClient
        companyId={companyId}
        homeCurrency={home}
        activeCurrencies={activeCurrencies}
        initialRates={initialRates}
        canPost={can(actor.role, "closing.manage")}
      />
    </>
  );
}
