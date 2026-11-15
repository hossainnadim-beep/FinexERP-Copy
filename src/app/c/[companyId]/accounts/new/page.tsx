import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getAccountReferenceData, listAccounts } from "@/modules/accounts/service";
import { AccountForm } from "../account-form";

export const metadata = { title: "New account" };

export default async function NewAccountPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "accounts.manage");
  const [refData, accounts] = await Promise.all([getAccountReferenceData(), listAccounts(actor)]);
  return (
    <>
      <PageHeader title="New account" />
      <AccountForm
        companyId={companyId}
        refData={refData}
        parents={accounts.map(({ id, code, name, accountTypeCode }) => ({ id, code, name, accountTypeCode }))}
        initial={{
          id: null, code: "", name: "", description: "", detailTypeCode: "", parentId: "", lineItemCode: "",
          isCurrent: null, expenseNatureCode: "", cashflowClass: "", isContra: false, systemRole: null,
        }}
      />
    </>
  );
}
