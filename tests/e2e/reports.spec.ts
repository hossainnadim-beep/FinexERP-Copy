import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 7 step 1 user flows: Profit and Loss and Balance Sheet (QBO layout,
 * accrual), comparatives, and drill-down to the General Ledger.
 */

const PASSWORD = `e2e-${randomUUID()}`; // test-only credentials, generated per run
const run = randomUUID().slice(0, 8);
const owner = { name: "Rina Reports", email: `reports-${run}@example.test` };
let base = "";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/companies$/);
}

async function postJournal(page: Page, date: string, debit: string, credit: string, amount: string) {
  await page.goto(`${base}/journals/new`);
  await page.getByLabel("Memo").fill("Reports test");
  await page.getByLabel("Line 1 account").selectOption({ label: debit });
  await page.getByLabel("Line 1 debit").fill(amount);
  await page.getByLabel("Line 2 account").selectOption({ label: credit });
  await page.getByLabel("Line 2 credit").fill(amount);
  await expect(page.getByTestId("balance-status")).toHaveText("Balanced");
  // The date goes in last, once the form is interactive, and is checked: a date typed
  // before the form has loaded can be replaced by today's date.
  await page.getByLabel("Journal date").fill(date);
  await expect(page.getByLabel("Journal date")).toHaveValue(date);
  await page.getByRole("button", { name: "Post journal" }).click();
  await expect(page.getByTestId("journal-status")).toHaveText("Posted");
}

test.describe.configure({ mode: "serial" });

test("set up a company with a year of transactions", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/register");
  await page.getByLabel("Your name").fill(owner.name);
  await page.getByLabel("Firm or business name").fill("Reports Test Firm");
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Company name").fill("Meghna Reports Ltd");
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  base = new URL(page.url()).pathname;

  await postJournal(page, "2025-07-01", "1100 Bank – Current Account", "3000 Share Capital", "1000000");
  await postJournal(page, "2025-12-10", "1100 Bank – Current Account", "4000 Sales", "300000");
  await postJournal(page, "2025-12-15", "5000 Cost of Goods Sold", "1100 Bank – Current Account", "100000");
  await postJournal(page, "2026-01-05", "6100 Rent", "1100 Bank – Current Account", "120000");
  await postJournal(page, "2026-08-01", "1100 Bank – Current Account", "4000 Sales", "50000");
});

test("Profit and Loss: QBO subtotals, basis label, comparative and drill-down", async ({ page }) => {
  await login(page);
  await page.goto(base);
  await page.getByRole("link", { name: "Profit and Loss" }).click();
  await page.getByLabel("From", { exact: true }).fill("2025-07-01");
  await page.getByLabel("To", { exact: true }).fill("2026-06-30");
  await page.getByRole("button", { name: "Run report" }).click();

  await expect(page.getByTestId("report-basis")).toHaveText("Accrual basis");
  const pl = page.getByTestId("profit-and-loss");
  await expect(pl.getByTestId("total-income")).toContainText("3,00,000.00");
  await expect(pl.getByTestId("gross-profit")).toContainText("2,00,000.00");
  await expect(pl.getByTestId("net-operating-income")).toContainText("80,000.00");
  await expect(pl.getByTestId("net-income")).toContainText("80,000.00");

  // Comparative: the following year next to this one.
  await page.getByLabel("From", { exact: true }).fill("2026-07-01");
  await page.getByLabel("To", { exact: true }).fill("2027-06-30");
  await page.getByLabel("Compare with").selectOption("PRIOR_YEAR");
  await page.getByRole("button", { name: "Run report" }).click();
  await expect(pl.getByTestId("net-income")).toContainText("50,000.00");
  await expect(pl.getByTestId("net-income")).toContainText("80,000.00");
  await expect(pl.locator("thead")).toContainText("01/07/2025 – 30/06/2026");

  // Drill-down: account → General Ledger for the period.
  await pl.getByRole("link", { name: "Sales" }).click();
  await expect(page).toHaveURL(/reports\/general-ledger\?from=2026-07-01&to=2027-06-30&account=/);
  await expect(page.locator("main")).toContainText("50,000.00");
});

test("Balance Sheet: ties, Retained Earnings after year end, Net Income opens the Profit and Loss", async ({ page }) => {
  await login(page);
  await page.goto(`${base}/reports/balance-sheet?asOf=2026-08-31&compare=PRIOR_YEAR`);

  await expect(page.getByTestId("report-basis")).toHaveText("Accrual basis");
  const bs = page.getByTestId("balance-sheet");
  await expect(bs.getByTestId("total-assets")).toContainText("11,30,000.00");
  await expect(bs.getByTestId("total-assets")).toContainText("10,00,000.00"); // 31/08/2025
  await expect(bs.getByTestId("total-liabilities-and-equity")).toContainText("11,30,000.00");
  await expect(bs.getByTestId("row-3100")).toContainText("80,000.00"); // last year's profit, no closing entry
  await expect(bs.getByTestId("row-Net Income")).toContainText("50,000.00");

  await bs.getByRole("link", { name: "Net Income" }).click();
  await expect(page).toHaveURL(/reports\/profit-and-loss\?from=2026-07-01&to=2026-08-31/);
  await expect(page.getByTestId("net-income")).toContainText("50,000.00");
});

test("Cash/Accrual toggle: an unpaid invoice counts on the accrual basis only, then follows the payment", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page);
  // A customer, a service and an unpaid invoice of 20,000.
  await page.goto(`${base}/customers/new`);
  await page.getByLabel("Customer display name").fill("Jamuna Stores");
  await page.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: "Jamuna Stores" })).toBeVisible();
  await page.goto(`${base}/items/new`);
  await page.getByLabel("Name").fill("Consulting");
  await page.getByLabel("Sales price / rate").fill("20000");
  await page.getByLabel("Income account").selectOption({ label: "4100 Service Revenue" });
  await page.getByRole("button", { name: "Create item" }).click();
  await expect(page.getByTestId("item-Consulting")).toContainText("4100 Service Revenue");
  await page.goto(`${base}/sales/new/invoice`);
  await page.getByLabel("Customer", { exact: true }).selectOption({ label: "Jamuna Stores" });
  await page.getByLabel("Invoice date").fill("2026-09-10");
  await page.getByLabel("Line 1 product or service").selectOption({ label: "Consulting" });
  await page.getByLabel("Line 1 quantity").fill("1");
  await expect(page.getByTestId("doc-total")).toHaveText("20,000.00");
  await page.getByRole("button", { name: "Save invoice" }).click();
  await expect(page.getByRole("heading", { name: "Invoice 1", exact: true })).toBeVisible();

  const url = (report: string, basis: string) => `${base}/reports/${report}&basis=${basis}`;
  // Accrual: the invoice is income and a receivable.
  await page.goto(url("profit-and-loss?from=2026-09-01&to=2026-09-30", "ACCRUAL"));
  await expect(page.getByTestId("report-basis")).toHaveText("Accrual basis");
  await expect(page.getByTestId("net-income")).toContainText("20,000.00");
  // Cash: nothing received yet, and the report says what it is.
  await page.getByLabel("Accounting method").selectOption("CASH");
  await page.getByRole("button", { name: "Run report" }).click();
  await expect(page.getByTestId("report-basis")).toHaveText("Cash basis");
  await expect(page.getByText("No income or expenses in this period.")).toBeVisible();
  await expect(page.getByTestId("cash-basis-note")).toContainText("not an IFRS statement");

  // The cash-basis Balance Sheet still ties and shows no receivable.
  await page.goto(url("balance-sheet?asOf=2026-09-30", "CASH"));
  await expect(page.getByTestId("report-basis")).toHaveText("Cash basis");
  await expect(page.getByTestId("balance-sheet").getByTestId("total-assets")).toContainText("11,30,000.00");
  await expect(page.getByTestId("balance-sheet").getByTestId("row-1200")).toHaveCount(0);
  await page.goto(url("balance-sheet?asOf=2026-09-30", "ACCRUAL"));
  await expect(page.getByTestId("balance-sheet").getByTestId("row-1200")).toContainText("20,000.00");
  await expect(page.getByTestId("balance-sheet").getByTestId("total-assets")).toContainText("11,50,000.00");

  // Trial Balance on the cash basis balances too.
  await page.goto(url("trial-balance?asOf=2026-09-30", "CASH"));
  await expect(page.getByTestId("report-basis")).toHaveText("Cash basis");
  await expect(page.getByTestId("tb-total-debit")).toHaveText(await page.getByTestId("tb-total-credit").innerText());
  await expect(page.getByTestId("tb-1200")).toHaveCount(0);
});

test("IFRS statements: Financial Position ties, Profit or Loss by function, Changes in Equity, notes drill-down", async ({ page }) => {
  await login(page);
  await page.goto(base);
  await page.getByRole("link", { name: "Financial Position" }).click();
  await page.getByLabel("As at").fill("2026-06-30");
  await page.getByLabel("Comparative").selectOption("NONE");
  await page.getByRole("button", { name: "Run report" }).click();
  await expect(page.getByTestId("report-basis")).toContainText("IFRS (IAS 1)");
  const sfp = page.getByTestId("ifrs-financial-position");
  await expect(sfp.getByTestId("ifrs-ca:CASH_AND_CASH_EQUIVALENTS")).toContainText("10,80,000.00");
  await expect(sfp.getByTestId("ifrs-totalAssets")).toContainText("10,80,000.00");
  await expect(sfp.getByTestId("ifrs-eq:SHARE_CAPITAL")).toContainText("10,00,000.00");
  await expect(sfp.getByTestId("ifrs-eq:PROFIT")).toContainText("80,000.00");
  await expect(sfp.getByTestId("ifrs-totalEquityAndLiabilities")).toContainText("10,80,000.00");

  // Profit or loss with the previous year beside it (IFRS requires comparatives).
  await page.goto(`${base}/reports/ifrs/profit-or-loss?from=2026-07-01&to=2027-06-30`);
  const pl = page.getByTestId("ifrs-profit-or-loss");
  await expect(pl.locator("thead")).toContainText("01/07/2025 – 30/06/2026");
  await expect(pl.getByTestId("ifrs-REVENUE")).toContainText("3,00,000.00");
  await expect(pl.getByTestId("ifrs-COST_OF_SALES")).toContainText("(1,00,000.00)"); // expenses in brackets
  await expect(pl.getByTestId("ifrs-grossProfit")).toContainText("2,00,000.00");
  await expect(pl.getByTestId("ifrs-profit")).toContainText("80,000.00");
  await expect(pl.getByTestId("ifrs-totalComprehensiveIncome")).toContainText("80,000.00");

  // Line → note with the accounts behind it → General Ledger.
  await pl.getByRole("link", { name: "Revenue" }).click();
  await expect(page).toHaveURL(/reports\/ifrs\/notes\?from=2026-07-01&to=2027-06-30/);
  await expect(page.getByTestId("note-expenses-by-nature").getByTestId("ifrs-totalOperatingExpenses")).toContainText("2,20,000.00");
  const note = page.getByTestId("note-REVENUE");
  await expect(note).toContainText("4000");
  await note.getByRole("link", { name: "Sales", exact: true }).click();
  await expect(page).toHaveURL(/reports\/general-ledger\?from=2026-07-01&to=2027-06-30&account=/);

  // Changes in equity: last year's closing balance is this year's opening balance.
  await page.goto(`${base}/reports/ifrs/changes-in-equity?from=2026-07-01&to=2027-06-30`);
  const first = page.getByTestId("soce-period-0");
  await expect(first.getByTestId("soce-capitalIntroduced")).toContainText("10,00,000.00");
  await expect(first.getByTestId("soce-closing")).toContainText("10,80,000.00");
  await expect(page.getByTestId("soce-period-1").getByTestId("soce-opening")).toContainText("10,80,000.00");
});

test("Statement of Cash Flows: indirect and direct methods tie to the cash in the Statement of Financial Position", async ({ page }) => {
  await login(page);
  await page.goto(base);
  await page.getByRole("link", { name: "Cash Flows" }).click();
  await page.getByLabel("From", { exact: true }).fill("2025-07-01");
  await page.getByLabel("To", { exact: true }).fill("2026-06-30");
  await page.getByLabel("Comparative").selectOption("NONE");
  await page.getByRole("button", { name: "Run report" }).click();

  await expect(page.getByTestId("report-basis")).toContainText("Indirect method");
  const cf = page.getByTestId("ifrs-cash-flows");
  await expect(cf.getByTestId("ifrs-profitBeforeTax")).toContainText("80,000.00");
  await expect(cf.getByTestId("ifrs-netOperating")).toContainText("80,000.00");
  await expect(cf.getByTestId("ifrs-FINANCING:SHARE_CAPITAL:in")).toContainText("10,00,000.00");
  await expect(cf.getByTestId("ifrs-netFinancing")).toContainText("10,00,000.00");
  await expect(cf.getByTestId("ifrs-closingCash")).toContainText("10,80,000.00"); // = cash in the Statement of Financial Position

  // Direct method: same totals, different operating lines; accounts shown for drill-down.
  await page.getByLabel("Method").selectOption("DIRECT");
  await page.getByLabel("Show accounts").check();
  await page.getByRole("button", { name: "Run report" }).click();
  await expect(page.getByTestId("report-basis")).toContainText("Direct method");
  await expect(cf.getByTestId("ifrs-receiptsFromCustomers")).toContainText("3,00,000.00");
  await expect(cf.getByTestId("ifrs-paymentsToSuppliersAndEmployees")).toContainText("(2,20,000.00)");
  await expect(cf.getByTestId("ifrs-netOperating")).toContainText("80,000.00");
  await expect(cf.getByTestId("ifrs-closingCash")).toContainText("10,80,000.00");
  await cf.getByTestId("cf-account-receiptsFromCustomers-4000").getByRole("link", { name: "Sales" }).click();
  await expect(page).toHaveURL(/reports\/general-ledger\?from=2025-07-01&to=2026-06-30&account=/);
});

test("list reports and saved reports: Journal, Transaction Detail, Sales by Customer, save and reopen on the cash basis", async ({ page }) => {
  await login(page);
  // Journal for the new fiscal year: the August sale and the unpaid September invoice.
  await page.goto(`${base}/reports/journal?from=2026-07-01&to=2026-09-30&basis=ACCRUAL`);
  await expect(page.getByTestId("report-basis")).toHaveText("Accrual basis");
  await expect(page.getByTestId("journal-total-debit")).toHaveText("70,000.00");
  await expect(page.getByTestId("journal-total-credit")).toHaveText("70,000.00");
  await expect(page.getByTestId("journal-report")).toContainText("Jamuna Stores");

  await page.goto(`${base}/reports/transaction-detail?from=2026-07-01&to=2026-09-30&basis=ACCRUAL`);
  await expect(page.getByTestId("td-4100")).toContainText("20,000.00");
  await page.getByTestId("td-4100").getByRole("link", { name: "Invoice 1" }).click();
  await expect(page.getByRole("heading", { name: "Invoice 1", exact: true })).toBeVisible(); // drill-down to the source document

  // Sales by Customer: accrual counts the unpaid invoice, cash does not.
  await page.goto(base);
  await page.getByRole("link", { name: "Sales by customer" }).click();
  await page.getByLabel("From", { exact: true }).fill("2026-09-01");
  await page.getByLabel("To", { exact: true }).fill("2026-09-30");
  await page.getByLabel("Accounting method").selectOption("ACCRUAL");
  await page.getByRole("button", { name: "Run report" }).click();
  await expect(page.getByTestId("summary-Jamuna Stores")).toContainText("20,000.00");
  await expect(page.getByTestId("summary-total")).toHaveText("20,000.00");
  await page.getByLabel("Accounting method").selectOption("CASH");
  await page.getByRole("button", { name: "Run report" }).click();
  await expect(page.getByTestId("report-basis")).toHaveText("Cash basis");
  await expect(page.getByText("Nothing in this period.")).toBeVisible();

  // Save the customisation (the basis is saved; the dates are not) and reopen it.
  await page.getByText("Save customisation").click();
  await page.getByLabel("Name of saved report").fill("Cash sales by customer");
  await page.getByRole("button", { name: "Save report" }).click();
  await expect(page.getByTestId("save-report")).toContainText('Saved as "Cash sales by customer"');
  await page.getByRole("link", { name: "Saved reports" }).click();
  const saved = page.getByTestId("saved-Cash sales by customer");
  await expect(saved).toContainText("Sales by Customer Summary");
  await expect(saved).toContainText("Current");
  await expect(saved).toContainText("Only me");
  await saved.getByRole("link", { name: "Cash sales by customer" }).click();
  await expect(page).toHaveURL(/reports\/sales-by-customer\?basis=CASH$/);
  await expect(page.getByTestId("report-basis")).toHaveText("Cash basis");

  await page.getByRole("link", { name: "Saved reports" }).click();
  await page.getByTestId("saved-Cash sales by customer").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("No saved reports yet.")).toBeVisible();
});
