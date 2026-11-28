import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { assetAccountOptions, cogsAccountOptions, incomeAccountOptions } from "../income-accounts";
import { ItemForm } from "../item-form";

export const metadata = { title: "New item" };

export default async function NewItemPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.manage");
  const accounts = await incomeAccountOptions(actor);
  const assetAccounts = await assetAccountOptions(actor);
  const cogsAccounts = await cogsAccountOptions(actor);
  return (
    <>
      <PageHeader title="New product or service" />
      <ItemForm companyId={companyId} itemId={null} isActive incomeAccounts={accounts} assetAccounts={assetAccounts} cogsAccounts={cogsAccounts}
        initial={{ type: "SERVICE", name: "", sku: "", description: "", salesPrice: "", incomeAccountId: accounts[0]?.id ?? "" }} />
    </>
  );
}
