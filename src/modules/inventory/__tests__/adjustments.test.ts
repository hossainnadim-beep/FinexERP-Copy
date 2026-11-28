import { describe, expect, it, beforeAll } from "vitest";
import { makeCompany, ownerDb } from "../../../../tests/helpers/fixtures";
import type { Actor } from "@/lib/rbac";
import { createPurchaseDocument } from "@/modules/purchases/documents";
import { createStockCountAdjustment, createNrvWriteDown } from "../adjustments";
import { getItemStockState } from "../valuation";
import { getItemStockCard } from "../service";

describe("IAS 2 Inventory Adjustments & NRV Write-downs", () => {
  let actor: Actor;
  let companyId: string;
  let vendorId: string;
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

    const v = await ownerDb.vendor.create({
      data: { companyId, name: "Wholesale Supplies Ltd" },
    });
    vendorId = v.id;
  });

  it("handles physical count shrinkage and count gain with proper journal entries", async () => {
    // 1. Create item and purchase 50 units @ 100 = 5000
    const item = await ownerDb.item.create({
      data: {
        companyId,
        type: "INVENTORY",
        name: "Ceramic Floor Tiles",
        costingMethod: "WEIGHTED_AVERAGE",
        incomeAccountId: incomeAccId,
        assetAccountId: assetAccId,
        cogsAccountId: cogsAccId,
        trackInventory: true,
      },
    });

    await createPurchaseDocument(actor, "BILL", {
      vendorId,
      date: "2026-06-01",
      lines: [{ itemId: item.id, quantity: "50", unitPrice: "100", amount: "5000" }],
    });

    // 2. Physical recount discovers 45 units (5 damaged/broken tiles)
    const shrinkAdj = await createStockCountAdjustment(actor, {
      itemId: item.id,
      date: "2026-06-10",
      physicalCount: "45",
      reason: "Broken in transit during warehouse rearrangement",
    });

    // Verify journal: Dr 5200 (500), Cr 1300 (500)
    const shrinkLines = await ownerDb.journalLine.findMany({
      where: { entry: { sourceId: shrinkAdj.documentId } },
      include: { account: true },
    });
    const writeDownLine = shrinkLines.find((l) => l.account.code === "5200");
    const assetLine = shrinkLines.find((l) => l.account.code === "1300");
    expect(writeDownLine?.debit.toFixed(2)).toBe("500.00");
    expect(assetLine?.credit.toFixed(2)).toBe("500.00");

    // Stock check: 45 units on hand @ 100 = 4,500
    const stockAfterShrink = await getItemStockState(ownerDb, companyId, item.id);
    expect(stockAfterShrink.quantityOnHand.toFixed(2)).toBe("45.00");
    expect(stockAfterShrink.totalValue.toFixed(2)).toBe("4500.00");

    // 3. Subsequent recount finds 2 missing boxes: recount 47
    const gainAdj = await createStockCountAdjustment(actor, {
      itemId: item.id,
      date: "2026-06-15",
      physicalCount: "47",
      reason: "Found misplaced boxes in aisle 4",
    });

    // Verify journal: Dr 1300 (200), Cr 5200 (200)
    const gainLines = await ownerDb.journalLine.findMany({
      where: { entry: { sourceId: gainAdj.documentId } },
      include: { account: true },
    });
    const gainAssetLine = gainLines.find((l) => l.account.code === "1300");
    const gainWriteDownLine = gainLines.find((l) => l.account.code === "5200");
    expect(gainAssetLine?.debit.toFixed(2)).toBe("200.00");
    expect(gainWriteDownLine?.credit.toFixed(2)).toBe("200.00");

    // Stock check: 47 units on hand @ 100 = 4,700
    const stockAfterGain = await getItemStockState(ownerDb, companyId, item.id);
    expect(stockAfterGain.quantityOnHand.toFixed(2)).toBe("47.00");
    expect(stockAfterGain.totalValue.toFixed(2)).toBe("4700.00");
  });

  it("handles IAS 2 Net Realisable Value (NRV) write-down without changing quantity", async () => {
    // 1. Create item and purchase 20 units @ 200 = 4000
    const item = await ownerDb.item.create({
      data: {
        companyId,
        type: "INVENTORY",
        name: "Vintage Paint Tins",
        costingMethod: "WEIGHTED_AVERAGE",
        incomeAccountId: incomeAccId,
        assetAccountId: assetAccId,
        cogsAccountId: cogsAccId,
        trackInventory: true,
      },
    });

    await createPurchaseDocument(actor, "BILL", {
      vendorId,
      date: "2026-06-01",
      lines: [{ itemId: item.id, quantity: "20", unitPrice: "200", amount: "4000" }],
    });

    // 2. Market price drops; write down 1,000 to bring carrying value to 3,000 (NRV 150/unit)
    const nrvAdj = await createNrvWriteDown(actor, {
      itemId: item.id,
      date: "2026-06-20",
      writeDownAmount: "1000",
      reason: "IAS 2 lower of cost and net realisable value test",
    });

    // Verify journal: Dr 5200 (1000), Cr 1300 (1000)
    const nrvLines = await ownerDb.journalLine.findMany({
      where: { entry: { sourceId: nrvAdj.documentId } },
      include: { account: true },
    });
    const writeDownLine = nrvLines.find((l) => l.account.code === "5200");
    const assetLine = nrvLines.find((l) => l.account.code === "1300");
    expect(writeDownLine?.debit.toFixed(2)).toBe("1000.00");
    expect(assetLine?.credit.toFixed(2)).toBe("1000.00");

    // Stock state: quantity remains EXACTLY 20, value becomes 3000, average cost becomes 150
    const stock = await getItemStockState(ownerDb, companyId, item.id);
    expect(stock.quantityOnHand.toFixed(2)).toBe("20.00");
    expect(stock.totalValue.toFixed(2)).toBe("3000.00");
    expect(stock.averageCost.toFixed(2)).toBe("150.00");

    // Check stock card shows NRV_WRITE_DOWN movement with quantity = 0
    const card = await getItemStockCard(actor, item.id);
    expect(card.movements).toHaveLength(2);
    expect(card.movements[1].movementType).toBe("NRV_WRITE_DOWN");
    expect(card.movements[1].quantity).toBe("0.00");
    expect(card.movements[1].totalValueAfter).toBe("3000.00");
    expect(card.movements[1].averageCostAfter).toBe("150.00");
  });
});
