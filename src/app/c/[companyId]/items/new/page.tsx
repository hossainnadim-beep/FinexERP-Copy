import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { incomeAccountOptions } from "../income-accounts";
import { ItemForm } from "../item-form";

export const metadata = { title: "New item" };

export default async function NewItemPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.manage");
  const accounts = await incomeAccountOptions(actor);
  return (
    <>
      <PageHeader title="New product or service" />
      <ItemForm companyId={companyId} itemId={null} isActive incomeAccounts={accounts}
        initial={{ type: "SERVICE", name: "", sku: "", description: "", salesPrice: "", incomeAccountId: accounts[0]?.id ?? "" }} />
    </>
  );
}
