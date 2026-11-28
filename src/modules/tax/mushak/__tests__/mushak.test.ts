import { describe, expect, it } from "vitest";
import { Decimal } from "@prisma/client/runtime/client";
import { makeCompany, ownerDb, accountIds } from "../../../../../tests/helpers/fixtures";
import { setFeature } from "@/modules/features/service";
import { createTaxCode, addTaxRate } from "../../codes";
import { createCustomer } from "@/modules/sales/customers";
import { createVendor } from "@/modules/purchases/vendors";
import { createSalesDocument } from "@/modules/sales/documents";
import { createPurchaseDocument } from "@/modules/purchases/documents";
import {
  getMushak63Invoice,
  getMushak61PurchaseRegister,
  getMushak62SalesRegister,
} from "../service";
import { computeMushak91Return } from "../m91-engine";

describe("Statutory Mushak Forms & Return Engine", () => {
  it("generates Mushak 6.3, 6.1, 6.2 and Mushak 9.1 return", async () => {
    const { actor } = await makeCompany({ pack: "BD" });
    const acc = await accountIds(actor.companyId);

    // Enable VAT feature
    await setFeature(actor, "VAT", true, "2026-01-01");

    // Standard 15% VAT
    const taxCode = await createTaxCode(actor, {
      code: "VAT15",
      name: "Standard VAT 15%",
      kind: "STANDARD",
      scope: "BOTH",
    });
    await addTaxRate(actor, taxCode.id, {
      component: "VAT",
      basis: "PERCENT",
      rate: "15",
      effectiveFrom: "2026-01-01",
    });

    const customer = await createCustomer(actor, {
      name: "Bengal Trading House",
      bin: "1234567890123",
      billingAddress: "Motijheel, Dhaka",
    });
    const vendor = await createVendor(actor, {
      name: "Global Raw Material Ltd",
      bin: "9876543210987",
      address: "Chittagong",
    });

    const item = await ownerDb.item.create({
      data: {
        companyId: actor.companyId,
        type: "SERVICE",
        name: "Industrial finished goods",
        sku: "FG-001",
        salesPrice: new Decimal(10000),
        incomeAccountId: acc["4000"],
      },
    });

    // 1. Sales Invoice
    const invoice = await createSalesDocument(actor, "INVOICE", {
      customerId: customer.id,
      date: "2026-11-12",
      priceMode: "EXCLUSIVE",
      referenceNo: "TRUCK-DHAKA-101",
      lines: [
        {
          itemId: item.id,
          quantity: "2",
          unitPrice: "10000.00",
          taxCodeId: taxCode.id,
          description: "Industrial finished goods",
        },
      ],
    });

    // 2. Purchase Bill
    await createPurchaseDocument(actor, "BILL", {
      vendorId: vendor.id,
      date: "2026-11-08",
      priceMode: "EXCLUSIVE",
      lines: [
        {
          accountId: acc["6120"],
          amount: "8000.00",
          taxCodeId: taxCode.id,
          rebatable: true,
          description: "Chemical raw materials",
        },
      ],
    });

    // 3. Test Mushak 6.3 Tax Invoice Generator
    const m63 = await getMushak63Invoice(actor, invoice.documentId);
    expect(m63.company.name).toBeDefined();
    expect(m63.buyer.name).toBe("Bengal Trading House");
    expect(m63.buyer.bin).toBe("1234567890123");
    expect(m63.invoice.docNo).toBe(invoice.docNo);
    expect(m63.invoice.vehicleTypeAndNo).toBe("TRUCK-DHAKA-101");
    expect(m63.lines).toHaveLength(1);
    expect(m63.lines[0].vatRate).toBe("15%");
    expect(Number(m63.totals.net)).toBe(20000);
    expect(Number(m63.totals.vat)).toBe(3000);
    expect(Number(m63.totals.grandTotal)).toBe(23000);

    // 4. Test Mushak 6.1 Purchase Register
    const m61 = await getMushak61PurchaseRegister(actor, { fromDate: "2026-11-01", toDate: "2026-11-30" });
    expect(m61.entries).toHaveLength(1);
    expect(m61.entries[0].vendorName).toBe("Global Raw Material Ltd");
    expect(Number(m61.totals.net)).toBe(8000);
    expect(Number(m61.totals.rebatableVat)).toBe(1200);

    // 5. Test Mushak 6.2 Sales Register
    const m62 = await getMushak62SalesRegister(actor, { fromDate: "2026-11-01", toDate: "2026-11-30" });
    expect(m62.entries).toHaveLength(1);
    expect(m62.entries[0].customerName).toBe("Bengal Trading House");
    expect(Number(m62.totals.net)).toBe(20000);
    expect(Number(m62.totals.vat)).toBe(3000);

    // 6. Test Mushak 9.1 Monthly VAT Return Engine
    const m91 = await computeMushak91Return(actor, "2026-11");
    expect(m91.taxPeriod).toBe("2026-11");
    expect(m91.taxpayer.name).toBeDefined();
    // Part 3 Standard Supplies: Net 20,000, VAT 3,000
    expect(Number(m91.parts.part3_supplies.standardRate.value)).toBe(20000);
    expect(Number(m91.parts.part3_supplies.standardRate.vat)).toBe(3000);
    // Part 5 Standard Purchases: Net 8,000, VAT 1,200
    expect(Number(m91.parts.part5_purchases.standardRate.value)).toBe(8000);
    expect(Number(m91.parts.part5_purchases.total.rebatableVat)).toBe(1200);
    // Part 8 Net Tax Payable: 3,000 - 1,200 = 1,800
    expect(Number(m91.parts.part8_netTaxPayable.netVatPayable)).toBe(1800);
    // Drill-down transaction counts
    expect(m91.transactions.salesInvoices).toHaveLength(1);
    expect(m91.transactions.purchaseBills).toHaveLength(1);
  });
});
