import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 2 user flows: post a journal → Trial Balance → General Ledger
 * drill-down → edit (reverse + repost) → void → closing date lock with
 * override → audit log → Data Integrity → role restrictions.
 */

const PASSWORD = `e2e-${randomUUID()}`; // test-only credentials, generated per run
const CLOSING_PASSWORD = `close-${randomUUID()}`;
const run = randomUUID().slice(0, 8);
const owner = { name: "Laila Ledger", email: `ledger-${run}@example.test` };
const viewer = { name: "Vik Viewer", email: `ledger-viewer-${run}@example.test` };
let base = "";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/companies$/);
}

async function fillLine(page: Page, n: number, account: string, side: "debit" | "credit", amount: string) {
  await page.getByLabel(`Line ${n} account`).selectOption({ label: account });
  await page.getByLabel(`Line ${n} ${side}`).fill(amount);
}

const alert = (page: Page) => page.locator("main").getByRole("alert");

test.describe.configure({ mode: "serial" });

test("set up a company", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Your name").fill(owner.name);
  await page.getByLabel("Firm or business name").fill("Ledger Test Firm");
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Company name").fill("Padma Trading Ltd");
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  base = new URL(page.url()).pathname;
});

test("post a journal: live balance check, then the posted entry", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/journals`);
  await expect(page.getByText("No journal entries yet.")).toBeVisible();
  await page.getByRole("link", { name: "New journal" }).click();

  await page.getByLabel("Journal date").fill("2026-07-01");
  await page.getByLabel("Memo").fill("Capital introduced");
  await fillLine(page, 1, "1100 Bank – Current Account", "debit", "500000");
  await expect(page.getByTestId("balance-status")).toContainText("Out of balance by 5,00,000.00 (debits exceed credits)");
  await fillLine(page, 2, "3000 Share Capital", "credit", "499999");
  await expect(page.getByTestId("balance-status")).toContainText("Out of balance by 1.00");

  // The server refuses an unbalanced journal even if the user presses Post.
  await page.getByRole("button", { name: "Post journal" }).click();
  await expect(alert(page)).toContainText("The entry is not balanced: debits 500000, credits 499999, difference 1.");

  await expect(page.getByLabel("Memo")).toHaveValue("Capital introduced"); // nothing typed is lost on an error
  await page.getByLabel("Line 2 credit").fill("500000");
  await expect(page.getByTestId("balance-status")).toHaveText("Balanced");
  await expect(page.getByTestId("total-debit")).toHaveText("5,00,000.00");
  await page.getByRole("button", { name: "Post journal" }).click();

  await expect(page.getByRole("heading", { name: "Journal 1", exact: true })).toBeVisible();
  await expect(page.getByTestId("journal-status")).toHaveText("Posted");
  await expect(page.getByTestId("entry-1")).toContainText("Current");
  await expect(page.getByTestId("entry-1")).toContainText("1100 Bank – Current Account");
  await expect(page.getByTestId("entry-1")).toContainText("5,00,000.00");
  // AR and AP cannot be picked on a manual journal yet.
  await expect(page.getByLabel("Line 1 account").locator("option", { hasText: "Accounts Receivable" })).toHaveCount(0);
});

test("Trial Balance ties, and drills down to the General Ledger and the journal", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/journals/new`);
  await page.getByLabel("Memo").fill("July rent");
  await fillLine(page, 1, "6100 Rent", "debit", "30000");
  await fillLine(page, 2, "1100 Bank – Current Account", "credit", "30000");
  // The date goes in last and is checked: typed before the form has loaded, it is replaced by today's date.
  await page.getByLabel("Journal date").fill("2026-07-05");
  await expect(page.getByLabel("Journal date")).toHaveValue("2026-07-05");
  await page.getByRole("button", { name: "Post journal" }).click();
  await expect(page.getByRole("heading", { name: "Journal 2", exact: true })).toBeVisible();

  await page.goto(`${base}/reports/trial-balance?asOf=2026-07-31`);
  await expect(page.getByTestId("report-basis")).toHaveText("Accrual basis");
  await expect(page.getByText("As at 31/07/2026")).toBeVisible();
  await expect(page.getByTestId("tb-1100")).toContainText("4,70,000.00");
  await expect(page.getByTestId("tb-3000")).toContainText("5,00,000.00");
  await expect(page.getByTestId("tb-6100")).toContainText("30,000.00");
  await expect(page.getByTestId("tb-total-debit")).toHaveText("5,00,000.00");
  await expect(page.getByTestId("tb-total-credit")).toHaveText("5,00,000.00");
  await expect(page.getByText("Abnormal balance")).toHaveCount(0);

  // account → ledger lines → source document
  await page.getByTestId("tb-1100").getByRole("link").click();
  await expect(page).toHaveURL(/general-ledger/);
  const bank = page.getByTestId("gl-1100");
  await expect(bank.getByTestId("gl-opening")).toHaveText("0.00");
  await expect(bank).toContainText("Capital introduced");
  await expect(bank).toContainText("July rent");
  await expect(bank.getByTestId("gl-closing")).toHaveText("4,70,000.00 Dr");
  await bank.getByRole("link", { name: "Journal 2" }).click();
  await expect(page.getByRole("heading", { name: "Journal 2", exact: true })).toBeVisible();

  // Before the first transaction the report is empty.
  await page.goto(`${base}/reports/trial-balance?asOf=2026-06-30`);
  await expect(page.getByText("No transactions up to this date.")).toBeVisible();
});

test("editing reverses the old entry and posts a new one; voiding posts a reversal", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/journals`);
  await page.getByTestId("journal-2").getByRole("link").click();
  await page.getByLabel("Line 1 debit").fill("25000");
  await page.getByLabel("Line 2 credit").fill("25000");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toContainText("Journal saved");

  await expect(page.getByTestId("entry-2")).toContainText("Reversed by entry 3");
  await expect(page.getByTestId("entry-2")).toContainText("30,000.00"); // the original is still there, unchanged
  await expect(page.getByTestId("entry-3")).toContainText("Reversal of entry 2");
  await expect(page.getByTestId("entry-4")).toContainText("Version 2");
  await expect(page.getByTestId("entry-4")).toContainText("Current");
  await expect(page.getByTestId("entry-4")).toContainText("25,000.00");

  await page.goto(`${base}/reports/trial-balance?asOf=2026-07-31`);
  await expect(page.getByTestId("tb-6100")).toContainText("25,000.00");
  await expect(page.getByTestId("tb-1100")).toContainText("4,75,000.00");

  await page.goto(`${base}/journals`);
  await page.getByTestId("journal-2").getByRole("link").click();
  await page.getByRole("button", { name: "Void journal" }).click();
  await expect(page.getByRole("status")).toContainText("Journal voided");
  await expect(page.getByTestId("journal-status")).toHaveText("Void");
  await expect(page.getByTestId("entry-5")).toContainText("Reversal of entry 4");
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);

  await page.goto(`${base}/reports/trial-balance?asOf=2026-07-31`);
  await expect(page.getByTestId("tb-6100")).toHaveCount(0);
  await expect(page.getByTestId("tb-total-debit")).toHaveText("5,00,000.00");
  await page.goto(`${base}/journals`);
  await expect(page.getByTestId("journal-2")).toContainText("Void");
});

test("closing date: locked without the override, allowed and logged with it", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/settings/closing`);
  await expect(page.getByTestId("closing-status")).toHaveText("The books are open");
  await page.getByLabel("Closing date").fill("2026-07-31");
  await page.getByRole("button", { name: "Save closing date" }).click();
  await expect(alert(page)).toContainText("Set a closing password");
  await expect(page.getByLabel("Closing date")).toHaveValue("2026-07-31");
  await page.getByLabel("Closing password").fill(CLOSING_PASSWORD);
  await page.getByRole("button", { name: "Save closing date" }).click();
  await expect(page.getByTestId("closing-status")).toHaveText("Books are closed up to 31/07/2026");

  await page.goto(`${base}/journals/new`);
  await page.getByLabel("Journal date").fill("2026-07-20");
  await fillLine(page, 1, "6110 Utilities", "debit", "1200");
  await fillLine(page, 2, "1100 Bank – Current Account", "credit", "1200");
  await expect(page.getByText("The books are closed up to")).toBeVisible();
  await page.getByRole("button", { name: "Post journal" }).click();
  await expect(alert(page)).toContainText("The books are closed up to 2026-07-31");

  await page.getByLabel("Closing password").fill("not-the-password");
  await page.getByLabel("Reason for the change").fill("Late utility bill");
  await page.getByRole("button", { name: "Post journal" }).click();
  await expect(alert(page)).toContainText("The closing password is incorrect.");

  await expect(page.getByLabel("Reason for the change")).toHaveValue("Late utility bill"); // kept after the error
  await page.getByLabel("Closing password").fill(CLOSING_PASSWORD);
  await page.getByRole("button", { name: "Post journal" }).click();
  await expect(page.getByRole("status")).toContainText("Journal saved");

  // A date after the closing date needs no override.
  await page.goto(`${base}/journals/new`);
  await page.getByLabel("Journal date").fill("2026-08-01");
  await expect(page.getByText("The books are closed up to")).toHaveCount(0);

  await page.goto(`${base}/settings/audit-log`);
  await expect(page.getByText(/Closing-date override: posted on 2026-07-20 .* Reason: Late utility bill/)).toBeVisible();
  await expect(page.getByText("Closed the books up to 2026-07-31 (closing password set)")).toBeVisible();
  await expect(page.getByText(/Voided journal 2 \(reversing entry 5\)/)).toBeVisible();
  await expect(page.getByText(/Edited journal 2/)).toBeVisible();
  await expect(page.locator("body")).not.toContainText(CLOSING_PASSWORD);
});

test("Data Integrity screen confirms the books balance", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/settings/data-integrity?asOf=2026-12-31`);
  const panel = page.getByTestId("integrity-panel");
  await expect(panel.getByRole("status")).toContainText("All checks passed");
  await expect(panel).toContainText("4,98,800.00"); // assets: 5,00,000 − 1,200
  await expect(panel).toContainText("-1,200.00"); // loss not yet closed
});

test("a View-only user can read journals and reports but cannot post", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/settings/users`);
  await page.getByLabel("Email").fill(viewer.email);
  await page.getByLabel("Role", { exact: true }).last().selectOption("VIEW_ONLY");
  await page.getByLabel("Name").fill(viewer.name);
  await page.getByLabel("Temporary password").fill(PASSWORD);
  await page.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByRole("status")).toHaveText("User added.");
  await page.getByRole("button", { name: "Sign out" }).click();

  await login(page, viewer.email);
  await page.goto(`${base}/journals`);
  await expect(page.getByRole("link", { name: "New journal" })).toHaveCount(0);
  expect((await page.goto(`${base}/journals/new`))?.status()).toBe(404);
  expect((await page.goto(`${base}/settings/data-integrity`))?.status()).toBe(404);

  await page.goto(`${base}/journals`);
  await page.getByTestId("journal-1").getByRole("link").click();
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Void journal" })).toHaveCount(0);
  await expect(page.getByLabel("Line 1 debit")).toBeDisabled();

  await page.goto(`${base}/reports/trial-balance?asOf=2026-12-31`);
  await expect(page.getByTestId("tb-total-debit")).toHaveText("5,00,000.00");
  await page.goto(`${base}/settings/closing`);
  await expect(page.getByText("Only an Admin can change the closing date.")).toBeVisible();
});
