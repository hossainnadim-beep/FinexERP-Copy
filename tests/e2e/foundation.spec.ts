import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 1 user flows, end to end in a real browser:
 * register → create company → Chart of Accounts → settings → tax switches →
 * audit log → users and roles → tenant isolation → company switching.
 */

const PASSWORD = `e2e-${randomUUID()}`; // test-only credential, generated per run
const run = randomUUID().slice(0, 8);
const owner = { name: "Imran Owner", email: `owner-${run}@example.test`, firm: "E2E Bookkeeping" };
const viewer = { name: "Vera Viewer", email: `viewer-${run}@example.test` };
const outsider = { name: "Omar Outsider", email: `outsider-${run}@example.test`, firm: "Other Firm" };

let companyUrl = "";

async function register(page: Page, u: { name: string; email: string; firm: string }) {
  await page.goto("/register");
  await page.getByLabel("Your name").fill(u.name);
  await page.getByLabel("Firm or business name").fill(u.firm);
  await page.getByLabel("Email").fill(u.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/companies$/);
}

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/companies$/);
}

test.describe.configure({ mode: "serial" });

test("pages require a login", async ({ page }) => {
  await page.goto("/companies");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email").fill("nobody@example.test");
  await page.getByLabel("Password").fill("wrong-password-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("main").getByRole("alert")).toHaveText("Incorrect email or password.");
  await expect(page.getByLabel("Email")).toHaveValue("nobody@example.test"); // the form keeps what was typed
});

test("register, create a Bangladesh company and see its default Chart of Accounts", async ({ page }) => {
  await register(page, owner);
  await expect(page.getByText("No companies yet")).toBeVisible();

  await page.getByLabel("Company name").fill("Dhaka Traders Ltd");
  await expect(page.getByLabel("Country")).toHaveValue("BD");
  await expect(page.getByLabel("Home currency")).toHaveValue("BDT");
  await expect(page.getByLabel("Fiscal year")).toHaveValue("7");
  await page.getByRole("button", { name: "Create company" }).click();

  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  companyUrl = new URL(page.url()).pathname;
  await expect(page.getByTestId("current-company")).toHaveText("Dhaka Traders Ltd");
  await expect(page.getByTestId("current-role")).toHaveText("Admin");
  await expect(page.getByText("1 July – 30 June")).toBeVisible();

  await page.getByRole("link", { name: "Chart of Accounts", exact: true }).click();
  await expect(page.getByTestId("account-1200")).toContainText("Accounts Receivable");
  await expect(page.getByTestId("account-1200")).toContainText("System");
  await expect(page.getByTestId("account-1110")).toContainText("bKash");
  await expect(page.getByTestId("account-1590")).toContainText("Contra");
  // Tax is OFF by default: no VAT accounts anywhere.
  await expect(page.getByText("Output VAT Payable")).toHaveCount(0);
  // System accounts offer no "Make inactive" action.
  await expect(page.getByTestId("account-1200").getByRole("button")).toHaveCount(0);
});

test("add, reject a duplicate, edit and deactivate an account", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${companyUrl}/accounts/new`);
  await page.getByLabel("Detail type").selectOption({ label: "Savings account" });
  await expect(page.getByText("Account type: Bank")).toBeVisible();
  await expect(page.getByLabel("Financial statement line")).toHaveValue("CASH_AND_CASH_EQUIVALENTS");
  await page.getByLabel("Code").fill("1105");
  await page.getByLabel("Name").fill("Bank – Savings");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(new RegExp(`${companyUrl}/accounts$`));
  await expect(page.getByTestId("account-1105")).toContainText("Bank – Savings");

  await page.goto(`${companyUrl}/accounts/new`);
  await page.getByLabel("Detail type").selectOption({ label: "Rent" });
  await page.getByLabel("Code").fill("1105");
  await page.getByLabel("Name").fill("Duplicate");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.locator("main").getByRole("alert")).toHaveText("Account code 1105 is already in use.");

  await page.goto(`${companyUrl}/accounts`);
  await page.getByRole("link", { name: "Bank – Savings" }).click();
  await page.getByLabel("Name").fill("Bank – Savings (DBBL)");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByTestId("account-1105")).toContainText("Bank – Savings (DBBL)");

  await page.getByTestId("account-1105").getByRole("button", { name: "Make inactive" }).click();
  await expect(page.getByTestId("account-1105")).toHaveCount(0);
  await page.getByRole("link", { name: "Show inactive" }).click();
  await expect(page.getByTestId("account-1105")).toContainText("Inactive");
  await page.getByTestId("account-1105").getByRole("button", { name: "Make active" }).click();
  await expect(page.getByTestId("account-1105")).not.toContainText("Inactive");
});

test("company settings save and persist; registration numbers are optional", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${companyUrl}/settings`);
  await expect(page.getByLabel("Number format")).toHaveValue("SOUTH_ASIAN");
  await expect(page.getByLabel("Interest paid")).toHaveValue("OPERATING");
  await page.getByLabel("BIN (VAT registration)").fill("000123456-0101");
  await page.getByLabel("Accounting method (report default)").selectOption("CASH");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toHaveText("Settings saved.");
  // The form keeps showing what was saved, without a reload…
  await expect(page.getByLabel("BIN (VAT registration)")).toHaveValue("000123456-0101");
  await expect(page.getByLabel("Accounting method (report default)")).toHaveValue("CASH");
  // …and the values are really stored.
  await page.reload();
  await expect(page.getByLabel("BIN (VAT registration)")).toHaveValue("000123456-0101");
  await expect(page.getByLabel("Accounting method (report default)")).toHaveValue("CASH");
  await expect(page.getByLabel("e-TIN")).toHaveValue("");
});

test("tax switches: VDS needs VAT; switching VAT on creates its accounts; all is audited", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${companyUrl}/settings/features`);
  for (const code of ["VAT", "VDS", "MUSHAK", "WITHHOLDING"]) {
    await expect(page.getByTestId(`feature-${code}`).getByText("Off", { exact: true })).toBeVisible();
  }
  await page.getByRole("button", { name: "Switch on VAT Deducted at Source (VDS)" }).click();
  await expect(page.getByTestId("feature-VDS").getByRole("alert")).toHaveText("Switch on VAT and Supplementary Duty first.");

  await page.getByRole("button", { name: "Switch on VAT and Supplementary Duty" }).click();
  await expect(page.getByTestId("feature-VAT").getByText("On", { exact: true })).toBeVisible();

  await page.goto(`${companyUrl}/accounts`);
  await expect(page.getByTestId("account-2310")).toContainText("Output VAT Payable");
  await expect(page.getByTestId("account-1450")).toContainText("Input VAT Receivable");

  await page.goto(`${companyUrl}/settings/audit-log`);
  await expect(page.getByText(/Switched on VAT and Supplementary Duty from .*; created 6 account\(s\)/)).toBeVisible();
  await expect(page.getByText("Changed company settings: accountingMethod, bin")).toBeVisible();
  await expect(page.getByText("Created account 1105 Bank – Savings")).toBeVisible();
  await expect(page.getByText("Imran Owner").first()).toBeVisible();
});

test("a View-only user can look but not change, and cannot reach admin pages", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${companyUrl}/settings/users`);
  await page.getByLabel("Email").fill(viewer.email);
  await page.getByLabel("Role", { exact: true }).last().selectOption("VIEW_ONLY");
  await page.getByLabel("Name").fill(viewer.name);
  await page.getByLabel("Temporary password").fill(PASSWORD);
  await page.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByRole("status")).toHaveText("User added.");
  await expect(page.getByRole("cell", { name: viewer.email })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await login(page, viewer.email);
  await expect(page.getByTestId("company-list")).toContainText("View only");
  await expect(page.getByText("New company")).toHaveCount(0); // not an organization owner
  await page.getByRole("link", { name: /Dhaka Traders Ltd/ }).click();
  await expect(page.getByTestId("current-role")).toHaveText("View only");
  await expect(page.getByRole("link", { name: "Users" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Audit log" })).toHaveCount(0);

  await page.goto(`${companyUrl}/accounts`);
  await expect(page.getByTestId("account-1200")).toBeVisible();
  await expect(page.getByRole("link", { name: "New account" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Make inactive" })).toHaveCount(0);

  for (const path of ["/accounts/new", "/settings/users", "/settings/audit-log"]) {
    const res = await page.goto(`${companyUrl}${path}`);
    expect(res?.status(), path).toBe(404);
  }
  await page.goto(`${companyUrl}/settings`);
  await expect(page.getByText("Only an Admin can change company settings.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save settings" })).toHaveCount(0);
  await page.goto(`${companyUrl}/settings/features`);
  await expect(page.getByRole("button", { name: /Switch o/ })).toHaveCount(0);
});

test("another firm cannot see or open this company", async ({ page }) => {
  await register(page, outsider);
  await expect(page.getByText("Dhaka Traders Ltd")).toHaveCount(0);
  for (const path of ["", "/accounts", "/settings", "/settings/audit-log"]) {
    const res = await page.goto(`${companyUrl}${path}`);
    expect(res?.status(), path || "/").toBe(404);
  }
});

test("one login, many companies: each company has its own books", async ({ page }) => {
  await login(page, owner.email);
  await page.getByLabel("Company name").fill("Global Exports Inc");
  await page.getByLabel("Country").selectOption("GENERIC");
  await expect(page.getByLabel("Home currency")).toHaveValue("USD");
  await expect(page.getByLabel("Fiscal year")).toHaveValue("1");
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page.getByTestId("current-company")).toHaveText("Global Exports Inc");

  await page.getByRole("link", { name: "Chart of Accounts", exact: true }).click();
  await expect(page.getByTestId("account-1200")).toBeVisible();
  await expect(page.getByTestId("account-1105")).toHaveCount(0); // the other company's account
  await expect(page.getByTestId("account-1110")).toHaveCount(0); // no bKash outside Bangladesh
  await expect(page.getByTestId("account-2310")).toHaveCount(0); // no VAT accounts

  await page.getByRole("link", { name: "Switch company" }).click();
  await expect(page.getByTestId("company-list").getByRole("link")).toHaveCount(2);
  await page.getByRole("link", { name: /Dhaka Traders Ltd/ }).click();
  await expect(page.getByTestId("current-company")).toHaveText("Dhaka Traders Ltd");
});
