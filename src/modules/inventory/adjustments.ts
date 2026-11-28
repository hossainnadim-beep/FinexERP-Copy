import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate } from "@/ledger/dates";
import { Decimal, parseAmount } from "@/ledger/money";
import { postTransaction, type ClosingOverrideInput, type PostingLine } from "@/ledger/postTransaction";
import { nextDocNo } from "@/ledger/sequences";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import { getItemStockState, recordIncomingMovement, recordOutgoingMovement } from "./valuation";
import { resolveInventoryAccounts } from "./service";
import { closingOverrideSchema, isoDate } from "@/modules/sales/common";

const quantityAdjustmentSchema = z.object({
  itemId: z.uuid("Choose an item"),
  date: z.string(),
  physicalCount: z.string().trim().min(1, "Physical count is required"),
  reason: z.string().trim().max(500).optional(),
  closingOverride: closingOverrideSchema,
});
export type QuantityAdjustmentInput = z.input<typeof quantityAdjustmentSchema>;

const nrvWriteDownSchema = z.object({
  itemId: z.uuid("Choose an item"),
  date: z.string(),
  writeDownAmount: z.string().trim().min(1, "Write-down amount is required"),
  reason: z.string().trim().max(500).optional(),
  closingOverride: closingOverrideSchema,
});
export type NrvWriteDownInput = z.input<typeof nrvWriteDownSchema>;

async function resolveShrinkageAccount(tx: Tx, companyId: string): Promise<string> {
  const acc = await tx.account.findFirst({
    where: { companyId, OR: [{ detailTypeCode: "INVENTORY_WRITE_DOWN" }, { code: "5200" }] },
    select: { id: true },
  });
  if (!acc) throw validation("Inventory write-down / shrinkage account (5200) not found.");
  return acc.id;
}

/**
 * Physical stock count adjustment (IAS 2 stock discrepancy / shrinkage).
 */
export async function createStockCountAdjustment(actor: Actor, input: QuantityAdjustmentInput) {
  assertCan(actor, "sales.manage");
  const parsed = quantityAdjustmentSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parsed.data;
  const date = isoDate(data.date, "date");
  const physicalCount = parseAmount(data.physicalCount, { maxDecimals: 4, label: "Physical count" });

  if (physicalCount.lt(0)) {
    throw validation("Physical count cannot be negative.");
  }

  return withCompany(actor.companyId, async (tx) => {
    const item = await tx.item.findFirst({
      where: { id: data.itemId, companyId: actor.companyId, type: "INVENTORY" },
    });
    if (!item) throw validation("Inventory item not found.");

    const state = await getItemStockState(tx, actor.companyId, item.id);
    const diff = physicalCount.minus(state.quantityOnHand);

    if (diff.isZero()) {
      throw validation("Physical count equals current on-hand stock. No adjustment needed.");
    }

    const { assetAccountId } = await resolveInventoryAccounts(tx, actor.companyId, {
      assetAccountId: item.assetAccountId,
      cogsAccountId: item.cogsAccountId,
    });
    const shrinkageAccountId = await resolveShrinkageAccount(tx, actor.companyId);

    const docNo = await nextDocNo(tx, actor.companyId, "INVENTORY_ADJUSTMENT");
    const adjustmentValue = diff.abs().times(state.averageCost).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

    const doc = await tx.document.create({
      data: {
        companyId: actor.companyId,
        type: "INVENTORY_ADJUSTMENT",
        docNo,
        docDate: parseISODate(date),
        currency: "BDT",
        total: adjustmentValue,
        memo: data.reason || `Stock count adjustment: counted ${physicalCount.toFixed(2)} (book: ${state.quantityOnHand.toFixed(2)})`,
        createdBy: actor.userId,
      },
    });

    let posting: PostingLine[];
    if (diff.lt(0)) {
      // Shrinkage/loss: Dr 5200 (Expense), Cr 1300 (Asset)
      posting = [
        { accountId: shrinkageAccountId, debit: adjustmentValue, description: `Inventory shrinkage: ${item.name}` },
        { accountId: assetAccountId, credit: adjustmentValue, description: `Stock adjustment: ${item.name}` },
      ];

      await recordOutgoingMovement(tx, {
        companyId: actor.companyId,
        itemId: item.id,
        documentId: doc.id,
        movementDate: date,
        movementType: "STOCK_ADJUSTMENT",
        quantity: diff.abs(),
      });
    } else {
      // Found stock: Dr 1300 (Asset), Cr 5200 (Expense reversal / Recovery)
      posting = [
        { accountId: assetAccountId, debit: adjustmentValue, description: `Stock count gain: ${item.name}` },
        { accountId: shrinkageAccountId, credit: adjustmentValue, description: `Inventory recovery: ${item.name}` },
      ];

      await recordIncomingMovement(tx, {
        companyId: actor.companyId,
        itemId: item.id,
        documentId: doc.id,
        movementDate: date,
        movementType: "STOCK_ADJUSTMENT",
        quantity: diff,
        unitCost: state.averageCost,
      });
    }

    const entry = await postTransaction(tx, {
      actor,
      source: { type: "INVENTORY_ADJUSTMENT", id: doc.id, version: 1 },
      date,
      memo: `Stock Adjustment ${docNo} – ${item.name} (${diff.gt(0) ? "+" : ""}${diff.toFixed(2)})`,
      lines: posting,
      closingOverride: data.closingOverride,
    });

    await tx.document.update({ where: { id: doc.id }, data: { currentJournalEntryId: entry.id } });

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "inventory.adjust",
      entityType: "document",
      entityId: doc.id,
      summary: `Stock adjustment ${docNo} for ${item.name}: adjusted by ${diff.toFixed(2)} to ${physicalCount.toFixed(2)} (ledger entry ${entry.entryNo})`,
      newValue: {
        docNo,
        item: item.name,
        previousCount: state.quantityOnHand.toFixed(2),
        adjustedCount: physicalCount.toFixed(2),
        value: adjustmentValue.toFixed(2),
      },
    });

    return { documentId: doc.id, docNo, entryNo: entry.entryNo, diff: diff.toFixed(2) };
  });
}

/**
 * Net Realisable Value (NRV) write-down under IAS 2 paragraph 28.
 * Reduces inventory carrying value without altering quantity on hand.
 */
export async function createNrvWriteDown(actor: Actor, input: NrvWriteDownInput) {
  assertCan(actor, "sales.manage");
  const parsed = nrvWriteDownSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parsed.data;
  const date = isoDate(data.date, "date");
  const writeDownAmount = parseAmount(data.writeDownAmount, { maxDecimals: 4, label: "Write-down amount" });

  if (writeDownAmount.lte(0)) {
    throw validation("Write-down amount must be greater than zero.");
  }

  return withCompany(actor.companyId, async (tx) => {
    const item = await tx.item.findFirst({
      where: { id: data.itemId, companyId: actor.companyId, type: "INVENTORY" },
    });
    if (!item) throw validation("Inventory item not found.");

    const state = await getItemStockState(tx, actor.companyId, item.id);

    if (state.quantityOnHand.lte(0)) {
      throw validation("Cannot write down inventory with zero or negative on-hand stock.");
    }
    if (writeDownAmount.gte(state.totalValue)) {
      throw validation("Write-down amount cannot exceed current inventory carrying value.");
    }

    const { assetAccountId } = await resolveInventoryAccounts(tx, actor.companyId, {
      assetAccountId: item.assetAccountId,
      cogsAccountId: item.cogsAccountId,
    });
    const shrinkageAccountId = await resolveShrinkageAccount(tx, actor.companyId);

    const docNo = await nextDocNo(tx, actor.companyId, "INVENTORY_ADJUSTMENT");
    const doc = await tx.document.create({
      data: {
        companyId: actor.companyId,
        type: "INVENTORY_ADJUSTMENT",
        docNo,
        docDate: parseISODate(date),
        currency: "BDT",
        total: writeDownAmount,
        memo: data.reason || `IAS 2 NRV write-down for ${item.name}`,
        createdBy: actor.userId,
      },
    });

    // Journal Entry: Dr 5200 (Inventory Write-down), Cr 1300 (Inventory Asset)
    const posting: PostingLine[] = [
      { accountId: shrinkageAccountId, debit: writeDownAmount, description: `NRV impairment: ${item.name}` },
      { accountId: assetAccountId, credit: writeDownAmount, description: `Inventory write-down: ${item.name}` },
    ];

    const entry = await postTransaction(tx, {
      actor,
      source: { type: "INVENTORY_ADJUSTMENT", id: doc.id, version: 1 },
      date,
      memo: `NRV Write-down ${docNo} – ${item.name} (${writeDownAmount.toFixed(2)})`,
      lines: posting,
      closingOverride: data.closingOverride,
    });

    await tx.document.update({ where: { id: doc.id }, data: { currentJournalEntryId: entry.id } });

    // Record movement in stock card: quantity = 0, reduced total value & unit cost
    const newTotalVal = state.totalValue.minus(writeDownAmount);
    const newAvgCost = newTotalVal.dividedBy(state.quantityOnHand).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

    await tx.inventoryMovement.create({
      data: {
        companyId: actor.companyId,
        itemId: item.id,
        documentId: doc.id,
        movementDate: parseISODate(date),
        movementType: "NRV_WRITE_DOWN",
        quantity: new Decimal(0),
        unitCost: new Decimal(0),
        totalCost: writeDownAmount,
        quantityOnHandAfter: state.quantityOnHand,
        averageCostAfter: newAvgCost,
        totalValueAfter: newTotalVal,
      },
    });

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "inventory.nrv_writedown",
      entityType: "document",
      entityId: doc.id,
      summary: `IAS 2 NRV write-down of ${writeDownAmount.toFixed(2)} for ${item.name} (ledger entry ${entry.entryNo})`,
      newValue: {
        docNo,
        item: item.name,
        quantity: state.quantityOnHand.toFixed(2),
        previousValue: state.totalValue.toFixed(2),
        newValue: newTotalVal.toFixed(2),
        newAverageCost: newAvgCost.toFixed(2),
      },
    });

    return { documentId: doc.id, docNo, entryNo: entry.entryNo, writeDownAmount: writeDownAmount.toFixed(2) };
  });
}
