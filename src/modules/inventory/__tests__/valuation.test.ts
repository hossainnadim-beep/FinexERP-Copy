import { describe, expect, it, beforeAll } from "vitest";
import { Decimal } from "@/ledger/money";
import { withCompany } from "@/lib/db";
import {
  calculateIncomingStock,
  getItemStockState,
  recordIncomingMovement,
  recordOutgoingMovement,
} from "../valuation";
import { makeCompany, ownerDb } from "../../../../tests/helpers/fixtures";
import type { Actor } from "@/lib/rbac";

describe("IAS 2 Inventory Valuation Engine", () => {
  it("calculates moving weighted average incoming cost correctly", () => {
    // 1. Initial receipt: 10 units @ 100
    const step1 = calculateIncomingStock({
      currentQty: new Decimal(0),
      currentAvgCost: new Decimal(0),
      incomingQty: new Decimal(10),
      incomingUnitCost: new Decimal(100),
    });
    expect(step1.newQty.toFixed(2)).toBe("10.00");
    expect(step1.newAvgCost.toFixed(2)).toBe("100.00");
    expect(step1.newTotalVal.toFixed(2)).toBe("1000.00");

    // 2. Second receipt: 10 units @ 150 -> (1000 + 1500) / 20 = 125
    const step2 = calculateIncomingStock({
      currentQty: step1.newQty,
      currentAvgCost: step1.newAvgCost,
      incomingQty: new Decimal(10),
      incomingUnitCost: new Decimal(150),
    });
    expect(step2.newQty.toFixed(2)).toBe("20.00");
    expect(step2.newAvgCost.toFixed(2)).toBe("125.00");
    expect(step2.newTotalVal.toFixed(2)).toBe("2500.00");

    // 3. Third receipt: 5 units @ 200 -> (2500 + 1000) / 25 = 140
    const step3 = calculateIncomingStock({
      currentQty: step2.newQty,
      currentAvgCost: step2.newAvgCost,
      incomingQty: new Decimal(5),
      incomingUnitCost: new Decimal(200),
    });
    expect(step3.newQty.toFixed(2)).toBe("25.00");
    expect(step3.newAvgCost.toFixed(2)).toBe("140.00");
    expect(step3.newTotalVal.toFixed(2)).toBe("3500.00");
  });

  describe("Database Stock Card & Movement Posting", () => {
    let actor: Actor;
    let companyId: string;
    let incomeAccId: string;
    let assetAccId: string;
    let cogsAccId: string;

    beforeAll(async () => {
      const c = await makeCompany();
      actor = c.actor;
      companyId = c.company.id;

      const inc = await ownerDb.account.findFirstOrThrow({ where: { companyId, code: "4000" } });
      const ast = await ownerDb.account.findFirstOrThrow({ where: { companyId, code: "1300" } });
      const cgs = await ownerDb.account.findFirstOrThrow({ where: { companyId, code: "5000" } });
      incomeAccId = inc.id;
      assetAccId = ast.id;
      cogsAccId = cgs.id;
    });

    it("tracks Weighted Average inventory movements and running balances", async () => {
      await withCompany(companyId, async (tx) => {
        // Create an inventory item
        const item = await tx.item.create({
          data: {
            companyId,
            type: "INVENTORY",
            name: "Steel Rods",
            costingMethod: "WEIGHTED_AVERAGE",
            incomeAccountId: incomeAccId,
            assetAccountId: assetAccId,
            cogsAccountId: cogsAccId,
            trackInventory: true,
          },
        });

        // Create a dummy document for movement linkage
        const doc = await tx.document.create({
          data: {
            companyId,
            type: "BILL",
            docNo: "TEST-WA-01",
            docDate: new Date("2026-06-01"),
            currency: "BDT",
            total: new Decimal(1000),
            createdBy: actor.userId,
          },
        });

        // 1. First receipt: 10 units @ 100
        const m1 = await recordIncomingMovement(tx, {
          companyId,
          itemId: item.id,
          documentId: doc.id,
          movementDate: "2026-06-01",
          movementType: "PURCHASE_RECEIPT",
          quantity: new Decimal(10),
          unitCost: new Decimal(100),
        });
        expect(m1.quantityOnHandAfter.toFixed(2)).toBe("10.00");
        expect(m1.averageCostAfter.toFixed(2)).toBe("100.00");
        expect(m1.totalValueAfter.toFixed(2)).toBe("1000.00");

        // 2. Second receipt: 10 units @ 150 -> avg cost becomes 125
        const m2 = await recordIncomingMovement(tx, {
          companyId,
          itemId: item.id,
          documentId: doc.id,
          movementDate: "2026-06-02",
          movementType: "PURCHASE_RECEIPT",
          quantity: new Decimal(10),
          unitCost: new Decimal(150),
        });
        expect(m2.quantityOnHandAfter.toFixed(2)).toBe("20.00");
        expect(m2.averageCostAfter.toFixed(2)).toBe("125.00");
        expect(m2.totalValueAfter.toFixed(2)).toBe("2500.00");

        // 3. Outgoing dispatch: 5 units
        const out = await recordOutgoingMovement(tx, {
          companyId,
          itemId: item.id,
          documentId: doc.id,
          movementDate: "2026-06-03",
          movementType: "SALES_DISPATCH",
          quantity: new Decimal(5),
        });
        expect(out.unitCost.toFixed(2)).toBe("125.00");
        expect(out.totalCost.toFixed(2)).toBe("625.00");
        expect(out.movement.quantityOnHandAfter.toFixed(2)).toBe("15.00");
        expect(out.movement.averageCostAfter.toFixed(2)).toBe("125.00");
        expect(out.movement.totalValueAfter.toFixed(2)).toBe("1875.00");

        // Stock state check
        const finalState = await getItemStockState(tx, companyId, item.id);
        expect(finalState.quantityOnHand.toFixed(2)).toBe("15.00");
        expect(finalState.averageCost.toFixed(2)).toBe("125.00");
        expect(finalState.totalValue.toFixed(2)).toBe("1875.00");
      });
    });

    it("depletes layers in FIFO order and computes layered COGS", async () => {
      await withCompany(companyId, async (tx) => {
        // Create a FIFO item
        const item = await tx.item.create({
          data: {
            companyId,
            type: "INVENTORY",
            name: "Copper Wire",
            costingMethod: "FIFO",
            incomeAccountId: incomeAccId,
            assetAccountId: assetAccId,
            cogsAccountId: cogsAccId,
            trackInventory: true,
          },
        });

        const doc = await tx.document.create({
          data: {
            companyId,
            type: "BILL",
            docNo: "TEST-FIFO-01",
            docDate: new Date("2026-06-01"),
            currency: "BDT",
            total: new Decimal(2500),
            createdBy: actor.userId,
          },
        });

        // Layer 1: 10 @ 100 (total 1000)
        await recordIncomingMovement(tx, {
          companyId,
          itemId: item.id,
          documentId: doc.id,
          movementDate: "2026-06-01",
          movementType: "PURCHASE_RECEIPT",
          quantity: new Decimal(10),
          unitCost: new Decimal(100),
        });

        // Layer 2: 10 @ 150 (total 1500)
        await recordIncomingMovement(tx, {
          companyId,
          itemId: item.id,
          documentId: doc.id,
          movementDate: "2026-06-02",
          movementType: "PURCHASE_RECEIPT",
          quantity: new Decimal(10),
          unitCost: new Decimal(150),
        });

        // Dispatch 12 units:
        // FIFO depletes all 10 from Layer 1 @ 100 = 1000
        // + 2 from Layer 2 @ 150 = 300
        // Total COGS = 1300. Blended unit cost = 1300 / 12 = 108.3333
        const out = await recordOutgoingMovement(tx, {
          companyId,
          itemId: item.id,
          documentId: doc.id,
          movementDate: "2026-06-03",
          movementType: "SALES_DISPATCH",
          quantity: new Decimal(12),
        });

        expect(out.totalCost.toFixed(2)).toBe("1300.00");
        expect(out.movement.quantityOnHandAfter.toFixed(2)).toBe("8.00");
        // Remaining 8 units are all in Layer 2 @ 150 = 1200
        expect(out.movement.totalValueAfter.toFixed(2)).toBe("1200.00");

        // Verify remaining layers in DB
        const layers = await tx.inventoryLayer.findMany({
          where: { companyId, itemId: item.id },
          orderBy: { layerDate: "asc" },
        });
        expect(layers).toHaveLength(2);
        expect(layers[0].remainingQuantity.toFixed(2)).toBe("0.00");
        expect(layers[1].remainingQuantity.toFixed(2)).toBe("8.00");
      });
    });
  });
});
