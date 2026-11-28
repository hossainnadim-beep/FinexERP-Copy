import { describe, expect, it, beforeAll } from "vitest";
import { makeCompany, accountIds, ownerDb } from "../../../../tests/helpers/fixtures";
import type { Actor } from "@/lib/rbac";
import { withCompany } from "@/lib/db";
import { createCustomer } from "@/modules/sales/customers";
import { createVendor } from "@/modules/purchases/vendors";
import { createItem } from "@/modules/sales/items";
import { createSalesDocument } from "@/modules/sales/documents";
import { createPurchaseDocument } from "@/modules/purchases/documents";
import { postTransaction } from "@/ledger/postTransaction";
import { setExchangeRate } from "../rates";
import { calculateFxRevaluation, postFxRevaluation } from "../revaluation";

describe("IAS 21 Period-End Balance Sheet Revaluation Engine", () => {
  let actor: Actor;
  let companyId: string;
  let acc: Record<string, string>;
  let usdCustomer: string;
  let usdVendor: string;
  let serviceItem: string;
  let foreignBankAccount: string;

  beforeAll(async () => {
    const c = await makeCompany();
    actor = c.actor;
    companyId = c.company.id;
    acc = await accountIds(companyId);

    // Set account 1110 as a foreign USD bank account
    await ownerDb.account.update({
      where: { id: acc["1110"] },
      data: { currency: "USD", name: "USD Foreign Currency Bank" },
    });
    foreignBankAccount = acc["1110"];

    const cust = await createCustomer(actor, { name: "Silicon Valley Tech", currency: "USD" });
    usdCustomer = cust.id;

    const vend = await createVendor(actor, { name: "Tokyo Micro Ltd", currency: "USD" });
    usdVendor = vend.id;

    const item = await createItem(actor, {
      type: "SERVICE",
      name: "Engineering Advisory",
      salesPrice: "100",
      incomeAccountId: acc["4100"],
    });
    serviceItem = item.id;

    // Set initial exchange rates on 2026-06-01: 1 USD = 110 BDT
    await setExchangeRate(actor, { fromCurrency: "USD", toCurrency: "BDT", rateDate: "2026-06-01", rate: "110.00" });
  });

  it("calculates and previews unrealized FX adjustments across bank, AR, and AP", async () => {
    // 1. Foreign bank has $500 deposited on 2026-06-05 at rate 110 -> 55,000 BDT
    await withCompany(companyId, async (tx) => {
      const doc = await tx.document.create({
        data: {
          companyId,
          type: "JOURNAL",
          docNo: "DEP-USD-01",
          docDate: new Date("2026-06-05T00:00:00Z"),
          currency: "USD",
          exchangeRate: 110,
          createdBy: actor.userId,
        },
      });
      const entry = await postTransaction(tx, {
        actor,
        source: { type: "JOURNAL", id: doc.id, version: 1 },
        date: "2026-06-05",
        currency: "USD",
        exchangeRate: "110.00",
        lines: [
          { accountId: foreignBankAccount, debit: "500" },
          { accountId: acc["3000"], credit: "500" }, // Owner's capital
        ],
      });
      await tx.document.update({ where: { id: doc.id }, data: { currentJournalEntryId: entry.id } });
    });

    // 2. Open invoice for $100 issued on 2026-06-10 at rate 110 -> 11,000 BDT AR
    const inv = await createSalesDocument(actor, "INVOICE", {
      customerId: usdCustomer,
      date: "2026-06-10",
      currency: "USD",
      lines: [{ itemId: serviceItem, quantity: "1", unitPrice: "100" }],
    });

    // 3. Open bill for $200 billed on 2026-06-12 at rate 110 -> 22,000 BDT AP
    const bill = await createPurchaseDocument(actor, "BILL", {
      vendorId: usdVendor,
      date: "2026-06-12",
      currency: "USD",
      lines: [{ accountId: acc["5000"], amount: "200", description: "Components" }],
    });

    // 4. Period-end: 2026-06-30 closing rate is 120.00 BDT/USD
    const preview = await calculateFxRevaluation(ownerDb, actor, "2026-06-30", {
      USD: "120.00",
    });

    expect(preview.items).toHaveLength(3);

    // Bank item: $500 carrying 55,000 BDT -> revalued to 60,000 BDT (Gain +5,000 BDT)
    const bankItem = preview.items.find((i) => i.type === "BANK");
    expect(bankItem).toBeDefined();
    expect(bankItem?.foreignBalance.toFixed(2)).toBe("500.00");
    expect(bankItem?.carryingHomeBalance.toFixed(2)).toBe("55000.00");
    expect(bankItem?.revaluedHomeBalance.toFixed(2)).toBe("60000.00");
    expect(bankItem?.unrealizedGainLoss.toFixed(2)).toBe("5000.00");

    // AR item: $100 carrying 11,000 BDT -> revalued to 12,000 BDT (Gain +1,000 BDT)
    const arItem = preview.items.find((i) => i.type === "AR");
    expect(arItem).toBeDefined();
    expect(arItem?.foreignBalance.toFixed(2)).toBe("100.00");
    expect(arItem?.carryingHomeBalance.toFixed(2)).toBe("11000.00");
    expect(arItem?.revaluedHomeBalance.toFixed(2)).toBe("12000.00");
    expect(arItem?.unrealizedGainLoss.toFixed(2)).toBe("1000.00");

    // AP item: $200 carrying 22,000 BDT -> revalued to 24,000 BDT (Loss -2,000 BDT)
    const apItem = preview.items.find((i) => i.type === "AP");
    expect(apItem).toBeDefined();
    expect(apItem?.foreignBalance.toFixed(2)).toBe("200.00");
    expect(apItem?.carryingHomeBalance.toFixed(2)).toBe("22000.00");
    expect(apItem?.revaluedHomeBalance.toFixed(2)).toBe("24000.00");
    expect(apItem?.unrealizedGainLoss.toFixed(2)).toBe("-2000.00");

    // Total Gain = 6,000 BDT, Total Loss = 2,000 BDT, Net Gain = 4,000 BDT
    expect(preview.totalUnrealizedGain.toFixed(2)).toBe("6000.00");
    expect(preview.totalUnrealizedLoss.toFixed(2)).toBe("2000.00");
    expect(preview.netUnrealizedGainLoss.toFixed(2)).toBe("4000.00");
  });

  it("posts balanced IAS 21 revaluation journal and updates document carrying rates", async () => {
    // Post revaluation as of 2026-06-30 with closing rate 120.00
    const result = await postFxRevaluation(actor, {
      date: "2026-06-30",
      closingRates: { USD: "120.00" },
      memo: "Q2 2026 IAS 21 Revaluation",
    });

    expect(result.entryNo).toBeGreaterThan(0);

    // Verify journal lines written
    const entry = await ownerDb.journalEntry.findFirstOrThrow({
      where: { companyId, entryNo: result.entryNo },
      include: { lines: { include: { account: true } } },
    });
    expect(entry.currency).toBe("BDT");

    // Check bank adjustment line: Dr Bank 5,000 BDT
    const bankLine = entry.lines.find((l) => l.accountId === foreignBankAccount);
    expect(bankLine?.homeDebit.toFixed(2)).toBe("5000.00");
    expect(bankLine?.debit.toFixed(2)).toBe("0.00");

    // Check AR adjustment line: Dr AR 1,000 BDT (named customer)
    const arLine = entry.lines.find((l) => l.accountId === acc["1200"]);
    expect(arLine?.homeDebit.toFixed(2)).toBe("1000.00");
    expect(arLine?.customerId).toBe(usdCustomer);

    // Check AP adjustment line: Cr AP 2,000 BDT (named vendor)
    const apLine = entry.lines.find((l) => l.accountId === acc["2000"]);
    expect(apLine?.homeCredit.toFixed(2)).toBe("2000.00");
    expect(apLine?.vendorId).toBe(usdVendor);

    // Check FX Gain/Loss account 8100:
    // Credits: 5,000 (Bank) + 1,000 (AR) = 6,000
    // Debits: 2,000 (AP)
    const fxGainLines = entry.lines.filter((l) => l.accountId === acc["8100"]);
    const fxTotalCredit = fxGainLines.reduce((acc, l) => acc + Number(l.homeCredit), 0);
    const fxTotalDebit = fxGainLines.reduce((acc, l) => acc + Number(l.homeDebit), 0);
    expect(fxTotalCredit).toBe(6000);
    expect(fxTotalDebit).toBe(2000);

    // Check that open invoice exchange rate is updated to 120.00
    const updatedInvoice = await ownerDb.document.findFirstOrThrow({
      where: { companyId, type: "INVOICE", customerId: usdCustomer },
    });
    expect(Number(updatedInvoice.exchangeRate)).toBe(120);

    // Check that open bill exchange rate is updated to 120.00
    const updatedBill = await ownerDb.document.findFirstOrThrow({
      where: { companyId, type: "BILL", vendorId: usdVendor },
    });
    expect(Number(updatedBill.exchangeRate)).toBe(120);

    // Re-calculating as of 2026-06-30 at rate 120.00 now yields 0 items needing revaluation!
    const recheck = await calculateFxRevaluation(ownerDb, actor, "2026-06-30", { USD: "120.00" });
    expect(recheck.items).toHaveLength(0);
  });
});
