import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { can } from "@/lib/rbac";
import { listUndepositedFunds } from "@/modules/banking/deposits";
import { DepositForm } from "../../deposit-form";
import { loadBankingFormData } from "../../form-data";

export const metadata = { title: "Make deposit" };

export default async function NewDepositPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "banking.manage");
  const [data, undeposited] = await Promise.all([loadBankingFormData(actor), listUndepositedFunds(actor)]);
  return (
    <>
      <PageHeader title="Make deposit" description="Move payments from Undeposited Funds into your bank account, and record other money paid in." />
      <DepositForm
        companyId={companyId} documentId={null} canEdit={can(actor.role, "banking.manage")} isVoid={false}
        initial={{ accountId: "", date: new Date().toISOString().slice(0, 10), docNo: "", referenceNo: "", memo: "", documentIds: [], otherLines: [] }}
        undeposited={undeposited} bankAccounts={data.bankAccounts} lineAccounts={data.lineAccounts}
        closingDate={data.closingDate} numberFormat={data.company.numberFormat} dateFormat={data.company.dateFormat} currency={data.company.homeCurrency}
      />
    </>
  );
}
