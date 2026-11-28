import { describe, expect, it, beforeAll } from "vitest";
import { makeCompany, ownerDb } from "../../../../tests/helpers/fixtures";
import type { Actor } from "@/lib/rbac";
import { createPurchaseDocument, voidPurchaseDocument } from "@/modules/purchases/documents";
import { createSalesDocument, voidSalesDocument } from "@/modules/sales/documents";
import { getItemStockState } from "../valuation";
import { getItemStockCard, listInventoryItems } from "../service";

describe("IAS 2 Perpetual Inventory Postings & Stock Cards", () => {
  let actor: Actor;
  let companyId: string;
  let vendorId: string;
  let customerId: string;
  let incomeAccId: string;
  let assetAccId: string;
  let cogsAccId: string;
  let apAccId: string;
  let arAccId: string;

  beforeAll(async () => {
    const c = await makeCompany();
    actor = c.actor;
    companyId = c.company.id;

    // Accounts
    const inc = await ownerDb.account.findFirstOrThrow({ where: { companyId, code: "4000" } });
    const ast = await ownerDb.account.findFirstOrThrow({ where: { companyId, code: "1300" } });
    const cgs = await ownerDb.account.findFirstOrThrow({ where: { companyId, code: "5000" } });
    const ap = await ownerDb.account.findFirstOrThrow({ where: { companyId, code: "2000" } });
    const ar = await ownerDb.account.findFirstOrThrow({ where: { companyId, code: "1200" } });

    incomeAccId = inc.id;
    assetAccId = ast.id;
    cogsAccId = cgs.id;
    apAccId = ap.id;
    arAccId = ar.id;

    // Vendor and Customer
    const v = await ownerDb.vendor.create({
      data: { companyId, name: "Acme Industrial Suppliers" },
    });
    vendorId = v.id;

    const cust = await ownerDb.customer.create({
      data: { companyId, name: "Global Builders Ltd" },
    });
    customerId = cust.id;
  });

  it("completes full perpetual lifecycle: Purchase -> Sale (Auto-COGS) -> Return -> Void", async () => {
    // 1. Create tracked inventory item
    const item = await ownerDb.item.create({
      data: {
        companyId,
        type: "INVENTORY",
        name: "Industrial Cement 50kg",
        costingMethod: "WEIGHTED_AVERAGE",
        incomeAccountId: incomeAccId,
        assetAccountId: assetAccId,
        cogsAccountId: cogsAccId,
        salesPrice: 500,
        purchaseCost: 350,
        reorderPoint: 20,
        unit: "bag",
        trackInventory: true,
      },
    });

    // Initial stock check
    const initStock = await getItemStockState(ownerDb, companyId, item.id);
    expect(initStock.quantityOnHand.toFixed(2)).toBe("0.00");

    // 2. Purchase Bill: Receive 100 bags @ 300 = 30,000
    const bill = await createPurchaseDocument(actor, "BILL", {
      vendorId,
      date: "2026-06-01",
      lines: [
        {
          itemId: item.id,
          quantity: "100",
          unitPrice: "300",
          amount: "30000",
        },
      ],
    });

    // Check Bill journal entry: Dr 1300 (30,000), Cr 2000 (30,000)
    const billLines = await ownerDb.journalLine.findMany({
      where: { entry: { sourceId: bill.documentId } },
      include: { account: true },
    });
    expect(billLines).toHaveLength(2);
    const billAssetLine = billLines.find((l) => l.account.code === "1300");
    const billApLine = billLines.find((l) => l.account.code === "2000");
    expect(billAssetLine?.debit.toFixed(2)).toBe("30000.00");
    expect(billApLine?.credit.toFixed(2)).toBe("30000.00");

    // Stock after bill
    const stockAfterBill = await getItemStockState(ownerDb, companyId, item.id);
    expect(stockAfterBill.quantityOnHand.toFixed(2)).toBe("100.00");
    expect(stockAfterBill.averageCost.toFixed(2)).toBe("300.00");
    expect(stockAfterBill.totalValue.toFixed(2)).toBe("30000.00");

    // 3. Customer Invoice: Sell 40 bags @ 500 = 20,000
    // Auto-COGS: 40 * 300 = 12,000
    // Journal Entry should have 4 lines:
    // Dr 1200 AR (20,000), Cr 4000 Sales (20,000), Dr 5000 COGS (12,000), Cr 1300 Inventory (12,000)
    const inv = await createSalesDocument(actor, "INVOICE", {
      customerId,
      date: "2026-06-05",
      lines: [
        {
          itemId: item.id,
          quantity: "40",
          unitPrice: "500",
        },
      ],
    });

    const invLines = await ownerDb.journalLine.findMany({
      where: { entry: { sourceId: inv.documentId } },
      include: { account: true },
    });
    expect(invLines).toHaveLength(4);

    const invArLine = invLines.find((l) => l.account.code === "1200");
    const invRevLine = invLines.find((l) => l.account.code === "4000");
    const invCogsLine = invLines.find((l) => l.account.code === "5000");
    const invAssetLine = invLines.find((l) => l.account.code === "1300");

    expect(invArLine?.debit.toFixed(2)).toBe("20000.00");
    expect(invRevLine?.credit.toFixed(2)).toBe("20000.00");
    expect(invCogsLine?.debit.toFixed(2)).toBe("12000.00");
    expect(invAssetLine?.credit.toFixed(2)).toBe("12000.00");

    // Stock after invoice: 100 - 40 = 60 bags on hand
    const stockAfterInv = await getItemStockState(ownerDb, companyId, item.id);
    expect(stockAfterInv.quantityOnHand.toFixed(2)).toBe("60.00");
    expect(stockAfterInv.totalValue.toFixed(2)).toBe("18000.00");

    // 4. Customer Return (Credit Note): Customer returns 5 bags
    // Reverses revenue (5 * 500 = 2,500) AND restocks inventory (5 * 300 = 1,500)
    const cn = await createSalesDocument(actor, "CREDIT_NOTE", {
      customerId,
      date: "2026-06-08",
      lines: [
        {
          itemId: item.id,
          quantity: "5",
          unitPrice: "500",
        },
      ],
    });

    const cnLines = await ownerDb.journalLine.findMany({
      where: { entry: { sourceId: cn.documentId } },
      include: { account: true },
    });
    expect(cnLines).toHaveLength(4);

    const cnArLine = cnLines.find((l) => l.account.code === "1200");
    const cnRevLine = cnLines.find((l) => l.account.code === "4000");
    const cnCogsLine = cnLines.find((l) => l.account.code === "5000");
    const cnAssetLine = cnLines.find((l) => l.account.code === "1300");

    expect(cnArLine?.credit.toFixed(2)).toBe("2500.00");
    expect(cnRevLine?.debit.toFixed(2)).toBe("2500.00");
    expect(cnAssetLine?.debit.toFixed(2)).toBe("1500.00");
    expect(cnCogsLine?.credit.toFixed(2)).toBe("1500.00");

    // Stock after return: 60 + 5 = 65 bags on hand
    const stockAfterCn = await getItemStockState(ownerDb, companyId, item.id);
    expect(stockAfterCn.quantityOnHand.toFixed(2)).toBe("65.00");
    expect(stockAfterCn.totalValue.toFixed(2)).toBe("19500.00");

    // 5. Check stock card movement history
    const card = await getItemStockCard(actor, item.id);
    expect(card.movements).toHaveLength(3);
    expect(card.movements[0].movementType).toBe("PURCHASE_RECEIPT");
    expect(card.movements[0].quantity).toBe("100.00");
    expect(card.movements[1].movementType).toBe("SALES_DISPATCH");
    expect(card.movements[1].quantity).toBe("-40.00");
    expect(card.movements[2].movementType).toBe("CUSTOMER_RETURN");
    expect(card.movements[2].quantity).toBe("5.00");

    // 6. Void the sales invoice: inventory is restored
    await voidSalesDocument(actor, "INVOICE", inv.documentId);
    const stockAfterVoid = await getItemStockState(ownerDb, companyId, item.id);
    // 65 + 40 = 105 bags
    expect(stockAfterVoid.quantityOnHand.toFixed(2)).toBe("105.00");

    // 7. Test summary listing & reorder alerts
    const list = await listInventoryItems(actor);
    const cement = list.find((i) => i.id === item.id);
    expect(cement).toBeDefined();
    expect(cement?.isLowStock).toBe(false); // 105 > 20
  });

  it("handles Vendor Credit (Vendor Return) perpetual reduction", async () => {
    const item = await ownerDb.item.create({
      data: {
        companyId,
        type: "INVENTORY",
        name: "PVC Pipes 20mm",
        costingMethod: "WEIGHTED_AVERAGE",
        incomeAccountId: incomeAccId,
        assetAccountId: assetAccId,
        cogsAccountId: cogsAccId,
        trackInventory: true,
      },
    });

    // 1. Initial purchase: 50 units @ 100
    await createPurchaseDocument(actor, "BILL", {
      vendorId,
      date: "2026-06-01",
      lines: [{ itemId: item.id, quantity: "50", unitPrice: "100", amount: "5000" }],
    });

    // 2. Vendor return 10 units @ 100 = 1000
    const vc = await createPurchaseDocument(actor, "VENDOR_CREDIT", {
      vendorId,
      date: "2026-06-04",
      lines: [{ itemId: item.id, quantity: "10", unitPrice: "100", amount: "1000" }],
    });

    // Verify Vendor Credit journal entry: Dr 2000 AP (1000), Cr 1300 Inventory (1000)
    const vcLines = await ownerDb.journalLine.findMany({
      where: { entry: { sourceId: vc.documentId } },
      include: { account: true },
    });
    const vcApLine = vcLines.find((l) => l.account.code === "2000");
    const vcAssetLine = vcLines.find((l) => l.account.code === "1300");
    expect(vcApLine?.debit.toFixed(2)).toBe("1000.00");
    expect(vcAssetLine?.credit.toFixed(2)).toBe("1000.00");

    // Stock should be 50 - 10 = 40 units
    const stock = await getItemStockState(ownerDb, companyId, item.id);
    expect(stock.quantityOnHand.toFixed(2)).toBe("40.00");
  });
});
