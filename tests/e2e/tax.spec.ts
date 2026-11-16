import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 6 step 1 user flows: tax is invisible until VAT is switched on; then an admin
 * enters tax codes and effective-dated rates (none are built in); overlaps are refused;
 * a View-only user can look but not change.
 */

const PASSWORD = `e2e-${randomUUID()}`; // test-only credentials, generated per run
const run = randomUUID().slice(0, 8);
const owner = { email: `tax-${run}@example.test` };
const viewer = { email: `tax-viewer-${run}@example.test` };
let base = "";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/companies$/);
}

test.describe.configure({ mode: "serial" });

test("with VAT off there is no tax menu and the tax page explains why", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Tania Tax");
  await page.getByLabel("Firm or business name").fill("Tax Test Firm");
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Company name").fill("Padma Textiles Ltd");
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  base = new URL(page.url()).pathname;

  await expect(page.getByRole("link", { name: /Tax codes/ })).toHaveCount(0);
  await page.goto(`${base}/tax`);
  await expect(page.getByText("VAT is switched off, so there is nothing to set up.")).toBeVisible();
});

test("switch VAT on, add a code and effective-dated rates, overlaps refused", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/settings/features`);
  await page.locator("#date-VAT").fill("2026-07-01"); // VAT applies from this date forward only (L0.4)
  await page.getByRole("button", { name: "Switch on VAT and Supplementary Duty" }).click();
  await expect(page.getByTestId("feature-VAT").getByText("On", { exact: true })).toBeVisible();

  await page.goto(`${base}/tax`);
  await expect(page.getByText("No tax codes yet.")).toBeVisible(); // no rates or codes ship with the app
  await page.getByRole("link", { name: "New tax code" }).click();
  await page.getByLabel("Code").fill("STD");
  await page.getByLabel("Name").fill("Standard rate");
  await page.getByRole("button", { name: "Create tax code" }).click();
  await expect(page.getByRole("heading", { name: "STD — Standard rate" })).toBeVisible();

  const add = page.getByTestId("rate-new");
  await add.getByLabel("Rate").fill("10");
  await add.getByLabel("From").fill("2025-07-01");
  await add.getByLabel("To (optional)").fill("2026-06-30");
  await add.getByRole("button", { name: "Add rate" }).click();
  await expect(page.getByTestId("rate-row")).toHaveCount(1);

  await page.getByTestId("rate-new").getByLabel("Rate").fill("12");
  await page.getByTestId("rate-new").getByLabel("From").fill("2026-01-01");
  await page.getByTestId("rate-new").getByRole("button", { name: "Add rate" }).click();
  await expect(page.getByTestId("rate-new").getByRole("alert")).toContainText("overlap");

  await page.getByTestId("rate-new").getByLabel("Rate").fill("15");
  await page.getByTestId("rate-new").getByLabel("From").fill("2026-07-01");
  await page.getByTestId("rate-new").getByRole("button", { name: "Add rate" }).click();
  await expect(page.getByTestId("rate-row")).toHaveCount(2);

  await page.goto(`${base}/tax`);
  await expect(page.getByTestId("tax-code-STD")).toContainText("Standard");
  await page.goto(`${base}/settings/audit-log`);
  await expect(page.getByText("Created tax code STD Standard rate")).toBeVisible();
});

test("zero-rated codes carry no rate; a View-only user can look but not change", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/tax/new`);
  await page.getByLabel("Code").fill("EXP");
  await page.getByLabel("Name").fill("Export");
  await page.getByLabel("Kind").selectOption("ZERO_RATED");
  await page.getByRole("button", { name: "Create tax code" }).click();
  await expect(page.getByText("A zero-rated or exempt code carries no rate.")).toBeVisible();

  await page.goto(`${base}/settings/users`);
  await page.getByLabel("Email").fill(viewer.email);
  await page.getByLabel("Role", { exact: true }).last().selectOption("VIEW_ONLY");
  await page.getByLabel("Name").fill("Vera Viewer");
  await page.getByLabel("Temporary password").fill(PASSWORD);
  await page.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByRole("status")).toHaveText("User added.");
  await page.getByRole("button", { name: "Sign out" }).click();

  await login(page, viewer.email);
  await page.getByRole("link", { name: /Padma Textiles/ }).click();
  await page.goto(`${base}/tax`);
  await expect(page.getByTestId("tax-code-STD")).toBeVisible();
  await expect(page.getByRole("link", { name: "New tax code" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save tax settings" })).toHaveCount(0);
  await page.goto(`${base}/tax/new`);
  await expect(page.getByRole("button", { name: "Create tax code" })).toHaveCount(0);
});

test("invoice with VAT: tax column, live totals, posts Cr Output VAT; inclusive pricing; books tie", async ({ page }) => {
  await login(page, owner.email);
  await page.getByRole("link", { name: /Padma Textiles/ }).click();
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

  await page.goto(`${base}/sales/new/invoice`);
  await page.getByLabel("Customer", { exact: true }).selectOption({ label: "Karim Stores" });
  await page.getByLabel("Invoice date").fill("2026-08-10");
  await page.getByLabel("Line 1 product or service").selectOption({ label: "Consulting" });
  await page.getByLabel("Line 1 quantity").fill("2");
  await page.getByLabel("Line 1 tax").selectOption({ label: "STD — Standard rate" });
  await expect(page.getByTestId("tax-vat")).toHaveText("300.00");
  await expect(page.getByTestId("tax-subtotal")).toHaveText("2,000.00");
  await expect(page.getByTestId("doc-total")).toHaveText("2,300.00");
  await page.getByRole("button", { name: "Save invoice" }).click();
  await expect(page.getByRole("heading", { name: "Invoice 1", exact: true })).toBeVisible();
  const entry = page.getByTestId("entry-1");
  await expect(entry).toContainText("1200 Accounts Receivable");
  await expect(entry).toContainText("2310 Output VAT Payable");
  await expect(page.getByTestId("balance-due")).toHaveText("2,300.00");

  // tax-inclusive: the typed rate already contains the VAT
  await page.goto(`${base}/sales/new/invoice`);
  await page.getByLabel("Customer", { exact: true }).selectOption({ label: "Karim Stores" });
  await page.getByLabel("Invoice date").fill("2026-08-11");
  await page.getByLabel("Line 1 product or service").selectOption({ label: "Consulting" });
  await page.getByLabel("Line 1 rate").fill("1150");
  await page.getByLabel("Amounts are").selectOption("INCLUSIVE");
  await page.getByLabel("Line 1 tax").selectOption({ label: "STD — Standard rate" });
  await expect(page.getByTestId("tax-subtotal")).toHaveText("1,000.00");
  await expect(page.getByTestId("tax-vat")).toHaveText("150.00");
  await expect(page.getByTestId("doc-total")).toHaveText("1,150.00");
  await page.getByRole("button", { name: "Save invoice" }).click();
  await expect(page.getByTestId("balance-due")).toHaveText("1,150.00");

  // a line with no tax code is still fine (tax is optional per line)
  await page.goto(`${base}/sales/new/invoice`);
  await page.getByLabel("Customer", { exact: true }).selectOption({ label: "Karim Stores" });
  await page.getByLabel("Invoice date").fill("2026-08-12");
  await page.getByLabel("Line 1 product or service").selectOption({ label: "Consulting" });
  await page.getByRole("button", { name: "Save invoice" }).click();
  await expect(page.getByTestId("balance-due")).toHaveText("1,000.00");

  await page.goto(`${base}/settings/data-integrity?asOf=2026-12-31`);
  await expect(page.getByTestId("integrity-panel").getByRole("status")).toContainText("All checks passed");
});

test("bill with VAT: rebatable flag decides Input VAT vs cost", async ({ page }) => {
  await login(page, owner.email);
  await page.getByRole("link", { name: /Padma Textiles/ }).click();
  await page.goto(`${base}/vendors/new`);
  await page.getByLabel("Vendor display name").fill("Landlord Ltd");
  await page.getByRole("button", { name: "Create vendor" }).click();
  await expect(page.getByRole("heading", { name: "Landlord Ltd" })).toBeVisible();

  await page.goto(`${base}/purchases/new/bill`);
  await page.getByLabel("Vendor", { exact: true }).selectOption({ label: "Landlord Ltd" });
  await page.getByLabel("Bill date").fill("2026-08-12");
  await page.getByLabel("Line 1 account").selectOption({ label: "6100 Rent" });
  await page.getByLabel("Line 1 amount").fill("10000");
  await page.getByLabel("Line 1 tax").selectOption({ label: "STD — Standard rate" });
  await expect(page.getByTestId("tax-vat")).toHaveText("1,500.00");
  await expect(page.getByTestId("doc-total")).toHaveText("11,500.00");
  await page.getByRole("button", { name: "Save bill" }).click();
  await expect(page.getByRole("heading", { name: "Bill 1", exact: true })).toBeVisible();
  await expect(page.getByTestId("ledger-entries")).toContainText("1450 Input VAT Receivable");

  await page.goto(`${base}/purchases/new/bill`);
  await page.getByLabel("Vendor", { exact: true }).selectOption({ label: "Landlord Ltd" });
  await page.getByLabel("Bill date").fill("2026-08-13");
  await page.getByLabel("Line 1 account").selectOption({ label: "6100 Rent" });
  await page.getByLabel("Line 1 amount").fill("1000");
  await page.getByLabel("Line 1 tax").selectOption({ label: "STD — Standard rate" });
  await page.getByLabel("Line 1 VAT rebatable").uncheck();
  await page.getByRole("button", { name: "Save bill" }).click();
  await expect(page.getByRole("heading", { name: "Bill 2", exact: true })).toBeVisible();
  await expect(page.getByTestId("ledger-entries")).not.toContainText("Input VAT Receivable");

  await page.goto(`${base}/settings/data-integrity?asOf=2026-12-31`);
  await expect(page.getByTestId("integrity-panel").getByRole("status")).toContainText("All checks passed");
});

test("a company that never switched VAT on sees no tax fields on invoices", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Nina NoTax");
  await page.getByLabel("Firm or business name").fill("No Tax Firm");
  await page.getByLabel("Email").fill(`notax-${run}@example.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Company name").fill("Plain Books Ltd");
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  const plain = new URL(page.url()).pathname;
  await page.goto(`${plain}/sales/new/invoice`);
  await expect(page.getByLabel("Line 1 product or service")).toBeVisible();
  await expect(page.getByLabel("Line 1 tax")).toHaveCount(0);
  await expect(page.getByLabel("Amounts are")).toHaveCount(0);
  await expect(page.getByTestId("tax-vat")).toHaveCount(0);
  await page.goto(`${plain}/purchases/new/bill`);
  await expect(page.getByLabel("Line 1 tax")).toHaveCount(0);
});
