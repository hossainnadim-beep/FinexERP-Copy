import { describe, expect, it, beforeAll } from "vitest";
import { makeCompany, accountIds, ownerDb } from "../../../../tests/helpers/fixtures";
import type { Actor } from "@/lib/rbac";
import { createCustomer } from "@/modules/sales/customers";
import { createVendor } from "@/modules/purchases/vendors";
import { createItem } from "@/modules/sales/items";
import { createSalesDocument } from "@/modules/sales/documents";
import { receivePayment } from "@/modules/sales/payments";
import { createPurchaseDocument } from "@/modules/purchases/documents";
import { payBills } from "@/modules/purchases/payments";
import { setExchangeRate } from "../rates";

async function getLinesForEntryNo(companyId: string, entryNo: number) {
  const entry = await ownerDb.journalEntry.findFirstOrThrow({
    where: { companyId, entryNo },
  });
  return ownerDb.journalLine.findMany({
    where: { journalEntryId: entry.id },
    orderBy: { lineNo: "asc" },
    include: { account: { select: { code: true } } },
  });
}

describe("Realized FX Gain and Loss on Settlement (IAS 21)", () => {
  let actor: Actor;
  let companyId: string;
  let acc: Record<string, string>;
  let usdCustomer: string;
  let usdVendor: string;
  let serviceItem: string;

  beforeAll(async () => {
    const c = await makeCompany();
    actor = c.actor;
    companyId = c.company.id;
    acc = await accountIds(companyId);

    // Create foreign customer and vendor with USD default currency
    const cust = await createCustomer(actor, { name: "Acme USA Inc", currency: "USD" });
    usdCustomer = cust.id;

    const vend = await createVendor(actor, { name: "Global Suppliers LLC", currency: "USD" });
    usdVendor = vend.id;

    const item = await createItem(actor, {
      type: "SERVICE",
      name: "Global Software Consulting",
      salesPrice: "100",
      incomeAccountId: acc["4100"],
    });
    serviceItem = item.id;

    // Set benchmark exchange rates:
    // 2026-06-01: 1 USD = 110 BDT
    // 2026-06-15: 1 USD = 115 BDT (Gain on AR settlement, Loss on AP settlement)
    // 2026-06-25: 1 USD = 105 BDT (Loss on AR settlement, Gain on AP settlement)
    await setExchangeRate(actor, { fromCurrency: "USD", toCurrency: "BDT", rateDate: "2026-06-01", rate: "110.00" });
    await setExchangeRate(actor, { fromCurrency: "USD", toCurrency: "BDT", rateDate: "2026-06-15", rate: "115.00" });
    await setExchangeRate(actor, { fromCurrency: "USD", toCurrency: "BDT", rateDate: "2026-06-25", rate: "105.00" });
  });

  it("calculates realized FX GAIN when customer settles foreign invoice after foreign currency appreciates", async () => {
    // 1. Invoiced $100 on 2026-06-01 at rate 110.00 -> 11,000 BDT
    const inv = await createSalesDocument(actor, "INVOICE", {
      customerId: usdCustomer,
      date: "2026-06-01",
      currency: "USD",
      lines: [{ itemId: serviceItem, quantity: "1", unitPrice: "100" }],
    });
    expect(inv.entryNo).toBeGreaterThan(0);

    const invLines = await getLinesForEntryNo(companyId, inv.entryNo!);
    // AR Dr $100 (11,000 BDT), Income Cr $100 (11,000 BDT)
    const arDebit = invLines.find((l) => l.accountId === acc["1200"]);
    expect(arDebit?.debit.toFixed(2)).toBe("100.00");
    expect(arDebit?.homeDebit.toFixed(2)).toBe("11000.00");

    // 2. Customer pays $100 on 2026-06-15 at rate 115.00 ($100 = 11,500 BDT)
    // Difference is +500 BDT (Gain!)
    const pmt = await receivePayment(actor, {
      customerId: usdCustomer,
      date: "2026-06-15",
      amount: "100",
      depositAccountId: acc["1100"],
      currency: "USD",
      applications: [{ invoiceId: inv.documentId, amount: "100" }],
    });
    expect(pmt.entryNo).toBeGreaterThan(0);

    const pmtLines = await getLinesForEntryNo(companyId, pmt.entryNo);
    // Lines:
    // Bank Dr $100 (homeDebit: 11,500)
    // AR Cr $100 (homeCredit: 11,500)
    // AR home-only Dr 500 (to balance net AR in BDT: 11,000 - 11,500 + 500 = 0)
    // FX Gain (8100) home-only Cr 500
    const bankLine = pmtLines.find((l) => l.accountId === acc["1100"]);
    expect(bankLine?.debit.toFixed(2)).toBe("100.00");
    expect(bankLine?.homeDebit.toFixed(2)).toBe("11500.00");

    const fxLine = pmtLines.find((l) => l.accountId === acc["8100"]);
    expect(fxLine).toBeDefined();
    expect(fxLine?.debit.toFixed(2)).toBe("0.00");
    expect(fxLine?.credit.toFixed(2)).toBe("0.00");
    expect(fxLine?.homeCredit.toFixed(2)).toBe("500.00");

    // Total AR in BDT for this invoice is now exactly 0
    const arLines = pmtLines.filter((l) => l.accountId === acc["1200"]);
    const arTransCredit = arLines.find((l) => l.credit.toFixed(2) === "100.00");
    expect(arTransCredit?.homeCredit.toFixed(2)).toBe("11500.00");
    const arHomeAdj = arLines.find((l) => l.debit.toFixed(2) === "0.00" && l.homeDebit.toFixed(2) === "500.00");
    expect(arHomeAdj).toBeDefined();
  });

  it("calculates realized FX LOSS when customer settles foreign invoice after foreign currency depreciates", async () => {
    // 1. Invoiced $100 on 2026-06-01 at rate 110.00 -> 11,000 BDT
    const inv = await createSalesDocument(actor, "INVOICE", {
      customerId: usdCustomer,
      date: "2026-06-01",
      currency: "USD",
      lines: [{ itemId: serviceItem, quantity: "1", unitPrice: "100" }],
    });

    // 2. Customer pays $100 on 2026-06-25 at rate 105.00 ($100 = 10,500 BDT)
    // Difference is -500 BDT (Loss!)
    const pmt = await receivePayment(actor, {
      customerId: usdCustomer,
      date: "2026-06-25",
      amount: "100",
      depositAccountId: acc["1100"],
      currency: "USD",
      applications: [{ invoiceId: inv.documentId, amount: "100" }],
    });

    const pmtLines = await getLinesForEntryNo(companyId, pmt.entryNo);
    const fxLine = pmtLines.find((l) => l.accountId === acc["8100"]);
    expect(fxLine).toBeDefined();
    expect(fxLine?.homeDebit.toFixed(2)).toBe("500.00"); // FX Loss debited
    expect(fxLine?.homeCredit.toFixed(2)).toBe("0.00");

    // AR gets homeCredit 500 BDT to clear the remaining balance (11,000 - 10,500 - 500 = 0)
    const arHomeAdj = pmtLines.find((l) => l.accountId === acc["1200"] && l.homeCredit.toFixed(2) === "500.00" && l.credit.toFixed(2) === "0.00");
    expect(arHomeAdj).toBeDefined();
  });

  it("calculates realized FX GAIN when paying vendor bill after foreign currency depreciates", async () => {
    // 1. Bill for $200 on 2026-06-01 at rate 110.00 -> 22,000 BDT
    const bill = await createPurchaseDocument(actor, "BILL", {
      vendorId: usdVendor,
      date: "2026-06-01",
      currency: "USD",
      lines: [{ accountId: acc["5000"], amount: "200", description: "Cloud Hosting" }],
    });

    // 2. Pay bill on 2026-06-25 at rate 105.00 ($200 = 21,000 BDT)
    // We paid 1,000 BDT less than billed -> Realized FX Gain of 1,000 BDT!
    const pmt = await payBills(actor, {
      vendorId: usdVendor,
      date: "2026-06-25",
      amount: "200",
      paymentAccountId: acc["1100"],
      currency: "USD",
      applications: [{ billId: bill.documentId, amount: "200" }],
    });

    const pmtLines = await getLinesForEntryNo(companyId, pmt.entryNo);
    const fxLine = pmtLines.find((l) => l.accountId === acc["8100"]);
    expect(fxLine).toBeDefined();
    expect(fxLine?.homeCredit.toFixed(2)).toBe("1000.00"); // FX Gain credited

    // AP gets homeDebit 1,000 BDT to clear carrying balance (22,000 - 21,000 - 1,000 = 0)
    const apHomeAdj = pmtLines.find((l) => l.accountId === acc["2000"] && l.homeDebit.toFixed(2) === "1000.00" && l.debit.toFixed(2) === "0.00");
    expect(apHomeAdj).toBeDefined();
  });

  it("calculates realized FX LOSS when paying vendor bill after foreign currency appreciates", async () => {
    // 1. Bill for $200 on 2026-06-01 at rate 110.00 -> 22,000 BDT
    const bill = await createPurchaseDocument(actor, "BILL", {
      vendorId: usdVendor,
      date: "2026-06-01",
      currency: "USD",
      lines: [{ accountId: acc["5000"], amount: "200", description: "Imported servers" }],
    });

    // 2. Pay bill on 2026-06-15 at rate 115.00 ($200 = 23,000 BDT)
    // We paid 1,000 BDT more than billed -> Realized FX Loss of 1,000 BDT!
    const pmt = await payBills(actor, {
      vendorId: usdVendor,
      date: "2026-06-15",
      amount: "200",
      paymentAccountId: acc["1100"],
      currency: "USD",
      applications: [{ billId: bill.documentId, amount: "200" }],
    });

    const pmtLines = await getLinesForEntryNo(companyId, pmt.entryNo);
    const fxLine = pmtLines.find((l) => l.accountId === acc["8100"]);
    expect(fxLine).toBeDefined();
    expect(fxLine?.homeDebit.toFixed(2)).toBe("1000.00"); // FX Loss debited

    // AP gets homeCredit 1,000 BDT to clear carrying balance (22,000 - 23,000 + 1,000 = 0)
    const apHomeAdj = pmtLines.find((l) => l.accountId === acc["2000"] && l.homeCredit.toFixed(2) === "1000.00" && l.credit.toFixed(2) === "0.00");
    expect(apHomeAdj).toBeDefined();
  });
});
