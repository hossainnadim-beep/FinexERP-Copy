import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { createJournal } from "@/modules/journals/service";
import { createPurchaseDocument } from "@/modules/purchases/documents";
import { payBills } from "@/modules/purchases/payments";
import { createVendor } from "@/modules/purchases/vendors";
import { deleteSavedReport, listSavedReports, saveReport } from "@/modules/reports/saved";
import { createCustomer } from "@/modules/sales/customers";
import { createSalesDocument } from "@/modules/sales/documents";
import { createItem } from "@/modules/sales/items";
import { receivePayment } from "@/modules/sales/payments";
import { getExpensesByVendor, getJournalReport, getSalesByCustomer, getSalesByProduct, getTransactionDetail } from "@/reports/management/lists";
import { getProfitAndLoss } from "@/reports/management/profit-and-loss";
import { accountIds, expectAppError, makeCompany, makeMember } from "../../../tests/helpers/fixtures";

/**
 * List reports on both bases (CLAUDE.md H6), July 2026:
 *   01/07  Journal: Dr Bank 100,000, Cr Share Capital 100,000
 *   10/07  Invoice to Karim: Consulting 10,000 + Widgets 2,500 = 12,500; 5,000 received on 20/07 (40%)
 *   12/07  Sales receipt (no customer): Widgets 1,000
 *   14/07  Invoice to Rahim: Widgets 2,000, unpaid
 *   15/07  Bill from Landlord: Rent 30,000 + Office Equipment 20,000 = 50,000; 25,000 paid on 25/07 (50%)
 *   16/07  Expense to Supplier Co: Office Supplies 750, paid from bank
 * Cash-basis figures are QBO-UNVERIFIED (see cash-basis.test.ts).
 */
describe("list reports", () => {
  let actor: Actor;
  let acc: Record<string, string>;
  const JULY = { from: "2026-07-01", to: "2026-07-31" };

  beforeAll(async () => {
    const c = await makeCompany();
    actor = c.actor;
    acc = await accountIds(c.company.id);
    const karim = (await createCustomer(actor, { name: "Karim Stores" })).id;
    const rahim = (await createCustomer(actor, { name: "Rahim Traders" })).id;
    const landlord = (await createVendor(actor, { name: "Landlord Ltd" })).id;
    const supplier = (await createVendor(actor, { name: "Supplier Co" })).id;
    const consulting = (await createItem(actor, { type: "SERVICE", name: "Consulting", salesPrice: "5000", incomeAccountId: acc["4100"] })).id;
    const widget = (await createItem(actor, { type: "NON_INVENTORY", name: "Widget", salesPrice: "250", incomeAccountId: acc["4000"] })).id;
    await createJournal(actor, { date: "2026-07-01", memo: "Capital", lines: [{ accountId: acc["1100"], debit: "100000" }, { accountId: acc["3000"], credit: "100000" }] });
    const inv = await createSalesDocument(actor, "INVOICE", {
      customerId: karim, date: "2026-07-10", lines: [{ itemId: consulting, quantity: "2", unitPrice: "5000" }, { itemId: widget, quantity: "10", unitPrice: "250" }],
    });
    await createSalesDocument(actor, "SALES_RECEIPT", { date: "2026-07-12", depositAccountId: acc["1100"], lines: [{ itemId: widget, quantity: "4", unitPrice: "250" }] });
    await createSalesDocument(actor, "INVOICE", { customerId: rahim, date: "2026-07-14", lines: [{ itemId: widget, quantity: "8", unitPrice: "250" }] });
    const bill = await createPurchaseDocument(actor, "BILL", {
      vendorId: landlord, date: "2026-07-15", lines: [{ accountId: acc["6100"], amount: "30000" }, { accountId: acc["1540"], amount: "20000" }],
    });
    await createPurchaseDocument(actor, "EXPENSE", { vendorId: supplier, date: "2026-07-16", paymentAccountId: acc["1100"], lines: [{ accountId: acc["6120"], amount: "750" }] });
    await receivePayment(actor, { customerId: karim, date: "2026-07-20", amount: "5000", depositAccountId: acc["1100"], applications: [{ invoiceId: inv.documentId, amount: "5000" }] });
    await payBills(actor, { vendorId: landlord, date: "2026-07-25", amount: "25000", paymentAccountId: acc["1100"], applications: [{ billId: bill.documentId, amount: "25000" }] });
  });

  it("Sales by Customer Summary on both bases", async () => {
    const accrual = await getSalesByCustomer(actor, JULY);
    expect(accrual.basis).toBe("ACCRUAL");
    expect(accrual.rows.map((r) => [r.name, r.amount])).toEqual([["Karim Stores", "12500.00"], ["Rahim Traders", "2000.00"], ["No customer", "1000.00"]]);
    expect(accrual.total).toBe("15500.00");
    const cash = await getSalesByCustomer(actor, { ...JULY, basis: "CASH" });
    expect(cash.rows.map((r) => [r.name, r.amount])).toEqual([["Karim Stores", "5000.00"], ["No customer", "1000.00"]]); // Rahim has not paid
    expect(cash.total).toBe("6000.00");
    // Ties to the Profit and Loss on the same basis (no journals to income here).
    for (const basis of ["ACCRUAL", "CASH"] as const) {
      const pl = await getProfitAndLoss(actor, { ...JULY, basis });
      expect((await getSalesByCustomer(actor, { ...JULY, basis })).total).toBe(pl.income.totals[0]);
    }
  });

  it("Sales by Product/Service Summary on both bases", async () => {
    const accrual = await getSalesByProduct(actor, JULY);
    expect(accrual.basis).toBe("ACCRUAL");
    expect(accrual.rows.map((r) => [r.name, r.quantity, r.amount, r.averagePrice])).toEqual([
      ["Consulting", "2.00", "10000.00", "5000.00"],
      ["Widget", "22.00", "5500.00", "250.00"],
    ]);
    expect(accrual.totalAmount).toBe("15500.00");
    expect(accrual.totalQuantity).toBe("24.00");

    const cash = await getSalesByProduct(actor, { ...JULY, basis: "CASH" });
    expect(cash.basis).toBe("CASH");
    expect(cash.rows.map((r) => [r.name, r.quantity, r.amount, r.averagePrice])).toEqual([
      ["Consulting", "0.80", "4000.00", "5000.00"],
      ["Widget", "8.00", "2000.00", "250.00"],
    ]);
    expect(cash.totalAmount).toBe("6000.00");
    expect(cash.totalQuantity).toBe("8.80");

    // Total sales ties exactly with Sales by Customer Summary on both bases
    for (const basis of ["ACCRUAL", "CASH"] as const) {
      const byCust = await getSalesByCustomer(actor, { ...JULY, basis });
      const byProd = await getSalesByProduct(actor, { ...JULY, basis });
      expect(byProd.totalAmount).toBe(byCust.total);
    }
  });

  it("Expenses by Vendor Summary on both bases; the asset line is not an expense", async () => {
    const accrual = await getExpensesByVendor(actor, JULY);
    expect(accrual.rows.map((r) => [r.name, r.amount])).toEqual([["Landlord Ltd", "30000.00"], ["Supplier Co", "750.00"]]);
    expect(accrual.total).toBe("30750.00");
    const cash = await getExpensesByVendor(actor, { ...JULY, basis: "CASH" });
    expect(cash.rows.map((r) => [r.name, r.amount])).toEqual([["Landlord Ltd", "15000.00"], ["Supplier Co", "750.00"]]); // half the bill is paid
    const pl = await getProfitAndLoss(actor, { ...JULY, basis: "CASH" });
    expect(cash.total).toBe(pl.expenses.totals[0]);
  });

  it("Journal: every entry balances; the cash basis adds marked adjustment groups", async () => {
    const accrual = await getJournalReport(actor, JULY);
    expect(accrual.entries).toHaveLength(8);
    expect(accrual.entries.every((e) => !e.cashBasisAdjustment && e.totalDebit === e.totalCredit)).toBe(true);
    expect(accrual.totalDebit).toBe("196250.00");
    expect(accrual.totalCredit).toBe("196250.00");
    const invoice = accrual.entries[1];
    expect([invoice.documentType, invoice.date, invoice.lines.map((l) => [l.accountCode, l.partyName, l.debit, l.credit])]).toEqual([
      "INVOICE", "2026-07-10", [["1200", "Karim Stores", "12500.00", ""], ["4100", "Karim Stores", "", "10000.00"], ["4000", "Karim Stores", "", "2500.00"]],
    ]);

    const cash = await getJournalReport(actor, { ...JULY, basis: "CASH" });
    const adjustments = cash.entries.filter((e) => e.cashBasisAdjustment);
    // Two invoices and the bill on their dates, the payment and the bill payment on theirs
    // (each payment's own "unapplied" lines net to nil on the day it is applied).
    expect(adjustments.map((e) => [e.documentType, e.date])).toEqual([
      ["INVOICE", "2026-07-10"], ["INVOICE", "2026-07-14"], ["BILL", "2026-07-15"],
      ["INVOICE", "2026-07-20"], ["PAYMENT", "2026-07-20"], ["BILL", "2026-07-25"], ["BILL_PAYMENT", "2026-07-25"],
    ]);
    expect(cash.entries.every((e) => e.totalDebit === e.totalCredit)).toBe(true);
    expect(cash.totalDebit).toBe(cash.totalCredit);
    expect(cash.entries.filter((e) => !e.cashBasisAdjustment)).toHaveLength(8); // the ledger entries are all still there
  });

  it("Transaction Detail by Account: period lines with a running total, on both bases", async () => {
    const accrual = await getTransactionDetail(actor, { ...JULY, accountId: acc["4100"] });
    expect(accrual.accounts).toHaveLength(1);
    expect(accrual.accounts[0].lines.map((l) => [l.date, l.documentType, l.partyName, l.credit, l.balance])).toEqual([["2026-07-10", "INVOICE", "Karim Stores", "10000.00", "-10000.00"]]);
    const cash = await getTransactionDetail(actor, { ...JULY, basis: "CASH", accountId: acc["4100"] });
    expect(cash.accounts[0].lines.map((l) => [l.date, l.debit, l.credit, l.balance, l.cashBasisAdjustment])).toEqual([
      ["2026-07-10", "", "10000.00", "-10000.00", false],
      ["2026-07-10", "10000.00", "", "0.00", true],
      ["2026-07-20", "", "4000.00", "-4000.00", true],
    ]);
    expect(cash.accounts[0].net).toBe("-4000.00");
    // All accounts: the net movements are the Profit and Loss figures, and debits equal credits.
    const all = await getTransactionDetail(actor, { ...JULY, basis: "CASH" });
    expect(all.totalDebit).toBe(all.totalCredit);
    expect(all.accounts.find((a) => a.code === "6100")?.net).toBe("15000.00");
    expect(all.accounts.find((a) => a.code === "2000")?.net).toBe("-10000.00"); // residual AP for the asset line (H5)
    await expectAppError(getTransactionDetail(actor, { ...JULY, accountId: "not-an-id" }), "NOT_FOUND");
    await expectAppError(getJournalReport(actor, { from: "2026-08-01", to: "2026-07-01" }), "VALIDATION");
  });

  it("another company sees nothing (J2)", async () => {
    const other = await makeCompany();
    expect((await getJournalReport(other.actor, JULY)).entries).toEqual([]);
    expect((await getSalesByCustomer(other.actor, JULY)).total).toBe("0.00");
  });
});

describe("saved reports (H2)", () => {
  it("saves the settings, keeps dates only when asked, and lists own and shared reports", async () => {
    const c = await makeCompany();
    const viewer = await makeMember(c.actor, "VIEW_ONLY");
    await saveReport(c.actor, { reportKey: "profit-and-loss", name: "Cash P&L", params: { from: "2026-07-01", to: "2026-07-31", basis: "CASH", compare: "PRIOR_YEAR", evil: "x" } });
    await saveReport(c.actor, { reportKey: "balance-sheet", name: "June year end", params: { asOf: "2026-06-30", basis: "ACCRUAL" }, keepDates: true, isShared: true });
    await saveReport(viewer, { reportKey: "trial-balance", name: "My TB", params: { asOf: "2026-06-30", basis: "CASH" } });

    const mine = await listSavedReports(c.actor);
    expect(mine.map((r) => [r.name, r.href, r.isShared, r.mine])).toEqual([
      ["June year end", "balance-sheet?asOf=2026-06-30&basis=ACCRUAL", true, true],
      ["Cash P&L", "profit-and-loss?basis=CASH&compare=PRIOR_YEAR", false, true], // dates and unknown settings dropped
    ]);
    // The viewer sees the shared one and their own, not the owner's private one.
    const theirs = await listSavedReports(viewer);
    expect(theirs.map((r) => [r.name, r.mine, r.canDelete])).toEqual([["June year end", false, false], ["My TB", true, true]]);
  });

  it("enforces names, sharing rights, ownership and tenancy", async () => {
    const c = await makeCompany();
    const viewer = await makeMember(c.actor, "VIEW_ONLY");
    const accountant = await makeMember(c.actor, "ACCOUNTANT");
    const priv = await saveReport(c.actor, { reportKey: "journal", name: "Private", params: { basis: "CASH" } });
    const shared = await saveReport(c.actor, { reportKey: "journal", name: "Shared", params: { basis: "CASH" }, isShared: true });
    await expectAppError(saveReport(c.actor, { reportKey: "journal", name: "Private", params: {} }), "CONFLICT", "already have a saved");
    await expectAppError(saveReport(c.actor, { reportKey: "journal", name: "  ", params: {} }), "VALIDATION", "name");
    await expectAppError(saveReport(c.actor, { reportKey: "nope" as never, name: "X", params: {} }), "VALIDATION");
    await expectAppError(saveReport(viewer, { reportKey: "journal", name: "Mine", params: {}, isShared: true }), "FORBIDDEN", "share");
    // Somebody else's private report cannot be seen or deleted; a shared one needs reports.manage.
    await expectAppError(deleteSavedReport(viewer, priv.id), "NOT_FOUND");
    await expectAppError(deleteSavedReport(viewer, shared.id), "FORBIDDEN");
    await deleteSavedReport(accountant, shared.id);
    const other = await makeCompany();
    await expectAppError(deleteSavedReport(other.actor, priv.id), "NOT_FOUND");
    expect(await listSavedReports(other.actor)).toEqual([]);
    await deleteSavedReport(c.actor, priv.id);
    expect(await listSavedReports(c.actor)).toEqual([]);
  });
});
