import { describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { setFeature } from "@/modules/features/service";
import { createPurchaseDocument } from "@/modules/purchases/documents";
import { applyVendorCredits, payBills } from "@/modules/purchases/payments";
import { createVendor } from "@/modules/purchases/vendors";
import { createCustomer } from "@/modules/sales/customers";
import { createSalesDocument, updateSalesDocument, voidSalesDocument } from "@/modules/sales/documents";
import { createItem } from "@/modules/sales/items";
import { applyCredits, createRefund, receivePayment } from "@/modules/sales/payments";
import { addTaxRate, createTaxCode } from "@/modules/tax/codes";
import { addWithholdingRate, createWithholdingCategory } from "@/modules/tax/withholding/categories";
import type { Basis } from "@/reports/engine/ledger-lines";
import { UNAPPLIED_PAYMENT_INCOME } from "@/reports/engine/cash-basis";
import { getGeneralLedger } from "@/reports/general-ledger";
import { getBalanceSheet } from "@/reports/management/balance-sheet";
import { getProfitAndLoss } from "@/reports/management/profit-and-loss";
import { getTrialBalance } from "@/reports/trial-balance";
import { accountIds, makeCompany } from "../../../tests/helpers/fixtures";

/**
 * Cash basis and accrual basis from ONE ledger (CLAUDE.md H, K, H11).
 * Every scenario asserts the accrual result AND the cash result.
 *
 * QBO-UNVERIFIED: the cash-basis figures follow decisions Q1–Q5 in
 * docs/phase-7-plan.md (taken by best practice). They have not been checked
 * against a real QuickBooks Online company.
 *
 * Accounts: 1100 Bank, 1200 AR, 1540 Office Equipment, 2000 AP, 4000 Sales,
 * 4100 Service Revenue, 6100 Rent, 6120 Office Supplies.
 * Fiscal year 1 July – 30 June.
 */
interface Ctx {
  actor: Actor;
  companyId: string;
  acc: Record<string, string>;
  customer: string;
  vendor: string;
  consulting: string; // → 4100
  widget: string; // → 4000
}

async function setup(): Promise<Ctx> {
  const c = await makeCompany();
  const acc = await accountIds(c.company.id);
  return {
    actor: c.actor, companyId: c.company.id, acc,
    customer: (await createCustomer(c.actor, { name: "Karim Stores" })).id,
    vendor: (await createVendor(c.actor, { name: "Landlord Ltd" })).id,
    consulting: (await createItem(c.actor, { type: "SERVICE", name: "Consulting", salesPrice: "5000", incomeAccountId: acc["4100"] })).id,
    widget: (await createItem(c.actor, { type: "NON_INVENTORY", name: "Widget", salesPrice: "250", incomeAccountId: acc["4000"] })).id,
  };
}

/** Invoice 12,500 = Consulting 10,000 (4100) + Widgets 2,500 (4000). */
const invoice = (c: Ctx, date = "2026-07-10") =>
  createSalesDocument(c.actor, "INVOICE", {
    customerId: c.customer, date,
    lines: [{ itemId: c.consulting, quantity: "2", unitPrice: "5000" }, { itemId: c.widget, quantity: "10", unitPrice: "250" }],
  });
const receive = (c: Ctx, date: string, amount: string, invoiceId?: string) =>
  receivePayment(c.actor, { customerId: c.customer, date, amount, depositAccountId: c.acc["1100"], applications: invoiceId ? [{ invoiceId, amount }] : [] });

/** Profit and Loss rows as { code-or-name: amount } plus `net`. */
async function pl(c: Ctx, basis: Basis, from = "2026-07-01", to = "2027-06-30") {
  const r = await getProfitAndLoss(c.actor, { from, to, basis });
  expect(r.basis).toBe(basis);
  const out: Record<string, string> = { net: r.netIncome[0] };
  for (const g of [r.income, r.costOfSales, r.expenses, r.otherIncome, r.otherExpenses]) for (const row of g.rows) out[row.code || row.name] = row.amounts[0];
  return out;
}

/**
 * Trial Balance balances as { code-or-name: debit-positive amount }. Also proves, on the given
 * basis, that the Trial Balance and the Balance Sheet tie (C4, G) — both throw if they do not.
 */
async function balances(c: Ctx, basis: Basis, asOf = "2027-06-30") {
  const tb = await getTrialBalance(c.actor, asOf, basis);
  expect(tb.totalDebit).toBe(tb.totalCredit);
  const bs = await getBalanceSheet(c.actor, { asOf, basis });
  expect(bs.totalAssets).toEqual(bs.totalLiabilitiesAndEquity);
  const out: Record<string, string> = {};
  for (const r of tb.rows) out[r.code || r.name] = r.debit || `-${r.credit}`;
  return out;
}

async function expectLedgerUntouched(c: Ctx) {
  const check = await verifyAccountingEquation(c.companyId, "2027-06-30");
  expect(check.ok, JSON.stringify(check, null, 1)).toBe(true);
}

describe("cash basis vs accrual basis — sales", () => {
  it("unpaid invoice: accrual counts it, cash counts nothing and AR is nil", async () => {
    const c = await setup();
    await invoice(c);
    expect(await pl(c, "ACCRUAL")).toEqual({ "4000": "2500.00", "4100": "10000.00", net: "12500.00" });
    expect(await balances(c, "ACCRUAL")).toEqual({ "1200": "12500.00", "4000": "-2500.00", "4100": "-10000.00" });
    expect(await pl(c, "CASH")).toEqual({ net: "0.00" });
    expect(await balances(c, "CASH")).toEqual({});
    await expectLedgerUntouched(c);
  });

  it("partly paid, then paid in a later period: cash follows each payment date, spread across the lines", async () => {
    const c = await setup();
    const inv = await invoice(c);
    await receive(c, "2026-07-20", "5000", inv.documentId);
    // 5,000 of 12,500 = 40% of every line.
    expect(await pl(c, "CASH")).toEqual({ "4000": "1000.00", "4100": "4000.00", net: "5000.00" });
    expect(await balances(c, "CASH")).toEqual({ "1100": "5000.00", "4000": "-1000.00", "4100": "-4000.00" });
    expect(await pl(c, "ACCRUAL")).toEqual({ "4000": "2500.00", "4100": "10000.00", net: "12500.00" });
    expect(await balances(c, "ACCRUAL")).toEqual({ "1100": "5000.00", "1200": "7500.00", "4000": "-2500.00", "4100": "-10000.00" });
    // Before the payment date nothing has been received.
    expect(await pl(c, "CASH", "2026-07-01", "2026-07-19")).toEqual({ net: "0.00" });

    await receive(c, "2026-08-20", "7500", inv.documentId);
    expect(await pl(c, "CASH", "2026-07-01", "2026-07-31")).toEqual({ "4000": "1000.00", "4100": "4000.00", net: "5000.00" });
    expect(await pl(c, "CASH", "2026-08-01", "2026-08-31")).toEqual({ "4000": "1500.00", "4100": "6000.00", net: "7500.00" });
    expect(await pl(c, "ACCRUAL", "2026-08-01", "2026-08-31")).toEqual({ net: "0.00" });
    // Fully paid: both bases agree for the year, and AR is nil on both.
    expect(await pl(c, "CASH")).toEqual(await pl(c, "ACCRUAL"));
    expect(await balances(c, "CASH")).toEqual(await balances(c, "ACCRUAL"));
    await expectLedgerUntouched(c);
  });

  it("invoice paid in the next fiscal year: cash profit moves to the year of payment and rolls into Retained Earnings there", async () => {
    const c = await setup();
    const inv = await invoice(c, "2026-06-20");
    await receive(c, "2026-07-05", "12500", inv.documentId);
    expect((await pl(c, "ACCRUAL", "2025-07-01", "2026-06-30")).net).toBe("12500.00");
    expect((await pl(c, "CASH", "2025-07-01", "2026-06-30")).net).toBe("0.00");
    expect((await pl(c, "ACCRUAL", "2026-07-01", "2027-06-30")).net).toBe("0.00");
    expect((await pl(c, "CASH", "2026-07-01", "2027-06-30")).net).toBe("12500.00");
    // Next year: accrual has it in Retained Earnings (3100); cash shows it as this year's income.
    expect(await balances(c, "ACCRUAL", "2026-07-31")).toEqual({ "1100": "12500.00", "3100": "-12500.00" });
    expect(await balances(c, "CASH", "2026-07-31")).toEqual({ "1100": "12500.00", "4000": "-2500.00", "4100": "-10000.00" });
    // The year after: both bases have it in Retained Earnings.
    expect(await balances(c, "CASH", "2027-07-31")).toEqual({ "1100": "12500.00", "3100": "-12500.00" });
  });

  it("credit note applied to an unpaid invoice takes effect on the application date (Q3)", async () => {
    const c = await setup();
    const inv = await invoice(c);
    const cn = await createSalesDocument(c.actor, "CREDIT_NOTE", { customerId: c.customer, date: "2026-07-15", lines: [{ itemId: c.widget, quantity: "2", unitPrice: "250" }] });
    // Not applied yet: nothing on the cash basis.
    expect(await pl(c, "CASH")).toEqual({ net: "0.00" });
    expect(await pl(c, "ACCRUAL")).toEqual({ "4000": "2000.00", "4100": "10000.00", net: "12000.00" });

    await applyCredits(c.actor, { invoiceId: inv.documentId, date: "2026-07-16", credits: [{ documentId: cn.documentId, amount: "500" }] });
    // Invoice recognised for 500 / 12,500 = 4% (4100: 400, 4000: 100); credit note in full (4000: −500).
    expect(await pl(c, "CASH")).toEqual({ "4000": "-400.00", "4100": "400.00", net: "0.00" });
    expect(await balances(c, "CASH")).toEqual({ "4000": "400.00", "4100": "-400.00" });
    expect(await balances(c, "ACCRUAL")).toEqual({ "1200": "12000.00", "4000": "-2000.00", "4100": "-10000.00" });

    await receive(c, "2026-07-30", "12000", inv.documentId);
    expect(await pl(c, "CASH")).toEqual(await pl(c, "ACCRUAL"));
  });

  it("unapplied payment is Unapplied Cash Payment Income until applied, and a refund reverses it (Q4)", async () => {
    const c = await setup();
    const p = await receive(c, "2026-07-01", "2000");
    expect(await pl(c, "ACCRUAL")).toEqual({ net: "0.00" });
    expect(await balances(c, "ACCRUAL")).toEqual({ "1100": "2000.00", "1200": "-2000.00" });
    expect(await pl(c, "CASH")).toEqual({ "Unapplied Cash Payment Income": "2000.00", net: "2000.00" });
    expect(await balances(c, "CASH")).toEqual({ "1100": "2000.00", "Unapplied Cash Payment Income": "-2000.00" });

    const inv = await createSalesDocument(c.actor, "INVOICE", { customerId: c.customer, date: "2026-07-05", lines: [{ itemId: c.widget, quantity: "4", unitPrice: "250" }] });
    await applyCredits(c.actor, { invoiceId: inv.documentId, date: "2026-07-06", credits: [{ documentId: p.documentId, amount: "1000" }] });
    expect(await pl(c, "CASH", "2026-07-01", "2026-07-05")).toEqual({ "Unapplied Cash Payment Income": "2000.00", net: "2000.00" });
    expect(await pl(c, "CASH")).toEqual({ "4000": "1000.00", "Unapplied Cash Payment Income": "1000.00", net: "2000.00" });

    await createRefund(c.actor, { customerId: c.customer, date: "2026-07-10", depositAccountId: c.acc["1100"], credits: [{ documentId: p.documentId, amount: "1000" }] });
    expect(await pl(c, "CASH")).toEqual({ "4000": "1000.00", net: "1000.00" });
    expect(await balances(c, "CASH")).toEqual({ "1100": "1000.00", "4000": "-1000.00" });
    expect(await pl(c, "CASH")).toEqual(await pl(c, "ACCRUAL"));

    // General Ledger on the cash basis lists the report-only account with its adjustment lines.
    const gl = await getGeneralLedger(c.actor, { from: "2026-07-01", to: "2026-07-31", accountId: UNAPPLIED_PAYMENT_INCOME, basis: "CASH" });
    expect(gl.basis).toBe("CASH");
    expect(gl.accounts[0].lines.map((l) => [l.date, l.debit, l.credit, l.entryId])).toEqual([
      ["2026-07-01", "", "2000.00", null],
      ["2026-07-06", "1000.00", "", null],
      ["2026-07-10", "1000.00", "", null],
    ]);
    expect(gl.accounts[0].closing).toBe("0.00");
  });

  it("voiding a paid invoice leaves the payment as Unapplied Cash Payment Income from the payment date (Q5)", async () => {
    const c = await setup();
    const inv = await invoice(c);
    await receive(c, "2026-08-01", "12500", inv.documentId);
    await voidSalesDocument(c.actor, "INVOICE", inv.documentId);
    expect(await pl(c, "ACCRUAL")).toEqual({ net: "0.00" });
    expect(await balances(c, "ACCRUAL")).toEqual({ "1100": "12500.00", "1200": "-12500.00" });
    expect(await pl(c, "CASH", "2026-07-01", "2026-07-31")).toEqual({ net: "0.00" });
    expect(await pl(c, "CASH")).toEqual({ "Unapplied Cash Payment Income": "12500.00", net: "12500.00" });
    expect(await balances(c, "CASH")).toEqual({ "1100": "12500.00", "Unapplied Cash Payment Income": "-12500.00" });
  });

  it("editing an unpaid invoice: accrual shows the new amounts, cash still shows nothing", async () => {
    const c = await setup();
    const inv = await invoice(c);
    await updateSalesDocument(c.actor, "INVOICE", inv.documentId, { customerId: c.customer, date: "2026-07-10", lines: [{ itemId: c.consulting, quantity: "1", unitPrice: "5000" }] });
    expect(await pl(c, "ACCRUAL")).toEqual({ "4100": "5000.00", net: "5000.00" });
    expect(await pl(c, "CASH")).toEqual({ net: "0.00" });
    await receive(c, "2026-07-12", "2500", inv.documentId);
    expect(await pl(c, "CASH")).toEqual({ "4100": "2500.00", net: "2500.00" });
  });

  it("sales receipt looks the same on both bases", async () => {
    const c = await setup();
    await createSalesDocument(c.actor, "SALES_RECEIPT", { date: "2026-07-12", depositAccountId: c.acc["1100"], lines: [{ itemId: c.widget, quantity: "4", unitPrice: "250" }] });
    expect(await pl(c, "CASH")).toEqual({ "4000": "1000.00", net: "1000.00" });
    expect(await pl(c, "CASH")).toEqual(await pl(c, "ACCRUAL"));
    expect(await balances(c, "CASH")).toEqual(await balances(c, "ACCRUAL"));
  });

  it("General Ledger on the cash basis shows the adjustment lines beside the ledger lines", async () => {
    const c = await setup();
    const inv = await invoice(c);
    await receive(c, "2026-07-20", "5000", inv.documentId);
    const accrual = await getGeneralLedger(c.actor, { from: "2026-07-01", to: "2026-07-31", accountId: c.acc["4100"] });
    expect(accrual.accounts[0].lines.map((l) => [l.date, l.debit, l.credit])).toEqual([["2026-07-10", "", "10000.00"]]);
    const cash = await getGeneralLedger(c.actor, { from: "2026-07-01", to: "2026-07-31", accountId: c.acc["4100"], basis: "CASH" });
    expect(cash.accounts[0].lines.map((l) => [l.date, l.debit, l.credit, l.balance, l.documentId])).toEqual([
      ["2026-07-10", "", "10000.00", "-10000.00", inv.documentId],
      ["2026-07-10", "10000.00", "", "0.00", inv.documentId], // Cash basis: not yet settled
      ["2026-07-20", "", "4000.00", "-4000.00", inv.documentId], // Cash basis: settled 40%
    ]);
    expect(cash.accounts[0].lines[1].description).toContain("Cash basis");
    // The closing balance of every account equals the cash-basis Trial Balance.
    const all = await getGeneralLedger(c.actor, { from: "2026-07-01", to: "2026-07-31", basis: "CASH" });
    const tb = await balances(c, "CASH", "2026-07-31");
    expect(Object.fromEntries(all.accounts.filter((a) => a.closing !== "0.00").map((a) => [a.code || a.name, a.closing]))).toEqual(tb);
  });
});

describe("cash basis vs accrual basis — purchases", () => {
  /** Bill 50,000 = Rent 30,000 (expense) + Office Equipment 20,000 (Balance Sheet line). */
  const bill = (c: Ctx) =>
    createPurchaseDocument(c.actor, "BILL", {
      vendorId: c.vendor, date: "2026-07-10",
      lines: [{ accountId: c.acc["6100"], amount: "30000" }, { accountId: c.acc["1540"], amount: "20000" }],
    });
  const pay = (c: Ctx, date: string, amount: string, billId?: string) =>
    payBills(c.actor, { vendorId: c.vendor, date, amount, paymentAccountId: c.acc["1100"], applications: billId ? [{ billId, amount }] : [] });

  it("bill with a Balance Sheet line: the expense follows payment, the asset line stays, so AP shows a residual (H5)", async () => {
    const c = await setup();
    const b = await bill(c);
    expect(await pl(c, "ACCRUAL")).toEqual({ "6100": "30000.00", net: "-30000.00" });
    expect(await balances(c, "ACCRUAL")).toEqual({ "1540": "20000.00", "2000": "-50000.00", "6100": "30000.00" });
    expect(await pl(c, "CASH")).toEqual({ net: "0.00" });
    expect(await balances(c, "CASH")).toEqual({ "1540": "20000.00", "2000": "-20000.00" }); // expected, as in QBO

    await pay(c, "2026-07-25", "25000", b.documentId); // half of the bill
    expect(await pl(c, "CASH")).toEqual({ "6100": "15000.00", net: "-15000.00" });
    expect(await balances(c, "CASH")).toEqual({ "1100": "-25000.00", "1540": "20000.00", "2000": "-10000.00", "6100": "15000.00" });

    await pay(c, "2026-08-25", "25000", b.documentId);
    expect(await pl(c, "CASH")).toEqual(await pl(c, "ACCRUAL"));
    expect(await balances(c, "CASH")).toEqual({ "1100": "-50000.00", "1540": "20000.00", "6100": "30000.00" });
  });

  it("vendor credit applied to a bill; proportions that do not divide exactly still add up", async () => {
    const c = await setup();
    const b = await createPurchaseDocument(c.actor, "BILL", {
      vendorId: c.vendor, date: "2026-07-10", lines: [{ accountId: c.acc["6100"], amount: "30000" }, { accountId: c.acc["6120"], amount: "5000" }],
    });
    const vc = await createPurchaseDocument(c.actor, "VENDOR_CREDIT", { vendorId: c.vendor, date: "2026-07-15", lines: [{ accountId: c.acc["6120"], amount: "5000" }] });
    expect(await pl(c, "CASH")).toEqual({ net: "0.00" });
    await applyVendorCredits(c.actor, { billId: b.documentId, date: "2026-07-16", credits: [{ documentId: vc.documentId, amount: "5000" }] });
    // Bill recognised for 5,000 / 35,000 = 1/7: rent 4,285.71, supplies 714.29; vendor credit in full: supplies −5,000.
    expect(await pl(c, "CASH")).toEqual({ "6100": "4285.71", "6120": "-4285.71", net: "0.00" });
    expect(await pl(c, "ACCRUAL")).toEqual({ "6100": "30000.00", net: "-30000.00" });
    expect(await balances(c, "CASH")).toEqual({ "6100": "4285.71", "6120": "-4285.71" });

    await pay(c, "2026-07-30", "30000", b.documentId);
    expect(await pl(c, "CASH")).toEqual(await pl(c, "ACCRUAL")); // exactly 100% once settled
    expect(await balances(c, "CASH")).toEqual(await balances(c, "ACCRUAL"));
  });

  it("bill payment not yet applied is Unapplied Cash Bill Payment Expense", async () => {
    const c = await setup();
    await pay(c, "2026-07-03", "3000");
    expect(await pl(c, "ACCRUAL")).toEqual({ net: "0.00" });
    expect(await balances(c, "ACCRUAL")).toEqual({ "1100": "-3000.00", "2000": "3000.00" });
    expect(await pl(c, "CASH")).toEqual({ "Unapplied Cash Bill Payment Expense": "3000.00", net: "-3000.00" });
    expect(await balances(c, "CASH")).toEqual({ "1100": "-3000.00", "Unapplied Cash Bill Payment Expense": "3000.00" });
  });

  it("expense paid immediately looks the same on both bases", async () => {
    const c = await setup();
    await createPurchaseDocument(c.actor, "EXPENSE", { vendorId: c.vendor, date: "2026-07-08", paymentAccountId: c.acc["1100"], lines: [{ accountId: c.acc["6120"], amount: "750" }] });
    expect(await pl(c, "CASH")).toEqual({ "6120": "750.00", net: "-750.00" });
    expect(await pl(c, "CASH")).toEqual(await pl(c, "ACCRUAL"));
  });
});

describe("cash basis with tax ON (Q1) and withholding (Phase 6 step 3)", () => {
  it("VAT on a partly paid invoice and on an unpaid bill follows the paid proportion", async () => {
    const c = await setup();
    await setFeature(c.actor, "VAT", true, "2026-07-01");
    const std = (await createTaxCode(c.actor, { code: "STD", name: "Standard", kind: "STANDARD", scope: "BOTH" })).id;
    await addTaxRate(c.actor, std, { component: "VAT", basis: "PERCENT", rate: "15", effectiveFrom: "2026-07-01" }); // test input, not a built-in rate
    const acc = await accountIds(c.companyId);
    const inv = await createSalesDocument(c.actor, "INVOICE", { customerId: c.customer, date: "2026-08-10", lines: [{ itemId: c.consulting, quantity: "1", unitPrice: "10000", taxCodeId: std }] });
    await receive(c, "2026-08-20", "4600", inv.documentId); // 40% of 11,500

    expect(await pl(c, "ACCRUAL")).toEqual({ "4100": "10000.00", net: "10000.00" });
    expect(await balances(c, "ACCRUAL")).toEqual({ "1100": "4600.00", "1200": "6900.00", "2310": "-1500.00", "4100": "-10000.00" });
    expect(await pl(c, "CASH")).toEqual({ "4100": "4000.00", net: "4000.00" });
    expect(await balances(c, "CASH")).toEqual({ "1100": "4600.00", "2310": "-600.00", "4100": "-4000.00" });

    await createPurchaseDocument(c.actor, "BILL", { vendorId: c.vendor, date: "2026-08-12", lines: [{ accountId: acc["6100"], amount: "10000", taxCodeId: std }] });
    const accrual = await balances(c, "ACCRUAL");
    expect(accrual["2000"]).toBe("-11500.00");
    // Unpaid bill: no expense, no input VAT and no AP on the cash basis.
    expect(await balances(c, "CASH")).toEqual({ "1100": "4600.00", "2310": "-600.00", "4100": "-4000.00" });
  });

  it("a payment split between bank and TDS Payable is recognised on the amount applied, not the cash paid", async () => {
    const c = await setup();
    await setFeature(c.actor, "WITHHOLDING", true, "2026-07-01");
    const tds = (await createWithholdingCategory(c.actor, { kind: "TDS", name: "Rent", base: "NET_VALUE" })).id;
    await addWithholdingRate(c.actor, tds, { rate: "10", effectiveFrom: "2026-07-01" }); // test input
    const b = await createPurchaseDocument(c.actor, "BILL", { vendorId: c.vendor, date: "2026-08-01", lines: [{ accountId: c.acc["6100"], amount: "10000" }] });
    // Settle half the bill: Dr AP 5,000; Cr Bank 4,500; Cr TDS Payable 500.
    await payBills(c.actor, {
      vendorId: c.vendor, date: "2026-08-20", amount: "5000", paymentAccountId: c.acc["1100"],
      applications: [{ billId: b.documentId, amount: "5000" }], deductions: [{ documentId: b.documentId, kind: "TDS", categoryId: tds }],
    });
    expect(await pl(c, "ACCRUAL")).toEqual({ "6100": "10000.00", net: "-10000.00" });
    expect(await pl(c, "CASH")).toEqual({ "6100": "5000.00", net: "-5000.00" });
    const cash = await balances(c, "CASH");
    expect(cash["1100"]).toBe("-4500.00");
    expect(cash["2000"]).toBeUndefined(); // AP nil
    expect(cash["6100"]).toBe("5000.00");
  });
});
