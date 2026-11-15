import { describe, expect, it } from "vitest";
import { listAuditLog } from "@/modules/audit/service";
import { createCustomer, listCustomers, listPaymentTerms, setCustomerActive, updateCustomer } from "@/modules/sales/customers";
import { createItem, listItems, setItemActive, updateItem } from "@/modules/sales/items";
import { accountIds, expectAppError, makeCompany } from "../../../../tests/helpers/fixtures";

describe("customers, items and payment terms", () => {
  it("creates customers with optional BIN/TIN, refuses duplicate names, and audits edits", async () => {
    const c = await makeCompany();
    const k = await createCustomer(c.actor, { name: "Karim Stores", email: "", bin: "000123456-0101", isVatRegistered: true });
    expect(k).toMatchObject({ name: "Karim Stores", email: null, bin: "000123456-0101", tin: null, isVatRegistered: true });
    await expectAppError(createCustomer(c.actor, { name: "Karim Stores" }), "CONFLICT", "already exists");
    await expectAppError(createCustomer(c.actor, { name: " " }), "VALIDATION");
    await updateCustomer(c.actor, k.id, { name: "Karim Stores Ltd", phone: "01700000000" });
    const log = (await listAuditLog(c.actor)).find((r) => r.action === "customer.update")!;
    expect(log.oldValue).toMatchObject({ name: "Karim Stores", phone: null });
    expect(log.newValue).toMatchObject({ name: "Karim Stores Ltd", phone: "01700000000" });
    await setCustomerActive(c.actor, k.id, false);
    expect(await listCustomers(c.actor)).toEqual([]);
    expect((await listCustomers(c.actor, { includeInactive: true })).length).toBe(1);
  });

  it("creates the standard payment terms on first use", async () => {
    const c = await makeCompany();
    const terms = await listPaymentTerms(c.actor);
    expect(terms.map((t) => [t.name, t.dueDays])).toEqual([["Due on receipt", 0], ["Net 15", 15], ["Net 30", 30], ["Net 60", 60]]);
    expect((await listPaymentTerms(c.actor)).length).toBe(4); // not duplicated
    const k = await createCustomer(c.actor, { name: "K", termsId: terms[2].id });
    expect(k.termsId).toBe(terms[2].id);
  });

  it("items must use an income account; prices keep up to 4 decimals", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const i = await createItem(c.actor, { type: "SERVICE", name: "Audit", salesPrice: "1,25,000.5", incomeAccountId: acc["4100"] });
    expect(i.salesPrice?.toFixed(2)).toBe("125000.50");
    await expectAppError(createItem(c.actor, { type: "SERVICE", name: "Bad", incomeAccountId: acc["1100"] }), "VALIDATION", "income account");
    await expectAppError(createItem(c.actor, { type: "SERVICE", name: "Audit", incomeAccountId: acc["4100"] }), "CONFLICT");
    await expectAppError(createItem(c.actor, { type: "SERVICE", name: "P", salesPrice: "1.00001", incomeAccountId: acc["4100"] }), "VALIDATION", "4 decimal");
    await updateItem(c.actor, i.id, { type: "SERVICE", name: "Statutory audit", incomeAccountId: acc["4100"] });
    await setItemActive(c.actor, i.id, false);
    expect(await listItems(c.actor)).toEqual([]);
  });
});
