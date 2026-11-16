import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { setFeature } from "@/modules/features/service";
import { createPurchaseDocument, updatePurchaseDocument, voidPurchaseDocument, type PurchaseDocInput } from "@/modules/purchases/documents";
import { payBills } from "@/modules/purchases/payments";
import { createVendor } from "@/modules/purchases/vendors";
import { createCustomer } from "@/modules/sales/customers";
import { convertEstimateToInvoice, createSalesDocument, updateSalesDocument, voidSalesDocument, type SalesDocInput } from "@/modules/sales/documents";
import { createItem } from "@/modules/sales/items";
import { receivePayment } from "@/modules/sales/payments";
import { getTrialBalance } from "@/reports/trial-balance";
import { addTaxRate, createTaxCode, setTaxCodeActive } from "../codes";
import { previewDocumentTax } from "../apply";
import { accountIds, entryLines, expectAppError, makeCompany, ownerDb } from "../../../../tests/helpers/fixtures";

/**
 * VAT / SD on documents (CLAUDE.md section K), tax ON.
 * Rates below are TEST INPUTS (the app ships with none): standard VAT 15%, and a
 * code with 10% SD + 15% VAT. Accounts: 1100 Bank, 1200 AR, 2000 AP, 2310 Output VAT,
 * 2320 SD Payable, 1450 Input VAT Receivable, 4000 Sales, 4100 Service Revenue, 6100 Rent.
 * Cash-basis assertions for tax lines arrive with Phase 7 (H10).
 */

interface Ctx {
  actor: Actor;
  companyId: string;
  acc: Record<string, string>;
  customer: string;
  vendor: string;
  service: string; // → 4100
  std: string; // 15% VAT
  sdv: string; // 10% SD + 15% VAT
  zero: string; // zero-rated export
  exempt: string;
  salesOnly: string;
}

async function setup(): Promise<Ctx> {
  const c = await makeCompany();
  await setFeature(c.actor, "VAT", true, "2026-07-01");
  const acc = await accountIds(c.company.id);
  const mk = async (code: string, kind: "STANDARD" | "ZERO_RATED" | "EXEMPT", scope: "BOTH" | "SALES" = "BOTH") =>
    (await createTaxCode(c.actor, { code, name: code, kind, scope })).id;
  const std = await mk("STD", "STANDARD");
  const sdv = await mk("SDV", "STANDARD");
  const zero = await mk("EXP", "ZERO_RATED", "SALES");
  const exempt = await mk("EXM", "EXEMPT");
  const salesOnly = await mk("SLS", "STANDARD", "SALES");
  const rate = (taxCodeId: string, component: "VAT" | "SD", r: string, from = "2026-07-01", to?: string) =>
    addTaxRate(c.actor, taxCodeId, { component, basis: "PERCENT", rate: r, effectiveFrom: from, effectiveTo: to });
  await rate(std, "VAT", "15");
  await rate(sdv, "VAT", "15");
  await rate(sdv, "SD", "10");
  await rate(salesOnly, "VAT", "15");
  return {
    actor: c.actor, companyId: c.company.id, acc,
    customer: (await createCustomer(c.actor, { name: "Karim Stores" })).id,
    vendor: (await createVendor(c.actor, { name: "Supplier Co" })).id,
    service: (await createItem(c.actor, { type: "SERVICE", name: "Consulting", salesPrice: "1000", incomeAccountId: acc["4100"] })).id,
    std, sdv, zero, exempt, salesOnly,
  };
}

const inv = (c: Ctx, over: Partial<SalesDocInput> = {}): SalesDocInput => ({
  customerId: c.customer, date: "2026-08-10",
  lines: [{ itemId: c.service, quantity: "1", unitPrice: "10000", taxCodeId: c.std }], ...over,
});
const bill = (c: Ctx, over: Partial<PurchaseDocInput> = {}): PurchaseDocInput => ({
  vendorId: c.vendor, date: "2026-08-12",
  lines: [{ accountId: c.acc["6100"], amount: "10000", taxCodeId: c.std }], ...over,
});

const entryOf = async (docId: string) => entryLines((await ownerDb.document.findUniqueOrThrow({ where: { id: docId } })).currentJournalEntryId!);
const taxRows = (docId: string) =>
  ownerDb.documentTaxLine.findMany({ where: { documentId: docId }, orderBy: [{ lineNo: "asc" }, { component: "asc" }] });

async function expectTaxBooksTie(c: Ctx) {
  const check = await verifyAccountingEquation(c.companyId, "2027-12-31");
  expect(check.ok, JSON.stringify(check, null, 1)).toBe(true);
  expect(check.taxPostings.issues).toEqual([]);
  expect(check.receivables.difference).toBe("0.00");
  expect(check.payables.difference).toBe("0.00");
  const tb = await getTrialBalance(c.actor, "2027-12-31");
  expect(tb.totalDebit).toBe(tb.totalCredit);
}

describe("sales with VAT ON", () => {
  let c: Ctx;
  beforeAll(async () => { c = await setup(); });

  it("invoice posts Dr AR (gross), Cr Revenue (net), Cr Output VAT Payable — and nothing else", async () => {
    const r = await createSalesDocument(c.actor, "INVOICE", inv(c));
    expect(r.total).toBe("11500.00");
    expect(await entryOf(r.documentId)).toEqual([
      ["1200", "11500.00", "0.00"],
      ["4100", "0.00", "10000.00"],
      ["2310", "0.00", "1500.00"],
    ]);
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } });
    expect([doc.total, doc.balance, doc.taxTotal, doc.sdTotal].map((d) => d.toFixed(2))).toEqual(["11500.00", "11500.00", "1500.00", "0.00"]);
    expect(doc.taxPriceMode).toBe("EXCLUSIVE");
    const rows = await taxRows(r.documentId);
    expect(rows.map((x) => [x.component, x.direction, x.sign, x.baseAmount.toFixed(2), x.rateApplied.toFixed(2), x.amount.toFixed(2)])).toEqual([
      ["VAT", "OUTPUT", 1, "10000.00", "15.00", "1500.00"],
    ]);
    await expectTaxBooksTie(c);
  });

  it("tax-inclusive pricing posts the same entry from the gross price", async () => {
    const r = await createSalesDocument(c.actor, "INVOICE", inv(c, { priceMode: "INCLUSIVE", lines: [{ itemId: c.service, quantity: "1", unitPrice: "11500", taxCodeId: c.std }] }));
    expect(r.total).toBe("11500.00");
    expect(await entryOf(r.documentId)).toEqual([
      ["1200", "11500.00", "0.00"], ["4100", "0.00", "10000.00"], ["2310", "0.00", "1500.00"],
    ]);
    await expectTaxBooksTie(c);
  });

  it("SD is calculated before VAT and the VAT base includes SD: Cr Revenue, Cr Output VAT, Cr SD Payable", async () => {
    const r = await createSalesDocument(c.actor, "INVOICE", inv(c, { lines: [{ itemId: c.service, quantity: "1", unitPrice: "1000", taxCodeId: c.sdv }] }));
    expect(r.total).toBe("1265.00");
    expect(await entryOf(r.documentId)).toEqual([
      ["1200", "1265.00", "0.00"], ["4100", "0.00", "1000.00"], ["2310", "0.00", "165.00"], ["2320", "0.00", "100.00"],
    ]);
    const rows = await taxRows(r.documentId);
    expect(rows.map((x) => [x.component, x.baseAmount.toFixed(2), x.amount.toFixed(2)])).toEqual([["VAT", "1100.00", "165.00"], ["SD", "1000.00", "100.00"]]);
    await expectTaxBooksTie(c);
  });

  it("tax is optional per line: a line with no tax code carries no tax", async () => {
    const r = await createSalesDocument(c.actor, "INVOICE", inv(c, {
      lines: [{ itemId: c.service, quantity: "1", unitPrice: "1000", taxCodeId: c.std }, { itemId: c.service, quantity: "1", unitPrice: "500" }],
    }));
    expect(r.total).toBe("1650.00");
    expect(await entryOf(r.documentId)).toEqual([["1200", "1650.00", "0.00"], ["4100", "0.00", "1000.00"], ["4100", "0.00", "500.00"], ["2310", "0.00", "150.00"]]);
    expect((await taxRows(r.documentId)).map((x) => x.lineNo)).toEqual([1]);
  });

  it("an invoice with VAT ON but no tax code posts exactly like a tax-free invoice", async () => {
    const r = await createSalesDocument(c.actor, "INVOICE", inv(c, { lines: [{ itemId: c.service, quantity: "1", unitPrice: "700" }] }));
    expect(await entryOf(r.documentId)).toEqual([["1200", "700.00", "0.00"], ["4100", "0.00", "700.00"]]);
    expect(await taxRows(r.documentId)).toEqual([]);
    expect((await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } })).taxPriceMode).toBeNull();
  });

  it("zero-rated and exempt lines post no tax but are recorded at 0 for the return", async () => {
    const r = await createSalesDocument(c.actor, "INVOICE", inv(c, {
      lines: [{ itemId: c.service, quantity: "1", unitPrice: "2000", taxCodeId: c.zero }, { itemId: c.service, quantity: "1", unitPrice: "300", taxCodeId: c.exempt }],
    }));
    expect(r.total).toBe("2300.00");
    expect(await entryOf(r.documentId)).toEqual([["1200", "2300.00", "0.00"], ["4100", "0.00", "2000.00"], ["4100", "0.00", "300.00"]]);
    const rows = await taxRows(r.documentId);
    expect(rows.map((x) => [x.lineNo, x.amount.toFixed(2), x.baseAmount.toFixed(2)])).toEqual([[1, "0.00", "2000.00"], [2, "0.00", "300.00"]]);
    await expectTaxBooksTie(c);
  });

  it("credit note mirrors the invoice: Dr Revenue, Dr Output VAT, Cr AR; tax rows carry sign -1", async () => {
    const r = await createSalesDocument(c.actor, "CREDIT_NOTE", inv(c, { lines: [{ itemId: c.service, quantity: "1", unitPrice: "2000", taxCodeId: c.std }] }));
    expect(await entryOf(r.documentId)).toEqual([["4100", "2000.00", "0.00"], ["2310", "300.00", "0.00"], ["1200", "0.00", "2300.00"]]);
    expect((await taxRows(r.documentId)).map((x) => x.sign)).toEqual([-1]);
    await expectTaxBooksTie(c);
  });

  it("sales receipt with VAT: Dr Bank (gross), Cr Revenue, Cr Output VAT", async () => {
    const r = await createSalesDocument(c.actor, "SALES_RECEIPT", { date: "2026-08-11", depositAccountId: c.acc["1100"], lines: [{ itemId: c.service, quantity: "2", unitPrice: "1000", taxCodeId: c.std }] });
    expect(await entryOf(r.documentId)).toEqual([["1100", "2300.00", "0.00"], ["4100", "0.00", "2000.00"], ["2310", "0.00", "300.00"]]);
    await expectTaxBooksTie(c);
  });

  it("a partial payment applies to the gross invoice total", async () => {
    const i = await createSalesDocument(c.actor, "INVOICE", inv(c, { date: "2026-09-01" }));
    await receivePayment(c.actor, { customerId: c.customer, date: "2026-09-05", amount: "5000", depositAccountId: c.acc["1100"], applications: [{ invoiceId: i.documentId, amount: "5000" }] });
    expect((await ownerDb.document.findUniqueOrThrow({ where: { id: i.documentId } })).balance.toFixed(2)).toBe("6500.00");
    await expectTaxBooksTie(c);
  });

  it("edit reverses and re-posts with the new tax; the tax rows are rebuilt (A7)", async () => {
    const r = await createSalesDocument(c.actor, "INVOICE", inv(c));
    const before = (await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } })).currentJournalEntryId;
    await updateSalesDocument(c.actor, "INVOICE", r.documentId, inv(c, { lines: [{ itemId: c.service, quantity: "1", unitPrice: "20000", taxCodeId: c.std }] }));
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } });
    expect(doc.total.toFixed(2)).toBe("23000.00");
    expect(doc.currentJournalEntryId).not.toBe(before);
    expect(await entryOf(r.documentId)).toEqual([["1200", "23000.00", "0.00"], ["4100", "0.00", "20000.00"], ["2310", "0.00", "3000.00"]]);
    expect((await taxRows(r.documentId)).map((x) => x.amount.toFixed(2))).toEqual(["3000.00"]);
    // the old entry still exists, reversed
    expect(await ownerDb.journalEntry.count({ where: { sourceId: r.documentId } })).toBe(3);
    await expectTaxBooksTie(c);
  });

  it("removing the tax code on edit removes the tax", async () => {
    const r = await createSalesDocument(c.actor, "INVOICE", inv(c));
    await updateSalesDocument(c.actor, "INVOICE", r.documentId, inv(c, { lines: [{ itemId: c.service, quantity: "1", unitPrice: "10000" }] }));
    expect(await entryOf(r.documentId)).toEqual([["1200", "10000.00", "0.00"], ["4100", "0.00", "10000.00"]]);
    expect(await taxRows(r.documentId)).toEqual([]);
    expect((await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } })).taxTotal.toFixed(2)).toBe("0.00");
    await expectTaxBooksTie(c);
  });

  it("void posts a reversing entry and the tax accounts net to nil for that document", async () => {
    const r = await createSalesDocument(c.actor, "INVOICE", inv(c, { date: "2026-10-01" }));
    await voidSalesDocument(c.actor, "INVOICE", r.documentId);
    const lines = await ownerDb.journalLine.findMany({ where: { entry: { sourceId: r.documentId }, account: { systemRole: "VAT_OUTPUT_PAYABLE" } } });
    expect(lines.reduce((s, l) => s + Number(l.homeCredit) - Number(l.homeDebit), 0)).toBe(0);
    await expectTaxBooksTie(c);
  });

  it("an estimate carries tax in its total but posts nothing; converting makes a taxed invoice", async () => {
    const e = await createSalesDocument(c.actor, "ESTIMATE", inv(c));
    expect(e.entryNo).toBeNull();
    expect(e.total).toBe("11500.00");
    expect(await taxRows(e.documentId)).toEqual([]);
    const converted = await convertEstimateToInvoice(c.actor, e.documentId, { date: "2026-08-20" });
    expect(await entryOf(converted.documentId)).toEqual([["1200", "11500.00", "0.00"], ["4100", "0.00", "10000.00"], ["2310", "0.00", "1500.00"]]);
    await expectTaxBooksTie(c);
  });
});

describe("dates, rates and switches", () => {
  it("the rate in force on the document date is used", async () => {
    const c = await setup();
    const code = (await createTaxCode(c.actor, { code: "CHG", name: "Changing", kind: "STANDARD", scope: "BOTH" })).id;
    await addTaxRate(c.actor, code, { component: "VAT", basis: "PERCENT", rate: "10", effectiveFrom: "2026-07-01", effectiveTo: "2026-12-31" });
    await addTaxRate(c.actor, code, { component: "VAT", basis: "PERCENT", rate: "15", effectiveFrom: "2027-01-01" });
    const line = [{ itemId: c.service, quantity: "1", unitPrice: "1000", taxCodeId: code }];
    expect((await createSalesDocument(c.actor, "INVOICE", inv(c, { date: "2026-12-31", lines: line }))).total).toBe("1100.00");
    expect((await createSalesDocument(c.actor, "INVOICE", inv(c, { date: "2027-01-01", lines: line }))).total).toBe("1150.00");
    // before its first rate starts, a code cannot be used: never a silent 0%
    const later = (await createTaxCode(c.actor, { code: "LATE", name: "Later", kind: "STANDARD", scope: "BOTH" })).id;
    await addTaxRate(c.actor, later, { component: "VAT", basis: "PERCENT", rate: "15", effectiveFrom: "2027-01-01" });
    await expectAppError(createSalesDocument(c.actor, "INVOICE", inv(c, { date: "2026-08-01", lines: [{ itemId: c.service, quantity: "1", unitPrice: "1", taxCodeId: later }] })), "VALIDATION", "no VAT rate in force");
    await expectTaxBooksTie(c);
  });

  it("a document dated before VAT was switched on cannot carry tax; one without tax posts as before", async () => {
    const c = await setup();
    await expectAppError(createSalesDocument(c.actor, "INVOICE", inv(c, { date: "2026-06-15" })), "VALIDATION", "VAT is not switched on");
    const ok = await createSalesDocument(c.actor, "INVOICE", inv(c, { date: "2026-06-15", lines: [{ itemId: c.service, quantity: "1", unitPrice: "500" }] }));
    expect(await entryOf(ok.documentId)).toEqual([["1200", "500.00", "0.00"], ["4100", "0.00", "500.00"]]);
  });

  it("VAT never switched on: a tax code is refused and normal bookkeeping is unaffected (L0.1)", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const customer = (await createCustomer(c.actor, { name: "K" })).id;
    const service = (await createItem(c.actor, { type: "SERVICE", name: "S", incomeAccountId: acc["4100"] })).id;
    await expectAppError(
      createSalesDocument(c.actor, "INVOICE", { customerId: customer, date: "2026-08-01", lines: [{ itemId: service, quantity: "1", unitPrice: "100", taxCodeId: crypto.randomUUID() }] }),
      "VALIDATION", "VAT is not switched on",
    );
    const r = await createSalesDocument(c.actor, "INVOICE", { customerId: customer, date: "2026-08-01", lines: [{ itemId: service, quantity: "1", unitPrice: "100" }] });
    expect(await entryOf(r.documentId)).toEqual([["1200", "100.00", "0.00"], ["4100", "0.00", "100.00"]]);
  });

  it("after VAT is switched off, earlier dates still carry tax and later dates cannot (L0.5)", async () => {
    const c = await setup();
    await setFeature(c.actor, "VAT", false, "2026-10-01");
    expect((await createSalesDocument(c.actor, "INVOICE", inv(c, { date: "2026-09-30" }))).total).toBe("11500.00");
    await expectAppError(createSalesDocument(c.actor, "INVOICE", inv(c, { date: "2026-10-01" })), "VALIDATION", "VAT is not switched on");
    await expectTaxBooksTie(c);
  });

  it("an inactive or wrong-scope tax code is refused; a deactivated code stays usable on an existing document", async () => {
    const c = await setup();
    await expectAppError(
      createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [{ accountId: c.acc["6100"], amount: "100", taxCodeId: c.salesOnly }] })),
      "VALIDATION", "sales only",
    );
    const r = await createSalesDocument(c.actor, "INVOICE", inv(c));
    await setTaxCodeActive(c.actor, c.std, false);
    await expectAppError(createSalesDocument(c.actor, "INVOICE", inv(c)), "VALIDATION", "inactive");
    await updateSalesDocument(c.actor, "INVOICE", r.documentId, inv(c, { memo: "edited" }));
    expect((await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } })).total.toFixed(2)).toBe("11500.00");
  });

  it("the live preview gives the same figures as saving", async () => {
    const c = await setup();
    const p = await previewDocumentTax(c.actor, { side: "SALES", date: "2026-08-10", lines: [{ taxCodeId: c.sdv, quantity: "1", unitPrice: "1000" }] });
    expect(p.totals).toEqual({ net: "1000.00", sd: "100.00", vat: "165.00", gross: "1265.00" });
    const bad = await previewDocumentTax(c.actor, { side: "SALES", date: "2026-06-01", lines: [{ taxCodeId: c.std, quantity: "1", unitPrice: "1000" }] });
    expect(bad.error).toContain("not switched on");
  });
});

describe("purchases with VAT ON", () => {
  let c: Ctx;
  beforeAll(async () => { c = await setup(); });

  it("bill with rebatable VAT: Dr Expense (net), Dr Input VAT Receivable, Cr AP (gross)", async () => {
    const r = await createPurchaseDocument(c.actor, "BILL", bill(c));
    expect(r.total).toBe("11500.00");
    expect(await entryOf(r.documentId)).toEqual([["6100", "10000.00", "0.00"], ["1450", "1500.00", "0.00"], ["2000", "0.00", "11500.00"]]);
    expect((await taxRows(r.documentId)).map((x) => [x.direction, x.isRebatable, x.amount.toFixed(2)])).toEqual([["INPUT", true, "1500.00"]]);
    await expectTaxBooksTie(c);
  });

  it("non-rebatable VAT is added to the cost of the line's own account (no Input VAT)", async () => {
    const r = await createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [{ accountId: c.acc["6100"], amount: "10000", taxCodeId: c.std, rebatable: false }] }));
    expect(await entryOf(r.documentId)).toEqual([["6100", "11500.00", "0.00"], ["2000", "0.00", "11500.00"]]);
    const rows = await taxRows(r.documentId);
    expect(rows.map((x) => [x.isRebatable, x.accountId === c.acc["6100"]])).toEqual([[false, true]]);
    await expectTaxBooksTie(c);
  });

  it("SD on a purchase is part of cost", async () => {
    const r = await createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [{ accountId: c.acc["6100"], amount: "1000", taxCodeId: c.sdv }] }));
    expect(r.total).toBe("1265.00");
    expect(await entryOf(r.documentId)).toEqual([["6100", "1100.00", "0.00"], ["1450", "165.00", "0.00"], ["2000", "0.00", "1265.00"]]);
    await expectTaxBooksTie(c);
  });

  it("vendor credit mirrors the bill: Dr AP, Cr Expense, Cr Input VAT", async () => {
    const r = await createPurchaseDocument(c.actor, "VENDOR_CREDIT", bill(c, { lines: [{ accountId: c.acc["6100"], amount: "2000", taxCodeId: c.std }] }));
    expect(await entryOf(r.documentId)).toEqual([["2000", "2300.00", "0.00"], ["6100", "0.00", "2000.00"], ["1450", "0.00", "300.00"]]);
    expect((await taxRows(r.documentId)).map((x) => x.sign)).toEqual([-1]);
    await expectTaxBooksTie(c);
  });

  it("expense paid from the bank: Cr Bank for the gross", async () => {
    const r = await createPurchaseDocument(c.actor, "EXPENSE", { date: "2026-08-14", paymentAccountId: c.acc["1100"], lines: [{ accountId: c.acc["6100"], amount: "1000", taxCodeId: c.std }] });
    expect(await entryOf(r.documentId)).toEqual([["6100", "1000.00", "0.00"], ["1450", "150.00", "0.00"], ["1100", "0.00", "1150.00"]]);
    await expectTaxBooksTie(c);
  });

  it("paying a taxed bill settles the gross amount", async () => {
    const b = await createPurchaseDocument(c.actor, "BILL", bill(c, { date: "2026-09-01" }));
    await payBills(c.actor, { vendorId: c.vendor, date: "2026-09-10", amount: "11500", paymentAccountId: c.acc["1100"], applications: [{ billId: b.documentId, amount: "11500" }] });
    expect((await ownerDb.document.findUniqueOrThrow({ where: { id: b.documentId } })).balance.toFixed(2)).toBe("0.00");
    await expectTaxBooksTie(c);
  });

  it("edit and void rebuild and reverse the input tax", async () => {
    const r = await createPurchaseDocument(c.actor, "BILL", bill(c));
    await updatePurchaseDocument(c.actor, "BILL", r.documentId, bill(c, { lines: [{ accountId: c.acc["6100"], amount: "4000", taxCodeId: c.std }] }));
    expect(await entryOf(r.documentId)).toEqual([["6100", "4000.00", "0.00"], ["1450", "600.00", "0.00"], ["2000", "0.00", "4600.00"]]);
    await expectTaxBooksTie(c);
    await voidPurchaseDocument(c.actor, "BILL", r.documentId);
    await expectTaxBooksTie(c);
  });

  it("inclusive pricing on a bill backs the VAT out of the typed amount", async () => {
    const r = await createPurchaseDocument(c.actor, "BILL", bill(c, { priceMode: "INCLUSIVE", lines: [{ accountId: c.acc["6100"], amount: "11500", taxCodeId: c.std }] }));
    expect(await entryOf(r.documentId)).toEqual([["6100", "10000.00", "0.00"], ["1450", "1500.00", "0.00"], ["2000", "0.00", "11500.00"]]);
  });
});

describe("tax integrity check", () => {
  it("fails and names the document when a tax line no longer agrees with the ledger", async () => {
    const c = await setup();
    const r = await createSalesDocument(c.actor, "INVOICE", inv(c));
    await ownerDb.$executeRaw`UPDATE document_tax_lines SET amount = amount + 1 WHERE document_id = ${r.documentId}::uuid`;
    const check = await verifyAccountingEquation(c.companyId, "2027-12-31");
    expect(check.ok).toBe(false);
    expect(check.taxPostings.issues.map((i) => i.docNo)).toContain((await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } })).docNo);
    await ownerDb.$executeRaw`UPDATE document_tax_lines SET amount = amount - 1 WHERE document_id = ${r.documentId}::uuid`;
    expect((await verifyAccountingEquation(c.companyId, "2027-12-31")).ok).toBe(true);
  });
});
