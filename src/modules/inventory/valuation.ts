import { Decimal } from "@/ledger/money";
import type { Tx } from "@/lib/db";
import { validation } from "@/lib/errors";
import { parseISODate } from "@/ledger/dates";
import type { InventoryCostingMethod, InventoryMovementType } from "@/generated/prisma/client";

export interface ItemStockState {
  itemId: string;
  itemName: string;
  sku: string | null;
  unit: string | null;
  costingMethod: InventoryCostingMethod;
  assetAccountId: string | null;
  cogsAccountId: string | null;
  reorderPoint: Decimal | null;
  quantityOnHand: Decimal;
  averageCost: Decimal;
  totalValue: Decimal;
}

/**
 * Returns the current real-time stock balance and average cost for an item.
 */
export async function getItemStockState(
  tx: Tx,
  companyId: string,
  itemId: string,
): Promise<ItemStockState> {
  const item = await tx.item.findFirst({
    where: { id: itemId, companyId },
    select: {
      id: true,
      name: true,
      sku: true,
      unit: true,
      costingMethod: true,
      purchaseCost: true,
      assetAccountId: true,
      cogsAccountId: true,
      reorderPoint: true,
      trackInventory: true,
    },
  });

  if (!item) throw validation("Inventory item not found.");

  // Get the most recent movement to read running balances
  const lastMovement = await tx.inventoryMovement.findFirst({
    where: { companyId, itemId },
    orderBy: [
      { createdAt: "desc" },
      { id: "desc" },
    ],
  });

  if (!lastMovement) {
    const defaultCost = item.purchaseCost ? new Decimal(item.purchaseCost.toString()) : new Decimal(0);
    return {
      itemId: item.id,
      itemName: item.name,
      sku: item.sku,
      unit: item.unit,
      costingMethod: item.costingMethod,
      assetAccountId: item.assetAccountId,
      cogsAccountId: item.cogsAccountId,
      reorderPoint: item.reorderPoint ? new Decimal(item.reorderPoint.toString()) : null,
      quantityOnHand: new Decimal(0),
      averageCost: defaultCost,
      totalValue: new Decimal(0),
    };
  }

  return {
    itemId: item.id,
    itemName: item.name,
    sku: item.sku,
    unit: item.unit,
    costingMethod: item.costingMethod,
    assetAccountId: item.assetAccountId,
    cogsAccountId: item.cogsAccountId,
    reorderPoint: item.reorderPoint ? new Decimal(item.reorderPoint.toString()) : null,
    quantityOnHand: new Decimal(lastMovement.quantityOnHandAfter.toString()),
    averageCost: new Decimal(lastMovement.averageCostAfter.toString()),
    totalValue: new Decimal(lastMovement.totalValueAfter.toString()),
  };
}

/**
 * Calculates new stock balances upon incoming inventory receipt.
 * Under IAS 2:
 * AvgCost_new = (Current_Value + Incoming_Value) / (Current_Qty + Incoming_Qty)
 */
export function calculateIncomingStock(params: {
  currentQty: Decimal;
  currentAvgCost: Decimal;
  incomingQty: Decimal;
  incomingUnitCost: Decimal;
}): { newQty: Decimal; newAvgCost: Decimal; newTotalVal: Decimal } {
  const { currentQty, currentAvgCost, incomingQty, incomingUnitCost } = params;

  if (incomingQty.lte(0)) {
    throw validation("Incoming quantity must be greater than zero.");
  }
  if (incomingUnitCost.lt(0)) {
    throw validation("Unit cost cannot be negative.");
  }

  const incomingVal = incomingQty.times(incomingUnitCost);

  if (currentQty.lte(0)) {
    const newQty = currentQty.plus(incomingQty);
    const newAvgCost = incomingUnitCost;
    const newTotalVal = newQty.times(incomingUnitCost).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
    return { newQty, newAvgCost, newTotalVal };
  }

  const currentVal = currentQty.times(currentAvgCost);
  const newQty = currentQty.plus(incomingQty);
  const newTotalVal = currentVal.plus(incomingVal).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
  const newAvgCost = newQty.isZero()
    ? new Decimal(0)
    : newTotalVal.dividedBy(newQty).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

  return { newQty, newAvgCost, newTotalVal };
}

/**
 * Calculates Cost of Goods Sold (COGS) and updated stock state upon outgoing inventory dispatch.
 */
export async function calculateOutgoingStock(
  tx: Tx,
  companyId: string,
  itemId: string,
  outgoingQty: Decimal,
): Promise<{
  unitCost: Decimal;
  totalCost: Decimal;
  newQty: Decimal;
  newAvgCost: Decimal;
  newTotalVal: Decimal;
  consumedLayers: Array<{ id: string; quantity: Decimal; unitCost: Decimal }>;
}> {
  if (outgoingQty.lte(0)) {
    throw validation("Outgoing quantity must be greater than zero.");
  }

  const state = await getItemStockState(tx, companyId, itemId);

  if (state.costingMethod === "FIFO") {
    // Deplete oldest open layers (IAS 2 FIFO formula)
    const openLayers = await tx.inventoryLayer.findMany({
      where: { companyId, itemId, remainingQuantity: { gt: 0 } },
      orderBy: [{ layerDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });

    let needed = outgoingQty;
    let totalCost = new Decimal(0);
    const consumedLayers: Array<{ id: string; quantity: Decimal; unitCost: Decimal }> = [];

    for (const layer of openLayers) {
      if (needed.isZero()) break;
      const rem = new Decimal(layer.remainingQuantity.toString());
      const layerCost = new Decimal(layer.unitCost.toString());
      const take = Decimal.min(rem, needed);

      totalCost = totalCost.plus(take.times(layerCost));
      consumedLayers.push({ id: layer.id, quantity: take, unitCost: layerCost });
      needed = needed.minus(take);
    }

    // If needed > available layers, deplete remainder at current average / default purchase cost
    if (!needed.isZero()) {
      const fallbackCost = state.averageCost.gt(0) ? state.averageCost : new Decimal(0);
      totalCost = totalCost.plus(needed.times(fallbackCost));
    }

    totalCost = totalCost.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
    const unitCost = outgoingQty.isZero()
      ? new Decimal(0)
      : totalCost.dividedBy(outgoingQty).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

    const newQty = state.quantityOnHand.minus(outgoingQty);
    const newTotalVal = newQty.lte(0)
      ? new Decimal(0)
      : Decimal.max(new Decimal(0), state.totalValue.minus(totalCost)).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
    const newAvgCost = newQty.lte(0)
      ? state.averageCost
      : newTotalVal.dividedBy(newQty).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

    return { unitCost, totalCost, newQty, newAvgCost, newTotalVal, consumedLayers };
  } else {
    // Moving Weighted Average (Default)
    const unitCost = state.averageCost;
    const totalCost = outgoingQty.times(unitCost).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
    const newQty = state.quantityOnHand.minus(outgoingQty);
    const newTotalVal = newQty.lte(0)
      ? new Decimal(0)
      : newQty.times(unitCost).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
    const newAvgCost = unitCost;

    return { unitCost, totalCost, newQty, newAvgCost, newTotalVal, consumedLayers: [] };
  }
}

/**
 * Records an incoming movement (Purchase Bill receipt, Customer Return, or positive recount).
 */
export async function recordIncomingMovement(
  tx: Tx,
  params: {
    companyId: string;
    itemId: string;
    documentId: string;
    documentLineId?: string | null;
    movementDate: string;
    movementType: InventoryMovementType;
    quantity: Decimal;
    unitCost: Decimal;
  },
) {
  const state = await getItemStockState(tx, params.companyId, params.itemId);
  const { newQty, newAvgCost, newTotalVal } = calculateIncomingStock({
    currentQty: state.quantityOnHand,
    currentAvgCost: state.averageCost,
    incomingQty: params.quantity,
    incomingUnitCost: params.unitCost,
  });

  const totalCost = params.quantity.times(params.unitCost).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
  const dateObj = parseISODate(params.movementDate);

  const movement = await tx.inventoryMovement.create({
    data: {
      companyId: params.companyId,
      itemId: params.itemId,
      documentId: params.documentId,
      documentLineId: params.documentLineId ?? null,
      movementDate: dateObj,
      movementType: params.movementType,
      quantity: params.quantity,
      unitCost: params.unitCost,
      totalCost,
      quantityOnHandAfter: newQty,
      averageCostAfter: newAvgCost,
      totalValueAfter: newTotalVal,
    },
  });

  // Create FIFO layer for tracking
  await tx.inventoryLayer.create({
    data: {
      companyId: params.companyId,
      itemId: params.itemId,
      documentId: params.documentId,
      layerDate: dateObj,
      originalQuantity: params.quantity,
      remainingQuantity: params.quantity,
      unitCost: params.unitCost,
    },
  });

  return movement;
}

/**
 * Records an outgoing movement (Sales dispatch, Vendor return, or negative recount).
 */
export async function recordOutgoingMovement(
  tx: Tx,
  params: {
    companyId: string;
    itemId: string;
    documentId: string;
    documentLineId?: string | null;
    movementDate: string;
    movementType: InventoryMovementType;
    quantity: Decimal; // positive quantity being dispatched
  },
) {
  const calc = await calculateOutgoingStock(tx, params.companyId, params.itemId, params.quantity);
  const dateObj = parseISODate(params.movementDate);

  // Consume FIFO layers if any
  for (const layer of calc.consumedLayers) {
    await tx.inventoryLayer.update({
      where: { id: layer.id },
      data: { remainingQuantity: { decrement: layer.quantity } },
    });
  }

  // Record outgoing movement with negative quantity in stock card
  const movement = await tx.inventoryMovement.create({
    data: {
      companyId: params.companyId,
      itemId: params.itemId,
      documentId: params.documentId,
      documentLineId: params.documentLineId ?? null,
      movementDate: dateObj,
      movementType: params.movementType,
      quantity: params.quantity.negated(),
      unitCost: calc.unitCost,
      totalCost: calc.totalCost,
      quantityOnHandAfter: calc.newQty,
      averageCostAfter: calc.newAvgCost,
      totalValueAfter: calc.newTotalVal,
    },
  });

  return { movement, totalCost: calc.totalCost, unitCost: calc.unitCost };
}

/**
 * Reverses all inventory movements recorded for a document when it is voided.
 */
export async function reverseInventoryMovementsForDocument(
  tx: Tx,
  companyId: string,
  documentId: string,
  reversalDate: string,
) {
  const movements = await tx.inventoryMovement.findMany({
    where: { companyId, documentId, movementType: { not: "STOCK_ADJUSTMENT" } },
    include: { item: true },
  });

  for (const mov of movements) {
    const qty = new Decimal(mov.quantity.toString());
    const unitCost = new Decimal(mov.unitCost.toString());

    if (qty.gt(0)) {
      // It was incoming, so voiding removes it
      await recordOutgoingMovement(tx, {
        companyId,
        itemId: mov.itemId,
        documentId,
        documentLineId: mov.documentLineId,
        movementDate: reversalDate,
        movementType: "STOCK_ADJUSTMENT",
        quantity: qty,
      });
    } else if (qty.lt(0)) {
      // It was outgoing, so voiding restores it
      await recordIncomingMovement(tx, {
        companyId,
        itemId: mov.itemId,
        documentId,
        documentLineId: mov.documentLineId,
        movementDate: reversalDate,
        movementType: "STOCK_ADJUSTMENT",
        quantity: qty.abs(),
        unitCost,
      });
    }
  }
}
