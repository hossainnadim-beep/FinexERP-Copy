import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { AppError } from "@/lib/errors";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getItem } from "@/modules/sales/items";
import { incomeAccountOptions } from "../income-accounts";
import { ItemForm } from "../item-form";

export const metadata = { title: "Edit item" };

export default async function EditItemPage({ params }: { params: Promise<{ companyId: string; itemId: string }> }) {
  const { companyId, itemId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.manage");
  const item = await getItem(actor, itemId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const accounts = await incomeAccountOptions(actor, item.incomeAccountId);
  return (
    <>
      <PageHeader title={`Edit ${item.name}`} />
      <ItemForm companyId={companyId} itemId={item.id} isActive={item.isActive} incomeAccounts={accounts}
        initial={{ type: item.type, name: item.name, sku: item.sku ?? "", description: item.description ?? "", salesPrice: item.salesPrice?.toFixed() ?? "", incomeAccountId: item.incomeAccountId }} />
    </>
  );
}
