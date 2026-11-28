import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { toISODate } from "@/ledger/dates";
import { listInventoryItems } from "@/modules/inventory/service";
import { AdjustmentForm } from "./adjustment-form";

export const metadata = { title: "Adjust inventory / NRV" };

export default async function NewInventoryAdjustmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ itemId?: string }>;
}) {
  const { companyId } = await params;
  const preselectedItemId = (await searchParams).itemId;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.manage");

  const items = await listInventoryItems(actor, { activeOnly: true });
  const today = toISODate(new Date());

  return (
    <div className="grid gap-6">
      <PageHeader title="New Inventory Adjustment / NRV Write-Down" />
      <AdjustmentForm
        companyId={companyId}
        items={items.map((i) => ({
          id: i.id,
          name: i.name,
          sku: i.sku,
          unit: i.unit,
          quantityOnHand: i.quantityOnHand,
          totalValue: i.totalValue,
        }))}
        preselectedItemId={preselectedItemId}
        today={today}
      />
    </div>
  );
}
