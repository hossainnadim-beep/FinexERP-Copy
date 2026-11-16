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
  await page.getByLabel("Journal date").fill(date);
  await page.getByLabel("Memo").fill("Reports test");
  await page.getByLabel("Line 1 account").selectOption({ label: debit });
  await page.getByLabel("Line 1 debit").fill(amount);
  await page.getByLabel("Line 2 account").selectOption({ label: credit });
  await page.getByLabel("Line 2 credit").fill(amount);
  await expect(page.getByTestId("balance-status")).toHaveText("Balanced");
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
