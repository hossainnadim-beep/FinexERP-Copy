import { Decimal } from "@/ledger/money";
import type { Tx } from "@/lib/db";
import { withCompany } from "@/lib/db";
import { validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { getItemStockState } from "./valuation";

export interface InventoryItemSummary {
  id: string;
  name: string;
  sku: string | null;
  unit: string | null;
  costingMethod: string;
  salesPrice: string | null;
  purchaseCost: string | null;
  quantityOnHand: string;
  averageCost: string;
  totalValue: string;
  reorderPoint: string | null;
  isLowStock: boolean;
  isActive: boolean;
}

export async function listInventoryItems(
  actor: Actor,
  filter?: { search?: string; lowStockOnly?: boolean; activeOnly?: boolean },
): Promise<InventoryItemSummary[]> {
  assertCan(actor, "sales.view");

  return withCompany(actor.companyId, async (tx) => {
    const items = await tx.item.findMany({
      where: {
        companyId: actor.companyId,
        type: "INVENTORY",
        ...(filter?.activeOnly !== false ? { isActive: true } : {}),
        ...(filter?.search
          ? {
              OR: [
                { name: { contains: filter.search, mode: "insensitive" } },
                { sku: { contains: filter.search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: { name: "asc" },
    });

    const summaries: InventoryItemSummary[] = [];

    for (const item of items) {
      const state = await getItemStockState(tx, actor.companyId, item.id);
      const isLowStock =
        state.reorderPoint !== null && state.quantityOnHand.lte(state.reorderPoint);

      if (filter?.lowStockOnly && !isLowStock) continue;

      summaries.push({
        id: item.id,
        name: item.name,
        sku: item.sku,
        unit: item.unit,
        costingMethod: item.costingMethod,
        salesPrice: item.salesPrice ? item.salesPrice.toFixed(2) : null,
        purchaseCost: item.purchaseCost ? item.purchaseCost.toFixed(2) : null,
        quantityOnHand: state.quantityOnHand.toFixed(2),
        averageCost: state.averageCost.toFixed(2),
        totalValue: state.totalValue.toFixed(2),
        reorderPoint: state.reorderPoint ? state.reorderPoint.toFixed(2) : null,
        isLowStock,
        isActive: item.isActive,
      });
    }

    return summaries;
  });
}

export interface StockCardMovementRow {
  id: string;
  movementDate: string;
  movementType: string;
  documentId: string;
  documentType: string;
  documentNo: string;
  quantity: string;
  unitCost: string;
  totalCost: string;
  quantityOnHandAfter: string;
  averageCostAfter: string;
  totalValueAfter: string;
}

export async function getItemStockCard(
  actor: Actor,
  itemId: string,
  range?: { fromDate?: string; toDate?: string },
): Promise<{
  item: InventoryItemSummary;
  movements: StockCardMovementRow[];
}> {
  assertCan(actor, "sales.view");

  return withCompany(actor.companyId, async (tx) => {
    const item = await tx.item.findFirst({
      where: { id: itemId, companyId: actor.companyId, type: "INVENTORY" },
    });
    if (!item) throw validation("Inventory item not found.");

    const state = await getItemStockState(tx, actor.companyId, item.id);

    const movements = await tx.inventoryMovement.findMany({
      where: {
        companyId: actor.companyId,
        itemId,
        ...(range?.fromDate ? { movementDate: { gte: new Date(range.fromDate) } } : {}),
        ...(range?.toDate ? { movementDate: { lte: new Date(range.toDate) } } : {}),
      },
      include: {
        document: { select: { type: true, docNo: true } },
      },
      orderBy: [
        { movementDate: "asc" },
        { createdAt: "asc" },
        { id: "asc" },
      ],
    });

    const isLowStock =
      state.reorderPoint !== null && state.quantityOnHand.lte(state.reorderPoint);

    return {
      item: {
        id: item.id,
        name: item.name,
        sku: item.sku,
        unit: item.unit,
        costingMethod: item.costingMethod,
        salesPrice: item.salesPrice ? item.salesPrice.toFixed(2) : null,
        purchaseCost: item.purchaseCost ? item.purchaseCost.toFixed(2) : null,
        quantityOnHand: state.quantityOnHand.toFixed(2),
        averageCost: state.averageCost.toFixed(2),
        totalValue: state.totalValue.toFixed(2),
        reorderPoint: state.reorderPoint ? state.reorderPoint.toFixed(2) : null,
        isLowStock,
        isActive: item.isActive,
      },
      movements: movements.map((m) => ({
        id: m.id,
        movementDate: m.movementDate.toISOString().slice(0, 10),
        movementType: m.movementType,
        documentId: m.documentId,
        documentType: m.document.type,
        documentNo: m.document.docNo,
        quantity: new Decimal(m.quantity.toString()).toFixed(2),
        unitCost: new Decimal(m.unitCost.toString()).toFixed(2),
        totalCost: new Decimal(m.totalCost.toString()).toFixed(2),
        quantityOnHandAfter: new Decimal(m.quantityOnHandAfter.toString()).toFixed(2),
        averageCostAfter: new Decimal(m.averageCostAfter.toString()).toFixed(2),
        totalValueAfter: new Decimal(m.totalValueAfter.toString()).toFixed(2),
      })),
    };
  });
}

/**
 * Resolves inventory asset and COGS accounts for an item.
 */
export async function resolveInventoryAccounts(
  tx: Tx,
  companyId: string,
  item: { assetAccountId?: string | null; cogsAccountId?: string | null },
): Promise<{ assetAccountId: string; cogsAccountId: string }> {
  let assetId = item.assetAccountId;
  if (!assetId) {
    const acc = await tx.account.findFirst({
      where: { companyId, systemRole: "INVENTORY" },
      select: { id: true },
    });
    if (!acc) {
      const fallback = await tx.account.findFirst({
        where: { companyId, code: "1300" },
        select: { id: true },
      });
      if (!fallback) throw validation("Inventory asset account (1300) not found.");
      assetId = fallback.id;
    } else {
      assetId = acc.id;
    }
  }

  let cogsId = item.cogsAccountId;
  if (!cogsId) {
    const acc = await tx.account.findFirst({
      where: { companyId, OR: [{ detailTypeCode: "COST_OF_GOODS_SOLD" }, { code: "5000" }] },
      select: { id: true },
    });
    if (!acc) throw validation("Cost of Goods Sold account (5000) not found.");
    cogsId = acc.id;
  }

  return { assetAccountId: assetId, cogsAccountId: cogsId };
}
