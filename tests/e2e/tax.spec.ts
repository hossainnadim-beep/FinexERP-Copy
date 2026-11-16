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
