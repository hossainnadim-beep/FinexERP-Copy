import { PageHeader } from "@/components/page-header";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { loadBankingFormData } from "../../form-data";
import { TransferForm } from "../../transfer-form";

export const metadata = { title: "Transfer" };

export default async function NewTransferPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "banking.manage");
  const data = await loadBankingFormData(actor);
  return (
    <>
      <PageHeader title="Transfer" description="Move money between bank accounts, or pay a credit card from a bank account." />
      <TransferForm
        companyId={companyId} documentId={null} canEdit={can(actor.role, "banking.manage")} isVoid={false}
        initial={{ fromAccountId: "", toAccountId: "", date: new Date().toISOString().slice(0, 10), docNo: "", amount: "", referenceNo: "", memo: "" }}
        accounts={data.statementAccounts} closingDate={data.closingDate} currency={data.company.homeCurrency}
      />
    </>
  );
}
