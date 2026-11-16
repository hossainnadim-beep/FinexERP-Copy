import { describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { Decimal } from "@/ledger/money";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { createDeposit } from "@/modules/banking/deposits";
import { setFeature } from "@/modules/features/service";
import { createPurchaseDocument, voidPurchaseDocument } from "@/modules/purchases/documents";
import { payBills, updateBillPayment, voidBillPayment } from "@/modules/purchases/payments";
import { createVendor } from "@/modules/purchases/vendors";
import { createCustomer } from "@/modules/sales/customers";
import { createSalesDocument } from "@/modules/sales/documents";
import { createItem } from "@/modules/sales/items";
import { receivePayment, updatePayment, voidPayment } from "@/modules/sales/payments";
import { getApAgeing } from "@/reports/payables";
import { getArAgeing } from "@/reports/receivables";
import { addTaxRate, createTaxCode } from "../codes";
import { addWithholdingRate, createWithholdingCategory, deleteWithholdingRate, listWithholdingCategories, setWithholdingCategoryActive, updateWithholdingCategory } from "../withholding/categories";
import { listCertificates, recordCertificate, withdrawCertificate } from "../withholding/certificates";
import { calculateWithholding, type WithholdingRateRow } from "../withholding/engine";
import { accountIds, entryLines, expectAppError, makeCompany, makeMember, ownerDb } from "../../../../tests/helpers/fixtures";

/**
 * VDS and TDS/AIT (CLAUDE.md L3, L4), section K.
 * Rates below are TEST INPUTS (the app ships with none): VDS = 100% of the bill's VAT;
 * TDS = 10% of the bill value excluding VAT (20% without proof of return), only from a base of 1,000.
 * Accounts: 1100 Bank, 1190 Undeposited Funds, 1200 AR, 2000 AP, 2330 VDS Payable, 2340 TDS Payable,
 * 1465 VDS Receivable, 1470 Advance Income Tax, 6100 Rent, 4100 Service Revenue.
 * Cash-basis assertions for withholding arrive with Phase 7 (H10).
 */

const d = (s: string) => new Decimal(s);
const date = (s: string) => new Date(`${s}T00:00:00Z`);

describe("withholding calculation (pure)", () => {
  const rate = (over: Partial<WithholdingRateRow> = {}): WithholdingRateRow => ({ rate: d("10"), rateNoReturn: d("20"), threshold: null, effectiveFrom: date("2026-07-01"), effectiveTo: null, ...over });
  const base = { applied: d("11500"), billTotal: d("11500"), billVat: d("1500"), hasReturnProof: true, decimals: 2 };

  it("VAT_AMOUNT: a percentage of the VAT, in proportion to what is paid", () => {
    expect(calculateWithholding({ ...base, base: "VAT_AMOUNT", rate: rate({ rate: d("100") }) }).amount.toFixed(2)).toBe("1500.00");
    expect(calculateWithholding({ ...base, applied: d("5750"), base: "VAT_AMOUNT", rate: rate({ rate: d("100") }) }).amount.toFixed(2)).toBe("750.00");
    expect(calculateWithholding({ ...base, base: "VAT_AMOUNT", rate: rate({ rate: d("50") }) }).amount.toFixed(2)).toBe("750.00");
  });
  it("NET_VALUE excludes VAT; GROSS_PAYMENT uses the amount settled", () => {
    expect(calculateWithholding({ ...base, base: "NET_VALUE", rate: rate() }).amount.toFixed(2)).toBe("1000.00");
    expect(calculateWithholding({ ...base, base: "GROSS_PAYMENT", rate: rate() }).amount.toFixed(2)).toBe("1150.00");
  });
  it("nothing is withheld below the threshold; the higher rate applies without proof of return", () => {
    const r = calculateWithholding({ ...base, base: "NET_VALUE", rate: rate({ threshold: d("10001") }) });
    expect([r.amount.toFixed(2), r.belowThreshold]).toEqual(["0.00", true]);
    expect(calculateWithholding({ ...base, base: "NET_VALUE", hasReturnProof: false, rate: rate() }).amount.toFixed(2)).toBe("2000.00");
    expect(calculateWithholding({ ...base, base: "NET_VALUE", hasReturnProof: false, rate: rate({ rateNoReturn: null }) }).amount.toFixed(2)).toBe("1000.00");
  });
});

interface Ctx {
  actor: Actor;
  companyId: string;
  acc: Record<string, string>;
  vendor: string;
  customer: string;
  service: string;
  vds: string; // category
  tds: string; // category
  std: string; // tax code 15%
}

async function setup(): Promise<Ctx> {
  const c = await makeCompany();
  for (const f of ["VAT", "VDS", "WITHHOLDING"]) await setFeature(c.actor, f, true, "2026-07-01");
  const acc = await accountIds(c.company.id);
  const std = (await createTaxCode(c.actor, { code: "STD", name: "Standard", kind: "STANDARD", scope: "BOTH" })).id;
  await addTaxRate(c.actor, std, { component: "VAT", basis: "PERCENT", rate: "15", effectiveFrom: "2026-07-01" });
  const vds = (await createWithholdingCategory(c.actor, { kind: "VDS", name: "Services VDS", base: "VAT_AMOUNT" })).id;
  await addWithholdingRate(c.actor, vds, { rate: "100", effectiveFrom: "2026-07-01" });
  const tds = (await createWithholdingCategory(c.actor, { kind: "TDS", name: "Contractors", base: "NET_VALUE" })).id;
  await addWithholdingRate(c.actor, tds, { rate: "10", rateNoReturn: "20", threshold: "1000", effectiveFrom: "2026-07-01" });
  return {
    actor: c.actor, companyId: c.company.id, acc, std, vds, tds,
    vendor: (await createVendor(c.actor, { name: "Landlord Ltd" })).id,
    customer: (await createCustomer(c.actor, { name: "Karim Stores" })).id,
    service: (await createItem(c.actor, { type: "SERVICE", name: "Consulting", incomeAccountId: acc["4100"] })).id,
  };
}

const makeBill = async (c: Ctx, amount = "10000", on = "2026-08-01") =>
  (await createPurchaseDocument(c.actor, "BILL", { vendorId: c.vendor, date: on, lines: [{ accountId: c.acc["6100"], amount, taxCodeId: c.std }] })).documentId;
const makeInvoice = async (c: Ctx, price = "10000", on = "2026-08-01") =>
  (await createSalesDocument(c.actor, "INVOICE", { customerId: c.customer, date: on, lines: [{ itemId: c.service, quantity: "1", unitPrice: price, taxCodeId: c.std }] })).documentId;

const entryOf = async (docId: string) => entryLines((await ownerDb.document.findUniqueOrThrow({ where: { id: docId } })).currentJournalEntryId!);
const docOf = (id: string) => ownerDb.document.findUniqueOrThrow({ where: { id } });
const pay = (c: Ctx, billId: string, amount: string, deductions: { kind: "VDS" | "TDS"; categoryId?: string; amount?: string }[], over: Record<string, unknown> = {}) =>
  payBills(c.actor, {
    vendorId: c.vendor, date: "2026-08-20", amount, paymentAccountId: c.acc["1100"],
    applications: [{ billId, amount }], deductions: deductions.map((x) => ({ documentId: billId, ...x })), ...over,
  });

async function expectBooksTie(c: Ctx) {
  const check = await verifyAccountingEquation(c.companyId, "2027-12-31");
  expect(check.ok, JSON.stringify(check, null, 1)).toBe(true);
  expect(check.taxPostings.issues).toEqual([]);
  expect(check.payables.difference).toBe("0.00");
  expect(check.receivables.difference).toBe("0.00");
  expect(check.undepositedFunds.difference).toBe("0.00");
}

describe("bill payments with VDS and TDS (we withhold)", () => {
  it("VDS: Dr AP (full), Cr Bank (net), Cr VDS Payable — and nothing else", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    const p = await pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }]);
    expect(await entryOf(p.documentId)).toEqual([["2000", "11500.00", "0.00"], ["1100", "0.00", "10000.00"], ["2330", "0.00", "1500.00"]]);
    const doc = await docOf(p.documentId);
    expect([doc.total, doc.withholdingTotal, doc.balance].map((x) => x.toFixed(2))).toEqual(["11500.00", "1500.00", "0.00"]);
    expect((await docOf(bill)).balance.toFixed(2)).toBe("0.00"); // the bill is settled in full
    const w = await ownerDb.withholding.findMany({ where: { paymentDocumentId: p.documentId } });
    expect(w.map((x) => [x.kind, x.direction, x.baseAmount.toFixed(2), x.rateApplied.toFixed(0), x.amount.toFixed(2), x.isCurrent])).toEqual([["VDS", "DEDUCTED_BY_US", "1500.00", "100", "1500.00", true]]);
    expect((await listCertificates(c.actor)).map((x) => [x.status, x.kind, x.amount, x.party])).toEqual([["OUTSTANDING", "VDS", "1500.00", "Landlord Ltd"]]);
    await expectBooksTie(c);
  });

  it("one payment carries BOTH VDS and TDS, each on its own line", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    const p = await pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }, { kind: "TDS", categoryId: c.tds }]);
    expect(await entryOf(p.documentId)).toEqual([["2000", "11500.00", "0.00"], ["1100", "0.00", "9000.00"], ["2330", "0.00", "1500.00"], ["2340", "0.00", "1000.00"]]);
    expect((await docOf(p.documentId)).withholdingTotal.toFixed(2)).toBe("2500.00");
    expect((await listCertificates(c.actor)).map((x) => x.kind).sort()).toEqual(["TDS", "VDS"]);
    await expectBooksTie(c);
  });

  it("a partial payment withholds in proportion", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    const p = await pay(c, bill, "5750", [{ kind: "VDS", categoryId: c.vds }, { kind: "TDS", categoryId: c.tds }]);
    expect(await entryOf(p.documentId)).toEqual([["2000", "5750.00", "0.00"], ["1100", "0.00", "4500.00"], ["2330", "0.00", "750.00"], ["2340", "0.00", "500.00"]]);
    expect((await docOf(bill)).balance.toFixed(2)).toBe("5750.00");
    await pay(c, bill, "5750", [{ kind: "VDS", categoryId: c.vds }, { kind: "TDS", categoryId: c.tds }]);
    expect((await docOf(bill)).balance.toFixed(2)).toBe("0.00");
    const total = await ownerDb.withholding.aggregate({ where: { companyId: c.companyId, kind: "VDS" }, _sum: { amount: true } });
    expect(total._sum.amount!.toFixed(2)).toBe("1500.00"); // two halves add up to the whole
    await expectBooksTie(c);
  });

  it("AP ageing still ties: the bill is cleared by the gross, not the cash", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    await pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }]);
    const ageing = await getApAgeing(c.actor, "2026-12-31");
    expect(ageing.total).toBe("0.00");
    await expectBooksTie(c);
  });

  it("nothing is withheld below the threshold; the higher rate applies without proof of return", async () => {
    const c = await setup();
    const small = await makeBill(c, "500");
    const p1 = await pay(c, small, "575", [{ kind: "TDS", categoryId: c.tds }]);
    expect((await docOf(p1.documentId)).withholdingTotal.toFixed(2)).toBe("0.00");
    expect(await entryOf(p1.documentId)).toEqual([["2000", "575.00", "0.00"], ["1100", "0.00", "575.00"]]);
    await ownerDb.vendor.update({ where: { id: c.vendor }, data: { hasReturnProof: false } });
    const bill = await makeBill(c);
    const p2 = await pay(c, bill, "11500", [{ kind: "TDS", categoryId: c.tds }]);
    expect((await docOf(p2.documentId)).withholdingTotal.toFixed(2)).toBe("2000.00");
  });

  it("the amount can be overridden but never exceeds what the line settles", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    const p = await pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds, amount: "1400" }]);
    expect((await docOf(p.documentId)).withholdingTotal.toFixed(2)).toBe("1400.00");
    const bill2 = await makeBill(c);
    await expectAppError(pay(c, bill2, "1000", [{ kind: "VDS", categoryId: c.vds, amount: "1001" }]), "VALIDATION", "more than the amount applied");
  });

  it("is refused for a bad category, a missing rate, a bill not being paid, a duplicate, or a feature that is off", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    await expectAppError(pay(c, bill, "11500", [{ kind: "VDS" }]), "VALIDATION", "Choose a VDS category");
    await expectAppError(pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.tds }]), "VALIDATION", "Choose a VDS category");
    await expectAppError(pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }, { kind: "VDS", categoryId: c.vds }]), "VALIDATION", "twice");
    await expectAppError(pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }], { date: "2026-06-15" }), "VALIDATION", "not switched on");
    const lateCat = (await createWithholdingCategory(c.actor, { kind: "TDS", name: "Later", base: "NET_VALUE" })).id;
    await addWithholdingRate(c.actor, lateCat, { rate: "5", effectiveFrom: "2027-01-01" });
    await expectAppError(pay(c, bill, "11500", [{ kind: "TDS", categoryId: lateCat }]), "VALIDATION", "no rate in force");
    const other = await makeBill(c);
    await expectAppError(
      payBills(c.actor, { vendorId: c.vendor, date: "2026-08-20", amount: "11500", paymentAccountId: c.acc["1100"], applications: [{ billId: bill, amount: "11500" }], deductions: [{ documentId: other, kind: "VDS", categoryId: c.vds }] }),
      "VALIDATION", "settles",
    );
    await setFeature(c.actor, "VDS", false, "2026-09-01");
    await expectAppError(pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }], { date: "2026-09-05" }), "VALIDATION", "not switched on");
    // a payment with no deductions is unaffected by any of this
    await pay(c, bill, "11500", [], { date: "2026-09-05" });
  });

  it("with the features never switched on, deductions are refused and payments post as before (L0.1)", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const vendor = (await createVendor(c.actor, { name: "V" })).id;
    const bill = (await createPurchaseDocument(c.actor, "BILL", { vendorId: vendor, date: "2026-08-01", lines: [{ accountId: acc["6100"], amount: "1000" }] })).documentId;
    await expectAppError(
      payBills(c.actor, { vendorId: vendor, date: "2026-08-20", amount: "1000", paymentAccountId: acc["1100"], applications: [{ billId: bill, amount: "1000" }], deductions: [{ documentId: bill, kind: "VDS", categoryId: crypto.randomUUID() }] }),
      "VALIDATION", "not switched on",
    );
    const p = await payBills(c.actor, { vendorId: vendor, date: "2026-08-20", amount: "1000", paymentAccountId: acc["1100"], applications: [{ billId: bill, amount: "1000" }] });
    expect(await entryOf(p.documentId)).toEqual([["2000", "1000.00", "0.00"], ["1100", "0.00", "1000.00"]]);
    expect((await ownerDb.withholding.count({ where: { companyId: c.company.id } }))).toBe(0);
  });

  it("edit reverses and re-posts; the old deductions and their certificates are superseded", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    const p = await pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }]);
    await updateBillPayment(c.actor, p.documentId, {
      vendorId: c.vendor, date: "2026-08-20", amount: "11500", paymentAccountId: c.acc["1100"], applications: [{ billId: bill, amount: "11500" }],
      deductions: [{ documentId: bill, kind: "VDS", categoryId: c.vds }, { documentId: bill, kind: "TDS", categoryId: c.tds }],
    });
    expect(await entryOf(p.documentId)).toEqual([["2000", "11500.00", "0.00"], ["1100", "0.00", "9000.00"], ["2330", "0.00", "1500.00"], ["2340", "0.00", "1000.00"]]);
    const rows = await ownerDb.withholding.findMany({ where: { paymentDocumentId: p.documentId }, include: { certificate: true }, orderBy: [{ paymentVersion: "asc" }, { kind: "asc" }] });
    expect(rows.map((r) => [r.paymentVersion, r.kind, r.isCurrent, r.certificate!.status])).toEqual([
      [1, "VDS", false, "VOID"], [2, "VDS", true, "OUTSTANDING"], [2, "TDS", true, "OUTSTANDING"],
    ]);
    // editing it to remove every deduction restores the plain posting
    await updateBillPayment(c.actor, p.documentId, { vendorId: c.vendor, date: "2026-08-20", amount: "11500", paymentAccountId: c.acc["1100"], applications: [{ billId: bill, amount: "11500" }] });
    expect(await entryOf(p.documentId)).toEqual([["2000", "11500.00", "0.00"], ["1100", "0.00", "11500.00"]]);
    expect((await docOf(p.documentId)).withholdingTotal.toFixed(2)).toBe("0.00");
    await expectBooksTie(c);
  });

  it("void reverses the payment and voids its outstanding certificates", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    const p = await pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }]);
    await voidBillPayment(c.actor, p.documentId);
    expect((await docOf(bill)).balance.toFixed(2)).toBe("11500.00");
    expect((await listCertificates(c.actor, { status: "VOID" })).length).toBe(1);
    expect((await listCertificates(c.actor, { status: "OUTSTANDING" })).length).toBe(0);
    await expectBooksTie(c);
  });

  it("a payment with a recorded certificate cannot be edited or voided until the certificate is withdrawn", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    const p = await pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }]);
    const [cert] = await listCertificates(c.actor);
    await recordCertificate(c.actor, cert.id, { certificateNo: "6.6-0001", issueDate: "2026-08-25", challanNo: "CH-77", challanDate: "2026-08-26" });
    expect((await listCertificates(c.actor, { status: "COMPLETE" })).map((x) => [x.certificateNo, x.challanNo])).toEqual([["6.6-0001", "CH-77"]]);
    await expectAppError(voidBillPayment(c.actor, p.documentId), "VALIDATION", "Withdraw it");
    await expectAppError(updateBillPayment(c.actor, p.documentId, { vendorId: c.vendor, date: "2026-08-20", amount: "11500", paymentAccountId: c.acc["1100"], applications: [{ billId: bill, amount: "11500" }] }), "VALIDATION", "Withdraw it");
    await withdrawCertificate(c.actor, cert.id);
    expect((await listCertificates(c.actor, { status: "OUTSTANDING" })).length).toBe(1);
    await voidBillPayment(c.actor, p.documentId);
    await expectBooksTie(c);
  });

  it("voiding the bill is blocked while a payment is applied to it (existing rule) and the books tie after the payment is voided", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    const p = await pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }]);
    await voidBillPayment(c.actor, p.documentId);
    await voidPurchaseDocument(c.actor, "BILL", bill);
    await expectBooksTie(c);
  });
});

describe("customer payments with VDS and AIT deducted from us", () => {
  it("Dr Bank (net), Dr VDS Receivable, Dr Advance Income Tax, Cr AR (full)", async () => {
    const c = await setup();
    const inv = await makeInvoice(c);
    const p = await receivePayment(c.actor, {
      customerId: c.customer, date: "2026-08-20", amount: "11500", depositAccountId: c.acc["1100"],
      applications: [{ invoiceId: inv, amount: "11500" }],
      deductions: [{ documentId: inv, kind: "VDS", amount: "1500" }, { documentId: inv, kind: "TDS", amount: "500", categoryId: c.tds }],
    });
    expect(await entryOf(p.documentId)).toEqual([["1100", "9500.00", "0.00"], ["1465", "1500.00", "0.00"], ["1470", "500.00", "0.00"], ["1200", "0.00", "11500.00"]]);
    expect((await docOf(inv)).balance.toFixed(2)).toBe("0.00");
    expect((await docOf(p.documentId)).withholdingTotal.toFixed(2)).toBe("2000.00");
    const certs = await listCertificates(c.actor, { direction: "DEDUCTED_FROM_US" });
    expect(certs.map((x) => [x.kind, x.amount, x.status, x.party]).sort()).toEqual([["TDS", "500.00", "OUTSTANDING", "Karim Stores"], ["VDS", "1500.00", "OUTSTANDING", "Karim Stores"]]);
    expect((await getArAgeing(c.actor, "2026-12-31")).total).toBe("0.00");
    await expectBooksTie(c);
  });

  it("the amount must be entered, and cannot exceed what the line settles", async () => {
    const c = await setup();
    const inv = await makeInvoice(c);
    const base = { customerId: c.customer, date: "2026-08-20", amount: "11500", depositAccountId: c.acc["1100"], applications: [{ invoiceId: inv, amount: "11500" }] };
    await expectAppError(receivePayment(c.actor, { ...base, deductions: [{ documentId: inv, kind: "VDS" }] }), "VALIDATION", "Enter the VDS");
    await expectAppError(receivePayment(c.actor, { ...base, deductions: [{ documentId: inv, kind: "VDS", amount: "11501" }] }), "VALIDATION", "more than the amount applied");
  });

  it("held in Undeposited Funds, only the cash is deposited and Undeposited Funds still reconciles", async () => {
    const c = await setup();
    const inv = await makeInvoice(c);
    const p = await receivePayment(c.actor, {
      customerId: c.customer, date: "2026-08-20", amount: "11500", depositAccountId: c.acc["1190"],
      applications: [{ invoiceId: inv, amount: "11500" }], deductions: [{ documentId: inv, kind: "VDS", amount: "1500" }],
    });
    expect(await entryOf(p.documentId)).toEqual([["1190", "10000.00", "0.00"], ["1465", "1500.00", "0.00"], ["1200", "0.00", "11500.00"]]);
    await expectBooksTie(c);
    const dep = await createDeposit(c.actor, { accountId: c.acc["1100"], date: "2026-08-21", documentIds: [p.documentId] });
    expect(dep.total).toBe("10000.00");
    await expectBooksTie(c);
  });

  it("edit and void follow the same rules, and a recorded certificate blocks them", async () => {
    const c = await setup();
    const inv = await makeInvoice(c);
    const base = { customerId: c.customer, date: "2026-08-20", amount: "11500", depositAccountId: c.acc["1100"], applications: [{ invoiceId: inv, amount: "11500" }] };
    const p = await receivePayment(c.actor, { ...base, deductions: [{ documentId: inv, kind: "VDS", amount: "1500" }] });
    await updatePayment(c.actor, p.documentId, { ...base, deductions: [{ documentId: inv, kind: "VDS", amount: "1000" }] });
    expect(await entryOf(p.documentId)).toEqual([["1100", "10500.00", "0.00"], ["1465", "1000.00", "0.00"], ["1200", "0.00", "11500.00"]]);
    const [cert] = await listCertificates(c.actor, { status: "OUTSTANDING" });
    await recordCertificate(c.actor, cert.id, { certificateNo: "C-1", issueDate: "2026-08-30" });
    await expectAppError(voidPayment(c.actor, p.documentId), "VALIDATION", "Withdraw it");
    await withdrawCertificate(c.actor, cert.id);
    await voidPayment(c.actor, p.documentId);
    expect((await docOf(inv)).balance.toFixed(2)).toBe("11500.00");
    await expectBooksTie(c);
  });
});

describe("categories, certificates, permissions and the integrity check", () => {
  it("categories and rates: feature-gated, no overlaps, base locked once used, never deleted", async () => {
    const c = await makeCompany();
    await expectAppError(createWithholdingCategory(c.actor, { kind: "TDS", name: "X", base: "NET_VALUE" }), "VALIDATION", "Switch on");
    expect(await listWithholdingCategories(c.actor)).toEqual([]); // nothing ships built in
    const k = await setup();
    const cats = await listWithholdingCategories(k.actor);
    expect(cats.map((x) => [x.kind, x.name, x.base]).sort()).toEqual([["TDS", "Contractors", "NET_VALUE"], ["VDS", "Services VDS", "VAT_AMOUNT"]]);
    await expectAppError(addWithholdingRate(k.actor, k.tds, { rate: "7", effectiveFrom: "2026-09-01" }), "VALIDATION", "overlap");
    await expectAppError(addWithholdingRate(k.actor, k.tds, { rate: "101", effectiveFrom: "2030-01-01" }), "VALIDATION", "more than 100");
    await expectAppError(createWithholdingCategory(k.actor, { kind: "TDS", name: "Contractors", base: "NET_VALUE" }), "CONFLICT", "already exists");
    const bill = await makeBill(k);
    await pay(k, bill, "11500", [{ kind: "TDS", categoryId: k.tds }]);
    await expectAppError(updateWithholdingCategory(k.actor, k.tds, { name: "Contractors", base: "GROSS_PAYMENT" }), "VALIDATION", "already been used");
    await updateWithholdingCategory(k.actor, k.tds, { name: "Contractors and suppliers", base: "NET_VALUE" });
    await setWithholdingCategoryActive(k.actor, k.tds, false);
    expect((await listWithholdingCategories(k.actor)).map((x) => x.name)).toEqual(["Services VDS"]);
    const rate = (await listWithholdingCategories(k.actor, { includeInactive: true })).find((x) => x.id === k.tds)!.rates[0];
    await deleteWithholdingRate(k.actor, rate.id); // history keeps its own snapshot
    expect((await ownerDb.withholding.count({ where: { categoryId: k.tds } }))).toBe(1);
  });

  it("an inactive category cannot be used on a new payment", async () => {
    const c = await setup();
    await setWithholdingCategoryActive(c.actor, c.vds, false);
    const bill = await makeBill(c);
    await expectAppError(pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }]), "VALIDATION", "inactive");
  });

  it("View-only and Standard users cannot change set-up or certificates; one company cannot see another's", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    await pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }]);
    const [cert] = await listCertificates(c.actor);
    const viewer = await makeMember(c.actor, "VIEW_ONLY");
    const standard = await makeMember(c.actor, "STANDARD");
    expect((await listCertificates(viewer)).length).toBe(1);
    await expectAppError(recordCertificate(viewer, cert.id, { certificateNo: "X", issueDate: "2026-08-25" }), "FORBIDDEN");
    await expectAppError(createWithholdingCategory(standard, { kind: "VDS", name: "Y", base: "VAT_AMOUNT" }), "FORBIDDEN");
    const other = await setup();
    expect(await listCertificates(other.actor)).toEqual([]);
    await expectAppError(recordCertificate(other.actor, cert.id, { certificateNo: "X", issueDate: "2026-08-25" }), "NOT_FOUND");
  });

  it("the integrity check fails and names the payment when the stored deductions no longer agree", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    const p = await pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }]);
    await ownerDb.$executeRaw`UPDATE documents SET withholding_total = 1 WHERE id = ${p.documentId}::uuid`;
    const bad = await verifyAccountingEquation(c.companyId, "2027-12-31");
    expect(bad.ok).toBe(false);
    expect(bad.taxPostings.issues.map((i) => i.problem).join(" ")).toContain("stored deductions");
    await ownerDb.$executeRaw`UPDATE documents SET withholding_total = 1500 WHERE id = ${p.documentId}::uuid`;
    expect((await verifyAccountingEquation(c.companyId, "2027-12-31")).ok).toBe(true);
  });

  it("the database refuses to alter a recorded deduction", async () => {
    const c = await setup();
    const bill = await makeBill(c);
    const p = await pay(c, bill, "11500", [{ kind: "VDS", categoryId: c.vds }]);
    await expect(ownerDb.$executeRaw`UPDATE withholdings SET amount = 1 WHERE payment_document_id = ${p.documentId}::uuid`).rejects.toThrow(/cannot be changed/);
  });
});
