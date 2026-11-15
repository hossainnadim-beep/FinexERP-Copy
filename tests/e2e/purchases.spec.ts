import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 4 user flows: vendor → bill → partial payment → vendor credit applied
 * → expense and cheque → AP ageing and integrity → void payment → prepayment
 * → permissions.
 */

const PASSWORD = `e2e-${randomUUID()}`; // test-only credentials, generated per run
const run = randomUUID().slice(0, 8);
const owner = { email: `purch-${run}@example.test` };
const viewer = { email: `purch-viewer-${run}@example.test` };
let base = "";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/companies$/);
}

async function line(page: Page, n: number, account: string, amount: string, description?: string) {
  await page.getByLabel(`Line ${n} account`).selectOption({ label: account });
  if (description) await page.getByLabel(`Line ${n} description`).fill(description);
  await page.getByLabel(`Line ${n} amount`).fill(amount);
}

const alert = (page: Page) => page.locator("main").getByRole("alert");

async function openDoc(page: Page, type: string, docNo: string) {
  await page.goto(`${base}/purchases?type=${type}`);
  await page.getByTestId(`doc-${type}-${docNo}`).getByRole("link").click();
  await page.waitForURL(/\/purchases\/[0-9a-f-]{36}/);
  await expect(page.getByTestId("doc-status")).toBeVisible();
}

const integrityOk = async (page: Page) => {
  await page.goto(`${base}/settings/data-integrity?asOf=2026-12-31`);
  await expect(page.getByTestId("integrity-panel").getByRole("status")).toContainText("All checks passed");
};

test.describe.configure({ mode: "serial" });

test("set up company and vendors", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Pina Purchases");
  await page.getByLabel("Firm or business name").fill("Purchases Test Firm");
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Company name").fill("Padma Trading Ltd");
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  base = new URL(page.url()).pathname;

  await page.getByRole("link", { name: "Vendors" }).click();
  await page.getByRole("link", { name: "New vendor" }).click();
  await page.getByLabel("Vendor display name").fill("Landlord Ltd");
  await page.getByLabel("Address").fill("5 Gulshan Avenue, Dhaka");
  await page.getByLabel("Default terms").selectOption({ label: "Net 30" });
  await page.getByLabel("BIN").fill("000987654-0101");
  await page.getByRole("button", { name: "Create vendor" }).click();
  await expect(page.getByRole("heading", { name: "Landlord Ltd" })).toBeVisible();

  await page.goto(`${base}/vendors/new`);
  await page.getByLabel("Vendor display name").fill("Landlord Ltd");
  await page.getByRole("button", { name: "Create vendor" }).click();
  await expect(alert(page)).toHaveText('A vendor named "Landlord Ltd" already exists.');

  await page.goto(`${base}/vendors/new`);
  await page.getByLabel("Vendor display name").fill("Stationery House");
  await page.getByRole("button", { name: "Create vendor" }).click();
  await expect(page.getByRole("heading", { name: "Stationery House" })).toBeVisible();
});

test("bill: terms set the due date, posting is Dr expense / Cr Accounts Payable", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/purchases/new/bill`);
  await page.getByLabel("Vendor", { exact: true }).selectOption({ label: "Landlord Ltd" });
  await page.getByLabel("Bill date").fill("2026-07-01");
  await page.getByLabel("Terms").selectOption({ label: "Net 30" });
  await expect(page.getByLabel("Due date")).toHaveValue("2026-07-31");
  await page.getByLabel("Vendor's bill no.").fill("LL-0701");
  await line(page, 1, "6100 Rent", "30000", "July rent");
  await page.getByRole("button", { name: "Add line" }).click();
  await line(page, 2, "6120 Office Supplies and Stationery", "5000.50");
  await expect(page.getByTestId("doc-total")).toHaveText("35,000.50");
  await page.getByRole("button", { name: "Save bill" }).click();

  await expect(page.getByRole("heading", { name: "Bill 1", exact: true })).toBeVisible();
  await expect(page.getByTestId("doc-status")).toHaveText("Overdue");
  await expect(page.getByTestId("balance-due")).toHaveText("35,000.50");
  const entry = page.getByTestId("entry-1");
  await expect(entry).toContainText("6100 Rent");
  await expect(entry).toContainText("6120 Office Supplies and Stationery");
  await expect(entry).toContainText("2000 Accounts Payable");
  await expect(entry).toContainText("Landlord Ltd");

  // Validation: a control account cannot be used on a line.
  await page.goto(`${base}/purchases/new/bill`);
  await page.getByLabel("Vendor", { exact: true }).selectOption({ label: "Landlord Ltd" });
  await expect(page.getByLabel("Line 1 account").locator("option", { hasText: "Accounts Payable" })).toHaveCount(0);
  await page.getByLabel("Line 1 amount").fill("100");
  await page.getByRole("button", { name: "Save bill" }).click();
  await expect(alert(page)).toContainText("Choose an account on every line");
  await integrityOk(page);
});

test("pay the bill in part, apply a vendor credit, then the balance ties to AP ageing", async ({ page }) => {
  await login(page, owner.email);
  await openDoc(page, "BILL", "1");
  await page.getByRole("link", { name: "Pay bill" }).click();
  await expect(page.getByLabel("Amount paid (BDT)")).toHaveValue("35000.50");
  await page.getByLabel("Payment for bill 1").fill("10000");
  await expect(page.getByTestId("amount-to-apply")).toHaveText("10,000.00");
  await page.getByLabel("Pay from").selectOption({ label: "1100 Bank – Current Account" });
  await page.getByLabel("Payment date").fill("2026-08-05");
  await page.getByLabel("Cheque / reference no.").fill("CHQ-0042");
  await page.getByRole("button", { name: "Save bill payment" }).click();
  await expect(page.getByRole("heading", { name: "Bill payment 1", exact: true })).toBeVisible();
  await expect(page.getByTestId("ledger-entries")).toContainText("2000 Accounts Payable");
  await expect(page.getByTestId("ledger-entries")).toContainText("1100 Bank");

  await openDoc(page, "BILL", "1");
  await expect(page.getByTestId("doc-status")).toHaveText("Overdue");
  await expect(page.getByTestId("balance-due")).toHaveText("25,000.50");
  await expect(page.getByTestId("applications")).toContainText("Bill payment 1");

  // Vendor credit of 2,000, applied to the bill.
  await page.goto(`${base}/purchases/new/vendor-credit`);
  await page.getByLabel("Vendor", { exact: true }).selectOption({ label: "Landlord Ltd" });
  await page.getByLabel("Credit date").fill("2026-08-10");
  await line(page, 1, "6100 Rent", "2000", "Rent rebate");
  await page.getByRole("button", { name: "Save vendor credit" }).click();
  await expect(page.getByTestId("unapplied")).toHaveText("2,000.00");
  await expect(page.getByTestId("ledger-entries")).toContainText("2000 Accounts Payable");

  await openDoc(page, "BILL", "1");
  const apply = page.getByTestId("apply-credits");
  await apply.getByLabel("Use Vendor credit 1").check();
  await apply.getByLabel("Apply on").fill("2026-08-20");
  await apply.getByRole("button", { name: "Apply credits" }).click();
  // Once no credit is left the panel disappears; the bill shows the result.
  await expect(page.getByTestId("balance-due")).toHaveText("23,000.50");
  await expect(page.getByTestId("apply-credits")).toHaveCount(0);
  await expect(page.getByTestId("applications")).toContainText("Paid by Vendor credit 1");

  await page.goto(`${base}/reports/ap-ageing?asOf=2026-09-15`);
  await expect(page.getByTestId("ageing-Landlord Ltd")).toContainText("23,000.50");
  await expect(page.getByTestId("ageing-total")).toHaveText("23,000.50");
  await integrityOk(page);
  await expect(page.getByTestId("ap-reconciliation")).toContainText("23,000.50");
  await page.goto(`${base}/vendors`);
  await expect(page.getByTestId("vendor-Landlord Ltd")).toContainText("23,000.50");
});

test("expense by bank and a cheque post straight to the bank — no Accounts Payable", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/purchases/new/expense`);
  await page.getByLabel("Payment date").fill("2026-08-12");
  await page.getByLabel("Paid from").selectOption({ label: "1000 Cash on Hand" });
  await line(page, 1, "6120 Office Supplies and Stationery", "750", "Printer paper");
  await page.getByRole("button", { name: "Save expense" }).click();
  await expect(page.getByRole("heading", { name: "Expense 1", exact: true })).toBeVisible();
  await expect(page.getByTestId("doc-status")).toHaveText("Paid");
  const entry = page.getByTestId("ledger-entries");
  await expect(entry).toContainText("1000 Cash on Hand");
  await expect(entry).not.toContainText("Accounts Payable");

  await page.goto(`${base}/purchases/new/cheque`);
  await page.getByLabel("Payee (optional)").selectOption({ label: "Stationery House" });
  await page.getByLabel("Cheque date").fill("2026-08-14");
  await expect(page.getByLabel("Paid from").locator("option", { hasText: "Visa" })).toHaveCount(0);
  await page.getByLabel("Paid from").selectOption({ label: "1100 Bank – Current Account" });
  await page.getByLabel("Cheque no.").fill("000231");
  await line(page, 1, "6120 Office Supplies and Stationery", "1250");
  await page.getByRole("button", { name: "Save cheque" }).click();
  await expect(page.getByRole("heading", { name: "Cheque 1", exact: true })).toBeVisible();
  await expect(page.getByTestId("ledger-entries")).toContainText("1100 Bank");

  // AP is untouched by paid-at-once documents.
  await page.goto(`${base}/reports/ap-ageing?asOf=2026-12-31`);
  await expect(page.getByTestId("ageing-total")).toHaveText("23,000.50");
  await integrityOk(page);
});

test("void a payment, edit the bill, over-payment is held as a vendor credit", async ({ page }) => {
  await login(page, owner.email);
  await openDoc(page, "BILL_PAYMENT", "1");
  await page.getByRole("button", { name: "Void", exact: true }).click();
  await expect(page.getByTestId("doc-status")).toHaveText("Void");
  await openDoc(page, "BILL", "1");
  await expect(page.getByTestId("balance-due")).toHaveText("33,000.50"); // 35,000.50 − 2,000 credit

  // Edit: reduce the rent line; entries are reversed and reposted.
  await page.getByLabel("Line 1 amount").fill("29000");
  await page.getByRole("button", { name: "Save bill" }).click();
  await expect(page.getByTestId("balance-due")).toHaveText("32,000.50");
  await expect(page.getByTestId("ledger-entries")).toContainText("Reversal");

  // Pay more than is owed: the rest stays as a credit with the vendor.
  await page.goto(`${base}/purchases/new/pay-bills?vendor=`);
  await page.getByLabel("Vendor", { exact: true }).selectOption({ label: "Landlord Ltd" });
  await page.waitForURL(/vendor=[0-9a-f-]{36}/);
  await page.getByLabel("Payment for bill 1").fill("32000.50");
  await page.getByLabel("Amount paid (BDT)").fill("33000.50");
  await expect(page.getByTestId("amount-to-credit")).toContainText("1,000.00");
  await page.getByLabel("Pay from").selectOption({ label: "1100 Bank – Current Account" });
  await page.getByRole("button", { name: "Save bill payment" }).click();
  await expect(page.getByTestId("unapplied")).toHaveText("1,000.00");
  await page.goto(`${base}/reports/vendor-balances?asOf=2026-12-31`);
  await expect(page.getByTestId("vendor-balances")).toContainText("-1,000.00");
  await integrityOk(page);
});

test("a View-only user sees purchases but cannot enter them", async ({ page }) => {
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
  await page.goto(`${base}/purchases`);
  await expect(page.getByTestId("doc-BILL-1")).toBeVisible();
  await expect(page.getByRole("link", { name: "Bill", exact: true })).toHaveCount(0);
  expect((await page.goto(`${base}/purchases/new/bill`))?.status()).toBe(404);
  expect((await page.goto(`${base}/vendors/new`))?.status()).toBe(404);
  await openDoc(page, "BILL", "1");
  await expect(page.getByRole("button", { name: "Save bill" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Pay bill" })).toHaveCount(0);
  await page.goto(`${base}/reports/ap-ageing?asOf=2026-12-31`);
  await expect(page.getByTestId("ageing-total")).toBeVisible();
});
