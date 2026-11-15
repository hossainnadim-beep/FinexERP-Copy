import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 3 user flows: customer → item → invoice → partial payment → credit
 * note applied → sales receipt → AR ageing and integrity → void payment →
 * estimate converted → over-payment and refund → statement → permissions.
 */

const PASSWORD = `e2e-${randomUUID()}`; // test-only credentials, generated per run
const run = randomUUID().slice(0, 8);
const owner = { email: `sales-${run}@example.test` };
const viewer = { email: `sales-viewer-${run}@example.test` };
let base = "";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/companies$/);
}

async function line(page: Page, n: number, item: string, qty: string, rate?: string) {
  await page.getByLabel(`Line ${n} product or service`).selectOption({ label: item });
  await page.getByLabel(`Line ${n} quantity`).fill(qty);
  if (rate !== undefined) await page.getByLabel(`Line ${n} rate`).fill(rate);
}

const alert = (page: Page) => page.locator("main").getByRole("alert");

async function openDoc(page: Page, type: string, docNo: string) {
  await page.goto(`${base}/sales?type=${type}`);
  await page.getByTestId(`doc-${type}-${docNo}`).getByRole("link").click();
  await page.waitForURL(/\/sales\/[0-9a-f-]{36}/);
  await expect(page.getByTestId("doc-status")).toBeVisible();
}

test.describe.configure({ mode: "serial" });

test("set up company, customer and items", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Sami Sales");
  await page.getByLabel("Firm or business name").fill("Sales Test Firm");
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Company name").fill("Meghna Services Ltd");
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  base = new URL(page.url()).pathname;

  await page.getByRole("link", { name: "Customers" }).click();
  await page.getByRole("link", { name: "New customer" }).click();
  await page.getByLabel("Customer display name").fill("Karim Stores");
  await page.getByLabel("Billing address").fill("12 Motijheel, Dhaka");
  await page.getByLabel("Default terms").selectOption({ label: "Net 30" });
  await page.getByLabel("BIN").fill("000123456-0101");
  await page.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: "Karim Stores" })).toBeVisible();

  await page.goto(`${base}/customers/new`);
  await page.getByLabel("Customer display name").fill("Karim Stores");
  await page.getByRole("button", { name: "Create customer" }).click();
  await expect(alert(page)).toHaveText('A customer named "Karim Stores" already exists.');

  await page.goto(`${base}/items/new`);
  await page.getByLabel("Name").fill("Consulting");
  await page.getByLabel("Sales price / rate").fill("5000");
  await page.getByLabel("Description on sales forms").fill("Consulting services");
  await page.getByLabel("Income account").selectOption({ label: "4100 Service Revenue" });
  await page.getByRole("button", { name: "Create item" }).click();
  await expect(page.getByTestId("item-Consulting")).toContainText("4100 Service Revenue");

  await page.goto(`${base}/items/new`);
  await page.getByLabel("Type").selectOption("NON_INVENTORY");
  await page.getByLabel("Name").fill("Printed manual");
  await page.getByLabel("Sales price / rate").fill("333.3333");
  await page.getByLabel("Income account").selectOption({ label: "4000 Sales" });
  await page.getByRole("button", { name: "Create item" }).click();
  await expect(page.getByTestId("item-Printed manual")).toBeVisible();
});

test("invoice: terms set the due date, amounts compute exactly, posting is Dr AR / Cr income", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/sales/new/invoice`);
  await page.getByLabel("Customer", { exact: true }).selectOption({ label: "Karim Stores" });
  await expect(page.getByLabel("Billing address")).toHaveValue("12 Motijheel, Dhaka");
  await page.getByLabel("Invoice date").fill("2026-07-01");
  await page.getByLabel("Terms").selectOption({ label: "Net 30" });
  await expect(page.getByLabel("Due date")).toHaveValue("2026-07-31");

  await line(page, 1, "Consulting", "2");
  await expect(page.getByLabel("Line 1 rate")).toHaveValue("5000");
  await expect(page.getByLabel("Line 1 description")).toHaveValue("Consulting services");
  await expect(page.getByTestId("line-1-amount")).toHaveText("10,000.00");
  await page.getByRole("button", { name: "Add line" }).click();
  await line(page, 2, "Printed manual", "3"); // 3 × 333.3333 = 999.9999 → 1,000.00
  await expect(page.getByTestId("line-2-amount")).toHaveText("1,000.00");
  await expect(page.getByTestId("doc-total")).toHaveText("11,000.00");
  await page.getByRole("button", { name: "Save invoice" }).click();

  await expect(page.getByRole("heading", { name: "Invoice 1", exact: true })).toBeVisible();
  await expect(page.getByTestId("doc-status")).toHaveText("Overdue"); // due 31/07/2026, before today
  await expect(page.getByTestId("balance-due")).toHaveText("11,000.00");
  const entry = page.getByTestId("entry-1");
  await expect(entry).toContainText("1200 Accounts Receivable");
  await expect(entry).toContainText("Karim Stores");
  await expect(entry).toContainText("4100 Service Revenue");
  await expect(entry).toContainText("4000 Sales");
});

test("partial payment from the invoice, then a credit note applied to it", async ({ page }) => {
  await login(page, owner.email);
  await openDoc(page, "INVOICE", "1");
  await page.getByRole("link", { name: "Receive payment" }).click();
  await expect(page.getByLabel("Payment for invoice 1")).toHaveValue("11000.00");
  await expect(page.getByLabel("Amount received (BDT)")).toHaveValue("11000.00");
  await page.getByLabel("Payment date").fill("2026-07-15");
  await page.getByLabel("Payment for invoice 1").fill("4000");
  await expect(page.getByLabel("Amount received (BDT)")).toHaveValue("4000.00");
  await page.getByLabel("Deposit to").selectOption({ label: "1100 Bank – Current Account" });
  await page.getByLabel("Payment method").selectOption("Bank transfer (BEFTN)");
  await page.getByRole("button", { name: "Save payment" }).click();
  await expect(page.getByRole("heading", { name: "Payment 1", exact: true })).toBeVisible();
  await expect(page.getByTestId("ledger-entries")).toContainText("1100 Bank – Current Account");
  await expect(page.getByTestId("applications")).toContainText("Applied to Invoice 1");

  await openDoc(page, "INVOICE", "1");
  await expect(page.getByTestId("doc-status")).toHaveText("Overdue");
  await expect(page.getByTestId("balance-due")).toHaveText("7,000.00");

  await page.goto(`${base}/sales/new/credit-note`);
  await page.getByLabel("Customer", { exact: true }).selectOption({ label: "Karim Stores" });
  await page.getByLabel("Credit note date").fill("2026-07-20");
  await line(page, 1, "Consulting", "0.2");
  await expect(page.getByTestId("doc-total")).toHaveText("1,000.00");
  await page.getByRole("button", { name: "Save credit note" }).click();
  await expect(page.getByTestId("unapplied")).toHaveText("1,000.00");
  await expect(page.getByTestId("ledger-entries")).toContainText("4100 Service Revenue"); // Dr income, Cr AR

  await openDoc(page, "INVOICE", "1");
  const apply = page.getByTestId("apply-credits");
  await apply.getByLabel("Use Credit note 1").check();
  await apply.getByLabel("Apply on").fill("2026-07-20");
  await apply.getByRole("button", { name: "Apply credits" }).click();
  // Once no credit is left the panel disappears; the invoice shows the result.
  await expect(page.getByTestId("balance-due")).toHaveText("6,000.00");
  await expect(page.getByTestId("apply-credits")).toHaveCount(0);
  await expect(page.getByTestId("applications")).toContainText("Paid by Credit note 1");
});

test("sales receipt to bKash, then AR ageing and the integrity check agree", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/sales/new/sales-receipt`);
  await page.getByLabel("Sales receipt date").fill("2026-07-21");
  await page.getByLabel("Deposit to").selectOption({ label: "1110 bKash" });
  await page.getByLabel("Payment method").selectOption("bKash");
  await line(page, 1, "Printed manual", "1", "500");
  await page.getByRole("button", { name: "Save sales receipt" }).click();
  await expect(page.getByTestId("ledger-entries")).toContainText("1110 bKash");
  await expect(page.getByTestId("ledger-entries")).not.toContainText("Accounts Receivable");

  await page.goto(`${base}/reports/ar-ageing?asOf=2026-09-15`);
  await expect(page.getByTestId("ageing-Karim Stores")).toContainText("6,000.00");
  await expect(page.getByTestId("ageing-total")).toHaveText("6,000.00");
  await page.goto(`${base}/settings/data-integrity?asOf=2026-12-31`);
  await expect(page.getByTestId("integrity-panel").getByRole("status")).toContainText("All checks passed");
  await expect(page.getByTestId("ar-reconciliation")).toContainText("6,000.00");
  await page.goto(`${base}/reports/trial-balance?asOf=2026-12-31`);
  await expect(page.getByTestId("tb-1200")).toContainText("6,000.00");
  await expect(page.getByTestId("tb-total-debit")).toHaveText(await page.getByTestId("tb-total-credit").innerText());
});

test("voiding the payment re-opens the invoice", async ({ page }) => {
  await login(page, owner.email);
  await openDoc(page, "PAYMENT", "1");
  await page.getByRole("button", { name: "Void" }).click();
  await expect(page.getByRole("status").first()).toContainText("Voided");
  await expect(page.getByTestId("doc-status")).toHaveText("Void");
  await expect(page.getByTestId("ledger-entries")).toContainText("Reversal of entry");
  await openDoc(page, "INVOICE", "1");
  await expect(page.getByTestId("balance-due")).toHaveText("10,000.00");
});

test("estimate → invoice", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/sales/new/estimate`);
  await page.getByLabel("Customer", { exact: true }).selectOption({ label: "Karim Stores" });
  await page.getByLabel("Estimate date").fill("2026-08-01");
  await line(page, 1, "Consulting", "3", "4500");
  await page.getByRole("button", { name: "Save estimate" }).click();
  await expect(page.getByRole("status").first()).toContainText("Estimates do not post to the ledger");
  await expect(page.getByText("This document does not post to the ledger.")).toBeVisible();
  await page.getByLabel("Invoice date").fill("2026-08-05");
  await page.getByRole("button", { name: "Convert to invoice" }).click();
  await expect(page.getByRole("heading", { name: "Invoice 2", exact: true })).toBeVisible();
  await expect(page.getByText("Created from estimate 1")).toBeVisible();
  await expect(page.getByTestId("balance-due")).toHaveText("13,500.00");
  await expect(page.getByTestId("doc-total")).toHaveText("13,500.00");
});

test("over-payment leaves a credit, which is refunded", async ({ page }) => {
  await login(page, owner.email);
  await page.goto(`${base}/customers`);
  await page.getByRole("link", { name: "Karim Stores" }).click();
  await page.getByRole("link", { name: "Receive payment" }).click();
  await page.getByLabel("Payment date").fill("2026-08-10");
  await page.getByLabel("Pay invoice 1").check();
  await page.getByLabel("Amount received (BDT)").fill("12000");
  await expect(page.getByTestId("amount-to-apply")).toHaveText("10,000.00");
  await expect(page.getByTestId("amount-to-credit")).toContainText("2,000.00");
  await page.getByRole("button", { name: "Save payment" }).click();
  await expect(page.getByTestId("unapplied")).toHaveText("2,000.00");

  await page.getByRole("link", { name: "Refund this credit" }).click();
  await page.getByLabel("Refund date").fill("2026-08-12");
  await page.getByLabel("Amount from Payment 2").fill("500");
  await expect(page.getByTestId("refund-total")).toHaveText("500.00");
  await page.getByLabel("Payment method").selectOption("Cheque");
  await page.getByRole("button", { name: "Save refund" }).click();
  await expect(page.getByRole("heading", { name: "Refund 1", exact: true })).toBeVisible();
  await expect(page.getByTestId("ledger-entries")).toContainText("1200 Accounts Receivable");

  // Statement: invoices 1 and 2 (11,000 + 13,500), less credit note 1,000, payment 12,000, plus refund 500 = 12,000.
  await page.goto(`${base}/customers`);
  await expect(page.getByTestId("customer-Karim Stores")).toContainText("12,000.00");
  await page.getByRole("link", { name: "Karim Stores" }).click();
  await page.getByRole("link", { name: "Statement" }).click();
  await page.getByLabel("From", { exact: true }).fill("2026-07-01");
  await page.getByLabel("To", { exact: true }).fill("2026-08-31");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("statement-closing")).toHaveText("12,000.00");
  await page.goto(`${base}/settings/data-integrity?asOf=2026-12-31`);
  await expect(page.getByTestId("integrity-panel").getByRole("status")).toContainText("All checks passed");
});

test("a View-only user sees sales but cannot enter them", async ({ page }) => {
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
  await page.goto(`${base}/sales`);
  await expect(page.getByTestId("doc-INVOICE-1")).toBeVisible();
  await expect(page.getByRole("link", { name: "Invoice", exact: true })).toHaveCount(0);
  expect((await page.goto(`${base}/sales/new/invoice`))?.status()).toBe(404);
  await openDoc(page, "INVOICE", "2");
  await expect(page.getByRole("button", { name: "Save invoice" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Receive payment" })).toHaveCount(0);
  await page.goto(`${base}/reports/ar-ageing?asOf=2026-12-31`);
  await expect(page.getByTestId("ageing-total")).toHaveText("12,000.00");
});
