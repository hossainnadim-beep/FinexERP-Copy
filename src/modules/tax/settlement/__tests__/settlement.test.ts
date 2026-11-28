import { describe, expect, it } from "vitest";
import { Decimal } from "@prisma/client/runtime/client";
import { makeCompany, ownerDb, accountIds } from "../../../../../tests/helpers/fixtures";
import { setFeature } from "@/modules/features/service";
import { createTaxCode, addTaxRate } from "../../codes";
import { createCustomer } from "@/modules/sales/customers";
import { createVendor } from "@/modules/purchases/vendors";
import { createSalesDocument } from "@/modules/sales/documents";
import { createPurchaseDocument } from "@/modules/purchases/documents";
import { createChallan } from "../../challans/service";
import {
  calculatePeriodSettlement,
  saveDraftSettlement,
  finalizePeriodSettlement,
  listSettlements,
} from "../service";

describe("VAT Period Settlement Engine", () => {
  it("computes net VAT payable, saves draft, and finalizes settlement journal", async () => {
    const { actor } = await makeCompany({ pack: "BD" });
    const acc = await accountIds(actor.companyId);

    // Enable VAT feature
    await setFeature(actor, "VAT", true, "2026-01-01");

    // Create a 15% Standard VAT tax code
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

    // Create customer and sales invoice
    const customer = await createCustomer(actor, { name: "Dhaka Buyer Ltd", bin: "1234567890123" });

    // Create item
    const item = await ownerDb.item.create({
      data: {
        companyId: actor.companyId,
        type: "SERVICE",
        name: "Consulting Service",
        salesPrice: new Decimal(10000),
        incomeAccountId: acc["4000"],
      },
    });

    // Post invoice: 10,000 + 15% VAT = 11,500 total, Output VAT = 1,500
    await createSalesDocument(actor, "INVOICE", {
      customerId: customer.id,
      date: "2026-11-05",
      priceMode: "EXCLUSIVE",
      lines: [
        {
          itemId: item.id,
          quantity: "1",
          unitPrice: "10000.00",
          taxCodeId: taxCode.id,
        },
      ],
    });

    // Create vendor and purchase bill
    const vendor = await createVendor(actor, { name: "Supplier Corp", bin: "9876543210987" });

    // Post bill: 4,000 + 15% VAT = 4,600 total, Input Rebatable VAT = 600
    await createPurchaseDocument(actor, "BILL", {
      vendorId: vendor.id,
      date: "2026-11-10",
      priceMode: "EXCLUSIVE",
      lines: [
        {
          accountId: acc["6120"],
          amount: "4000.00",
          taxCodeId: taxCode.id,
          rebatable: true,
        },
      ],
    });

    // Calculate period settlement for 2026-11
    // Output VAT = 1,500.00, Input VAT Rebate = 600.00
    // Net VAT Payable = 900.00
    const summary = await calculatePeriodSettlement(actor, "2026-11");
    expect(Number(summary.outputVat)).toBeCloseTo(1500.0, 1);
    expect(Number(summary.inputRebatableVat)).toBeCloseTo(600.0, 1);
    expect(Number(summary.netVatPayable)).toBeCloseTo(900.0, 1);
    expect(Number(summary.closingTaxCredit)).toBe(0);

    // Save draft settlement
    const draft = await saveDraftSettlement(actor, "2026-11", "Initial draft calculation");
    expect(draft.status).toBe("DRAFT");
    expect(Number(draft.netVatPayable)).toBeCloseTo(900.0, 1);

    // Deposit treasury challan covering the net VAT payable
    await createChallan(actor, {
      challanNo: "TR-2026-11-8888",
      challanDate: "2026-11-20",
      bankName: "Sonali Bank PLC",
      economicCode: "1/1133/0010/0311",
      taxType: "VAT",
      taxPeriod: "2026-11",
      amount: "900.00",
    });

    // Finalize period settlement: posts settlement journal to ledger
    const finalized = await finalizePeriodSettlement(actor, "2026-11", "Fully deposited via challan");
    expect(finalized.status).toBe("SETTLED");
    expect(finalized.journalEntryId).toBeDefined();

    // Verify settlement in historical list
    const history = await listSettlements(actor);
    expect(history.length).toBeGreaterThanOrEqual(1);
    const settledRecord = history.find((h) => h.taxPeriod === "2026-11");
    expect(settledRecord).toBeDefined();
    expect(settledRecord?.status).toBe("SETTLED");
  });
});
