import { withCompany } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { Decimal } from "@/ledger/money";
import { getItemStockState } from "@/modules/inventory/valuation";

export interface InventoryValuationRow {
  itemId: string;
  name: string;
  sku: string | null;
  unit: string | null;
  costingMethod: string;
  assetAccountCode: string;
  assetAccountName: string;
  quantityOnHand: string;
  averageCost: string;
  totalValuation: string;
}

export interface InventoryValuationReport {
  rows: InventoryValuationRow[];
  totalSubledgerValuation: string;
  generalLedgerAssetBalance: string;
  variance: string;
  isReconciled: boolean;
}

export async function getInventoryValuationSummary(
  actor: Actor,
  asOfDate?: string,
): Promise<InventoryValuationReport> {
  assertCan(actor, "reports.view");

  return withCompany(actor.companyId, async (tx) => {
    const items = await tx.item.findMany({
      where: { companyId: actor.companyId, type: "INVENTORY" },
      include: {
        assetAccount: { select: { code: true, name: true } },
      },
      orderBy: { name: "asc" },
    });

    const rows: InventoryValuationRow[] = [];
    let subledgerTotal = new Decimal(0);

    for (const item of items) {
      const state = await getItemStockState(tx, actor.companyId, item.id);
      subledgerTotal = subledgerTotal.plus(state.totalValue);

      rows.push({
        itemId: item.id,
        name: item.name,
        sku: item.sku,
        unit: item.unit,
        costingMethod: item.costingMethod,
        assetAccountCode: item.assetAccount?.code ?? "1300",
        assetAccountName: item.assetAccount?.name ?? "Inventory",
        quantityOnHand: state.quantityOnHand.toFixed(2),
        averageCost: state.averageCost.toFixed(2),
        totalValuation: state.totalValue.toFixed(2),
      });
    }

    // Query General Ledger balance for Inventory Asset accounts (Debits - Credits)
    const glLines = await tx.journalLine.findMany({
      where: {
        entry: {
          companyId: actor.companyId,
          ...(asOfDate ? { entryDate: { lte: new Date(asOfDate) } } : {}),
        },
        account: {
          OR: [{ systemRole: "INVENTORY" }, { code: "1300" }],
        },
      },
      select: {
        debit: true,
        credit: true,
      },
    });

    const glBalance = glLines.reduce(
      (acc, l) => acc.plus(new Decimal(l.debit.toString())).minus(new Decimal(l.credit.toString())),
      new Decimal(0),
    );

    const variance = subledgerTotal.minus(glBalance);
    const isReconciled = variance.abs().lessThan(0.01);

    return {
      rows,
      totalSubledgerValuation: subledgerTotal.toFixed(2),
      generalLedgerAssetBalance: glBalance.toFixed(2),
      variance: variance.toFixed(2),
      isReconciled,
    };
  });
}
