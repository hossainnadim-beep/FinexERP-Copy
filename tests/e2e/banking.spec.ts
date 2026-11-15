import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 5 user flows: sales receipt → Undeposited Funds → bank deposit → import a CSV →
 * match and add from the bank feed → bank rule → transfer → reconcile (difference must be nil)
 * → report → locked documents → undo → permissions and integrity.
 */

const PASSWORD = `e2e-${randomUUID()}`; // test-only credentials, generated per run
const run = randomUUID().slice(0, 8);
const owner = { email: `bank-${run}@example.test` };
const viewer = { email: `bank-viewer-${run}@example.test` };
let base = "";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/companies$/);
}
const alert = (page: Page) => page.locator("main").getByRole("alert");
const integrityOk = async (page: Page) => {
  await page.goto(`${base}/settings/data-integrity?asOf=2026-12-31`);
  await expect(page.getByTestId("integrity-panel").getByRole("status")).toContainText("All checks passed");
};
async function bankAccountId(page: Page, label: string) {
  await page.goto(`${base}/banking`);
  const href = await page.getByTestId("bank-cards").locator("div.rounded-lg", { hasText: label }).getByRole("link", { name: "Bank feed" }).getAttribute("href");
  return href!.split("/").pop()!;
}

const CSV = [
  "Date,Particulars,Cheque No,Debit,Credit,Balance",
  "11/07/2026,CASH DEPOSIT SLIP 55,,,1000.00,1000.00",
  "12/07/2026,Landlord rent July,0042,300.00,,700.00",
  "13/07/2026,SERVICE CHARGE JULY,,25.50,,674.50",
  "14/07/2026,Mystery withdrawal,,10.00,,664.50",
].join("\n");

test.describe.configure({ mode: "serial" });

test("set up company, customer, item and a receipt held in Undeposited Funds", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Bina Banking");
  await page.getByLabel("Firm or business name").fill("Banking Test Firm");
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Company name").fill("Jamuna Traders Ltd");
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  base = new URL(page.url()).pathname;

  await page.goto(`${base}/customers/new`);
  await page.getByLabel("Customer display name").fill("Karim Stores");
  await page.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: "Karim Stores" })).toBeVisible();
  await page.goto(`${base}/items/new`);
  await page.getByLabel("Name").fill("Consulting");
  await page.getByLabel("Sales price / rate").fill("1000");
  await page.getByLabel("Income account").selectOption({ label: "4100 Service Revenue" });
  await page.getByRole("button", { name: "Create item" }).click();
  await expect(page.getByTestId("item-Consulting")).toBeVisible();

  await page.goto(`${base}/sales/new/sales-receipt`);
  await page.getByLabel("Sales receipt date").fill("2026-07-10");
  await page.getByLabel("Deposit to").selectOption({ label: "1190 Undeposited Funds" });
  await page.getByLabel("Line 1 product or service").selectOption({ label: "Consulting" });
  await page.getByLabel("Line 1 quantity").fill("1");
  await page.getByRole("button", { name: "Save sales receipt" }).click();
  await expect(page.getByTestId("ledger-entries")).toContainText("1190 Undeposited Funds");

  await page.goto(`${base}/banking`);
  await expect(page.getByTestId("undeposited-funds")).toContainText("1,000.00");
  await expect(page.getByTestId("bank-cards")).toContainText("1100 Bank");
});

test("make a bank deposit: the receipt leaves Undeposited Funds, the bank is debited", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/banking/deposits/new`);
  await page.getByLabel("Deposit to").selectOption({ label: "1100 Bank – Current Account" });
  await page.getByLabel("Deposit date").fill("2026-07-11");
  await page.getByLabel(/Deposit Sales receipt/).check();
  await expect(page.getByTestId("deposit-total")).toHaveText("1,000.00");
  await page.getByRole("button", { name: "Add line" }).click();
  await page.getByLabel("Account for line 1").selectOption({ label: "7000 Interest Income" });
  await page.getByLabel("Amount for line 1").fill("50");
  await expect(page.getByTestId("deposit-total")).toHaveText("1,050.00");
  await page.getByRole("button", { name: "Save deposit" }).click();
  await expect(page.getByTestId("ledger-entries")).toContainText("1100 Bank");
  await expect(page.getByTestId("ledger-entries")).toContainText("1190 Undeposited Funds");
  await expect(page.getByTestId("doc-status")).toHaveText("Posted");

  await page.goto(`${base}/banking`);
  await expect(page.getByTestId("undeposited-funds")).toContainText("0.00");
  await integrityOk(page);
  await expect(page.getByTestId("uf-reconciliation")).toContainText("0.00");
});

test("a deposited receipt is locked until the deposit is voided", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/sales?type=SALES_RECEIPT`);
  await page.getByTestId("doc-SALES_RECEIPT-1").getByRole("link").click();
  await page.getByRole("button", { name: "Void" }).click();
  await expect(alert(page)).toContainText("deposited in bank deposit");
});

test("import a CSV statement: preview, mapping, duplicates are skipped", async ({ page }) => {
  await login(page, owner.email);
  const bank = await bankAccountId(page, "1100 Bank");
  await page.goto(`${base}/banking/import?account=${bank}`);
  await page.locator("#file").setInputFiles({ name: "july.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
  await page.getByRole("button", { name: "Read file" }).click();
  const preview = page.getByTestId("import-preview");
  await expect(preview.getByTestId("import-summary")).toContainText("4 transaction(s)");
  await expect(preview.getByTestId("import-summary")).toContainText("4 new");
  await expect(page.getByLabel("Money out (withdrawal / debit) column")).toHaveValue("3");
  await page.getByRole("button", { name: "Import 4 transaction(s)" }).click();
  await expect(page.getByTestId("import-done")).toContainText("Imported 4 transaction(s)");

  // the same file again: everything is a duplicate
  await page.goto(`${base}/banking/import?account=${bank}`);
  await page.locator("#file").setInputFiles({ name: "july.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
  await page.getByRole("button", { name: "Read file" }).click();
  await expect(page.getByTestId("import-summary")).toContainText("4 already imported");
  await expect(page.getByRole("button", { name: /Import 0 transaction/ })).toBeDisabled();

  await page.goto(`${base}/banking/import?account=${bank}`);
  await page.locator("#file").setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from("Date,Particulars,Debit,Credit\n32/13/2026,x,1,\n") });
  await page.getByRole("button", { name: "Read file" }).click();
  await expect(page.getByTestId("import-issues")).toContainText("cannot be read");
});

test("match the deposit line, add the rent as an expense, categorise the fee with a rule", async ({ page }) => {
  await login(page, owner.email);
  const bank = await bankAccountId(page, "1100 Bank");

  // a rule that only suggests
  await page.goto(`${base}/banking/rules/new`);
  await page.getByLabel("Rule name").fill("Bank service charge");
  await page.getByLabel("Value of condition 1").fill("service charge");
  await page.getByLabel("Account of line 1").selectOption({ label: "6240 Bank Charges" });
  await page.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByTestId("rules-table")).toContainText("Bank service charge");

  await page.goto(`${base}/banking/${bank}`);
  await page.getByRole("button", { name: "Apply rules" }).click();
  const rows = page.getByTestId("feed-row");
  await expect(rows).toHaveCount(4);

  // the deposit of 1,050 is not on the statement; the 1,000 line is a pay-in slip → add as a deposit instead:
  const fee = rows.filter({ hasText: "SERVICE CHARGE JULY" });
  await expect(fee.getByTestId("rule-suggestion")).toContainText("Bank service charge");
  await fee.getByRole("button", { name: "Accept" }).click();
  await expect(rows).toHaveCount(3);

  const rent = rows.filter({ hasText: "Landlord rent July" });
  await rent.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByLabel("Category for line 1").selectOption({ label: "6100 Rent" });
  await page.getByRole("button", { name: "Add as expense" }).click();
  await expect(rows).toHaveCount(2);

  const slip = rows.filter({ hasText: "CASH DEPOSIT SLIP 55" });
  await slip.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByLabel("Category for line 1").selectOption({ label: "7100 Other Income" });
  await page.getByRole("button", { name: "Add as deposit" }).click();
  await expect(rows).toHaveCount(1);

  const mystery = rows.filter({ hasText: "Mystery withdrawal" });
  await mystery.getByRole("button", { name: "Exclude" }).click();
  await page.getByLabel("Reason for excluding").fill("personal");
  await page.getByRole("button", { name: "Exclude", exact: true }).last().click();
  await expect(page.getByTestId("feed-empty")).toBeVisible();

  await page.goto(`${base}/banking/${bank}?tab=done`);
  await expect(page.getByTestId("feed-table")).toContainText("Expense");
  await expect(page.getByTestId("feed-table")).toContainText("Bank deposit");
  await integrityOk(page);
});

test("undo an added line voids its transaction and returns it to review", async ({ page }) => {
  await login(page, owner.email);
  const bank = await bankAccountId(page, "1100 Bank");
  await page.goto(`${base}/banking/${bank}?tab=done`);
  await page.getByTestId("feed-row").filter({ hasText: "SERVICE CHARGE JULY" }).getByRole("button", { name: "Undo (void)" }).click();
  await expect(page.getByTestId("feed-row").filter({ hasText: "SERVICE CHARGE JULY" })).toHaveCount(0);
  await page.goto(`${base}/banking/${bank}`);
  await expect(page.getByTestId("feed-row").filter({ hasText: "SERVICE CHARGE JULY" })).toHaveCount(1);
});

test("transfer to bKash, then reconcile: the difference must reach exactly nil", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/banking/transfers/new`);
  await page.getByLabel("Transfer from").selectOption({ label: "1100 Bank – Current Account" });
  await page.getByLabel("Transfer to").selectOption({ label: "1110 bKash" });
  await page.getByLabel("Date").fill("2026-07-15");
  await page.getByLabel(/Amount/).fill("100");
  await page.getByRole("button", { name: "Save transfer" }).click();
  await expect(page.getByTestId("ledger-entries")).toContainText("1110 bKash");

  // Bank book: +1,050 deposit, +1,000 pay-in slip, −300 rent, −100 transfer = 1,650
  const bank = await bankAccountId(page, "1100 Bank");
  await page.goto(`${base}/banking/reconcile/${bank}`);
  await page.getByLabel("Statement ending date").fill("2026-07-31");
  await page.getByLabel("Statement ending balance").fill("1650");
  await page.getByRole("button", { name: "Start reconciling" }).click();
  await expect(page.getByTestId("rec-difference")).toHaveText("1,650.00");
  await expect(page.getByRole("button", { name: "Finish now" })).toBeDisabled();

  await page.getByRole("button", { name: "Tick all", exact: true }).click();
  await expect(page.getByTestId("rec-difference")).toHaveText("0.00");
  await page.getByLabel(/Clear Transfer/).click();
  await expect(page.getByTestId("rec-difference")).toHaveText("-100.00");
  await expect(page.getByRole("button", { name: "Finish now" })).toBeDisabled();
  await page.getByLabel(/Clear Transfer/).click();
  await expect(page.getByTestId("rec-difference")).toHaveText("0.00");
  await page.getByRole("button", { name: "Finish now" }).click();

  await expect(page.getByTestId("rec-report-summary")).toContainText("Cleared balance");
  await expect(page.getByTestId("rec-report-summary")).toContainText("1,650.00");
  await expect(page.getByTestId("rec-cleared")).toContainText("Transfer");
  await expect(page.getByTestId("rec-uncleared")).toContainText("None");
  await integrityOk(page);
  await expect(page.getByTestId("bank-reconciliation-check")).toContainText("still ties");
});

test("a reconciled transaction cannot be changed; undo releases it", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/purchases?type=EXPENSE`);
  await page.getByTestId("doc-EXPENSE-2").getByRole("link").click();
  await page.getByRole("button", { name: "Void" }).click();
  await expect(alert(page)).toContainText("bank reconciliation");

  const bank = await bankAccountId(page, "1100 Bank");
  await page.goto(`${base}/banking/reconcile/${bank}`);
  await expect(page.getByTestId("rec-history")).toContainText("Finished");
  await page.getByLabel("Reason", { exact: true }).fill("Statement date was wrong");
  await page.getByRole("button", { name: "Undo reconciliation" }).click();
  await expect(page.getByRole("status")).toContainText("Reconciliation undone");
  await integrityOk(page);
});

test("a View-only user sees banking but cannot import, reconcile or write rules", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/settings/users`);
  await page.getByLabel("Email").fill(viewer.email);
  await page.getByLabel("Role", { exact: true }).last().selectOption("VIEW_ONLY");
  await page.getByLabel("Name").fill("Vina Viewer");
  await page.getByLabel("Temporary password").fill(PASSWORD);
  await page.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByRole("status")).toHaveText("User added.");
  await page.getByRole("button", { name: "Sign out" }).click();

  await login(page, viewer.email);
  await page.goto(`${base}/banking`);
  await expect(page.getByTestId("bank-cards")).toBeVisible();
  await expect(page.getByRole("link", { name: "Import" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Reconcile" })).toHaveCount(0);
  expect((await page.goto(`${base}/banking/import`))?.status()).toBe(404);
  expect((await page.goto(`${base}/banking/rules`))?.status()).toBe(404);
  expect((await page.goto(`${base}/banking/deposits/new`))?.status()).toBe(404);
  const bank = await bankAccountId(page, "1100 Bank");
  expect((await page.goto(`${base}/banking/reconcile/${bank}`))?.status()).toBe(404);
  await page.goto(`${base}/banking/${bank}?tab=done`);
  await expect(page.getByTestId("feed-table")).toBeVisible();
  await expect(page.getByRole("button", { name: /Undo|Unmatch/ })).toHaveCount(0);
});
