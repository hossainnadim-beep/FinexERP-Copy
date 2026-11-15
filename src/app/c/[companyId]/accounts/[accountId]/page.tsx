import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { AppError } from "@/lib/errors";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getAccount, getAccountReferenceData, listAccounts } from "@/modules/accounts/service";
import { AccountForm } from "../account-form";

export const metadata = { title: "Edit account" };

export default async function EditAccountPage({
  params,
}: {
  params: Promise<{ companyId: string; accountId: string }>;
}) {
  const { companyId, accountId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "accounts.manage");
  const account = await getAccount(actor, accountId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const [refData, accounts] = await Promise.all([getAccountReferenceData(), listAccounts(actor)]);
  return (
    <>
      <PageHeader title={`Edit account ${account.code} ${account.name}`} />
      <AccountForm
        companyId={companyId}
        refData={refData}
        parents={accounts.map(({ id, code, name, accountTypeCode }) => ({ id, code, name, accountTypeCode }))}
        initial={{
          id: account.id,
          code: account.code,
          name: account.name,
          description: account.description ?? "",
          detailTypeCode: account.detailTypeCode,
          parentId: account.parentId ?? "",
          lineItemCode: account.lineItemCode,
          isCurrent: account.isCurrent,
          expenseNatureCode: account.expenseNatureCode ?? "",
          cashflowClass: account.cashflowClass,
          isContra: account.isContra,
          systemRole: account.systemRole,
        }}
      />
    </>
  );
}
