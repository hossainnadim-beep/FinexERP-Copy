import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { setClosingDate } from "@/ledger/closing";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { createAccount } from "@/modules/accounts/service";
import { listAuditLog } from "@/modules/audit/service";
import {
  createPurchaseDocument,
  updatePurchaseDocument,
  voidPurchaseDocument,
  type PurchaseDocInput,
} from "@/modules/purchases/documents";
import { applyVendorCredits, payBills, updateBillPayment, voidBillPayment } from "@/modules/purchases/payments";
import { getPurchaseDocument, getVendorOpenDocuments } from "@/modules/purchases/queries";
import { createVendor, setVendorActive, updateVendor } from "@/modules/purchases/vendors";
import { getApAgeing, getVendorBalances } from "@/reports/payables";
import { getTrialBalance } from "@/reports/trial-balance";
import { accountIds, entryLines, expectAppError, makeCompany, makeMember, ownerDb } from "../../../../tests/helpers/fixtures";

/**
 * Purchase posting tests (CLAUDE.md section K), tax OFF.
 * Accounts: 1100 Bank, 1000 Cash, 2000 Accounts Payable, 6100 Rent,
 *           6120 Office Supplies, 1540 Office Equipment, 2xxx credit card (created per test company).
 * Tax-ON variants are added in Phase 6; cash-basis results in Phase 7.
 */

interface Ctx {
  actor: Actor;
  companyId: string;
  acc: Record<string, string>;
  card: string; // credit card account
  landlord: string; // vendor
  supplier: string; // vendor
}

async function setup(): Promise<Ctx> {
  const c = await makeCompany();
  const acc = await accountIds(c.company.id);
  const card = (await createAccount(c.actor, { code: "2050", name: "Company Visa", detailTypeCode: "CREDIT_CARD" })).id;
  const landlord = (await createVendor(c.actor, { name: "Landlord Ltd" })).id;
  const supplier = (await createVendor(c.actor, { name: "Supplier Co" })).id;
  return { actor: c.actor, companyId: c.company.id, acc, card, landlord, supplier };
}

const bill = (c: Ctx, over: Partial<PurchaseDocInput> = {}): PurchaseDocInput => ({
  vendorId: c.landlord,
  date: "2026-07-10",
  referenceNo: "INV-9001",
  lines: [
    { accountId: c.acc["6100"], description: "July rent", amount: "30000" },
    { accountId: c.acc["6120"], amount: "5000" },
  ],
  ...over,
});

/** Accounting equation, trial balance and AP sub-ledger = control all hold (C, E, G). */
async function expectBooksTie(c: Ctx, asOf = "2026-12-31") {
  const check = await verifyAccountingEquation(c.companyId, asOf);
  expect(check.ok, JSON.stringify(check, null, 1)).toBe(true);
  expect(check.payables.difference).toBe("0.00");
  const ageing = await getApAgeing(c.actor, asOf);
  expect(ageing.total).toBe(check.payables.control);
  const tb = await getTrialBalance(c.actor, asOf);
  expect(tb.totalDebit).toBe(tb.totalCredit);
  return check;
}

const balanceOf = async (id: string) => (await ownerDb.document.findUniqueOrThrow({ where: { id } })).balance.toFixed(2);
const currentEntry = async (id: string) => (await ownerDb.document.findUniqueOrThrow({ where: { id } })).currentJournalEntryId!;

describe("bill", () => {
  let c: Ctx;
  beforeAll(async () => {
    c = await setup();
  });

  it("posts Dr Expense per line, Cr Accounts Payable (vendor) — and nothing else", async () => {
    const b = await createPurchaseDocument(c.actor, "BILL", bill(c));
    expect(b.total).toBe("35000.00");
    expect(await entryLines(await currentEntry(b.documentId))).toEqual([
      ["6100", "30000.00", "0.00"],
      ["6120", "5000.00", "0.00"],
      ["2000", "0.00", "35000.00"],
    ]);
    const apLine = await ownerDb.journalLine.findFirstOrThrow({ where: { journalEntryId: await currentEntry(b.documentId), lineNo: 3 } });
    expect(apLine.vendorId).toBe(c.landlord);
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: b.documentId } });
    expect(doc).toMatchObject({ type: "BILL", status: "POSTED", vendorId: c.landlord, referenceNo: "INV-9001" });
    expect(await balanceOf(b.documentId)).toBe("35000.00");
    const check = await expectBooksTie(c);
    expect(check).toMatchObject({ expenses: "35000.00", liabilities: "35000.00", payables: { control: "35000.00", subledger: "35000.00" } });
  });

  it("can be coded to a balance-sheet account (e.g. a fixed asset)", async () => {
    const fresh = await setup();
    const b = await createPurchaseDocument(fresh.actor, "BILL", bill(fresh, { lines: [{ accountId: fresh.acc["1540"], amount: "80000" }] }));
    expect(await entryLines(await currentEntry(b.documentId))).toEqual([["1540", "80000.00", "0.00"], ["2000", "0.00", "80000.00"]]);
    await expectBooksTie(fresh);
  });

  it("sets the due date from the terms (vendor default or chosen) and rejects a due date before the bill date", async () => {
    const terms = await ownerDb.paymentTerm.create({ data: { companyId: c.companyId, name: "Net 45", dueDays: 45 } });
    const a = await createPurchaseDocument(c.actor, "BILL", bill(c, { termsId: terms.id }));
    expect((await getPurchaseDocument(c.actor, a.documentId)).dueDate).toBe("2026-08-24");
    const d = await createPurchaseDocument(c.actor, "BILL", bill(c));
    expect((await getPurchaseDocument(c.actor, d.documentId)).dueDate).toBe("2026-07-10");
    await expectAppError(createPurchaseDocument(c.actor, "BILL", bill(c, { dueDate: "2026-07-01" })), "VALIDATION", "before the bill date");
    await updateVendor(c.actor, c.supplier, { name: "Supplier Co", termsId: terms.id });
    const e = await createPurchaseDocument(c.actor, "BILL", bill(c, { vendorId: c.supplier }));
    expect((await getPurchaseDocument(c.actor, e.documentId)).dueDate).toBe("2026-08-24");
    for (const id of [a.documentId, d.documentId, e.documentId]) await voidPurchaseDocument(c.actor, "BILL", id);
  });

  it("rejects bad input", async () => {
    const other = await setup();
    await expectAppError(createPurchaseDocument(c.actor, "BILL", bill(c, { vendorId: null })), "VALIDATION", "Choose a vendor");
    await expectAppError(createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [] })), "VALIDATION", "at least one line");
    await expectAppError(createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [{ accountId: c.acc["6100"], amount: "0" }] })), "VALIDATION", "greater than zero");
    await expectAppError(createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [{ accountId: c.acc["6100"], amount: "-5" }] })), "VALIDATION", "positive number");
    await expectAppError(createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [{ accountId: c.acc["6100"], amount: "1.234" }] })), "VALIDATION", "decimal places");
    await expectAppError(createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [{ accountId: c.acc["2000"], amount: "5" }] })), "VALIDATION", "control account");
    await expectAppError(createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [{ accountId: c.acc["1200"], amount: "5" }] })), "VALIDATION", "control account");
    await expectAppError(createPurchaseDocument(c.actor, "BILL", bill(c, { vendorId: other.landlord })), "VALIDATION", "Vendor not found");
    await expectAppError(createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [{ accountId: other.acc["6100"], amount: "5" }] })), "VALIDATION", "not found");
    await ownerDb.account.update({ where: { id: c.acc["6130"] }, data: { isActive: false } });
    await expectAppError(createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [{ accountId: c.acc["6130"], amount: "5" }] })), "VALIDATION", "inactive");
  });

  it("numbers bills 1, 2, 3 … and refuses a duplicate number", async () => {
    const fresh = await setup();
    const a = await createPurchaseDocument(fresh.actor, "BILL", bill(fresh));
    const b = await createPurchaseDocument(fresh.actor, "BILL", bill(fresh));
    expect([a.docNo, b.docNo]).toEqual(["1", "2"]);
    await expectAppError(createPurchaseDocument(fresh.actor, "BILL", bill(fresh, { docNo: "1" })), "CONFLICT", "already in use");
    // Same vendor bill number is fine on two bills — it is only a reference.
    await createPurchaseDocument(fresh.actor, "BILL", bill(fresh));
  });

  it("an inactive vendor cannot be used for new bills", async () => {
    const fresh = await setup();
    await setVendorActive(fresh.actor, fresh.supplier, false);
    await expectAppError(createPurchaseDocument(fresh.actor, "BILL", bill(fresh, { vendorId: fresh.supplier })), "VALIDATION", "inactive");
  });

  it("edit = reverse the old entry + post a new one; the audit log records old and new", async () => {
    const fresh = await setup();
    const b = await createPurchaseDocument(fresh.actor, "BILL", bill(fresh));
    const first = await currentEntry(b.documentId);
    const u = await updatePurchaseDocument(fresh.actor, "BILL", b.documentId, bill(fresh, { lines: [{ accountId: fresh.acc["6100"], amount: "31000" }] }));
    expect(u.version).toBe(2);
    const second = await currentEntry(b.documentId);
    expect(second).not.toBe(first);
    const reversal = await ownerDb.journalEntry.findFirstOrThrow({ where: { reversesEntryId: first } });
    expect(await entryLines(reversal.id)).toEqual([["6100", "0.00", "30000.00"], ["6120", "0.00", "5000.00"], ["2000", "35000.00", "0.00"]]);
    expect(await entryLines(second)).toEqual([["6100", "31000.00", "0.00"], ["2000", "0.00", "31000.00"]]);
    expect(await balanceOf(b.documentId)).toBe("31000.00");
    const check = await expectBooksTie(fresh);
    expect(check.payables.control).toBe("31000.00");
    const log = await listAuditLog(fresh.actor, {});
    const entry = log.find((l) => l.action === "bill.update");
    expect(entry).toBeTruthy();
  });

  it("void posts a reversing entry, zeroes the balance, and cannot be repeated or edited", async () => {
    const fresh = await setup();
    const b = await createPurchaseDocument(fresh.actor, "BILL", bill(fresh));
    const v = await voidPurchaseDocument(fresh.actor, "BILL", b.documentId);
    expect(v.reversalEntryNo).toBeGreaterThan(0);
    expect(await balanceOf(b.documentId)).toBe("0.00");
    const check = await expectBooksTie(fresh);
    expect(check).toMatchObject({ expenses: "0.00", payables: { control: "0.00" } });
    await expectAppError(voidPurchaseDocument(fresh.actor, "BILL", b.documentId), "VALIDATION", "already been voided");
    await expectAppError(updatePurchaseDocument(fresh.actor, "BILL", b.documentId, bill(fresh)), "VALIDATION", "voided");
  });
});

describe("expense and cheque (paid at once)", () => {
  it("expense posts Dr Expense, Cr Bank — no Accounts Payable", async () => {
    const c = await setup();
    const e = await createPurchaseDocument(c.actor, "EXPENSE", {
      vendorId: null, date: "2026-07-12", paymentAccountId: c.acc["1100"], paymentMethod: "Cash",
      lines: [{ accountId: c.acc["6120"], amount: "1250.50" }],
    });
    expect(await entryLines(await currentEntry(e.documentId))).toEqual([["6120", "1250.50", "0.00"], ["1100", "0.00", "1250.50"]]);
    expect(await balanceOf(e.documentId)).toBe("0.00");
    const check = await expectBooksTie(c);
    expect(check).toMatchObject({ assets: "-1250.50", expenses: "1250.50", payables: { control: "0.00" } });
  });

  it("expense can be paid by credit card (liability goes up) and may name a vendor", async () => {
    const c = await setup();
    const e = await createPurchaseDocument(c.actor, "EXPENSE", {
      vendorId: c.supplier, date: "2026-07-12", paymentAccountId: c.card, lines: [{ accountId: c.acc["6140"], amount: "999" }],
    });
    expect(await entryLines(await currentEntry(e.documentId))).toEqual([["6140", "999.00", "0.00"], ["2050", "0.00", "999.00"]]);
    const check = await expectBooksTie(c);
    expect(check).toMatchObject({ liabilities: "999.00", payables: { control: "0.00" } });
    expect((await getVendorBalances(c.actor, "2026-12-31")).rows).toEqual([]);
  });

  it("cheque posts Dr Expense, Cr Bank, keeps the cheque number, and is paid from a bank account only", async () => {
    const c = await setup();
    const q = await createPurchaseDocument(c.actor, "CHEQUE", {
      vendorId: c.landlord, date: "2026-07-12", paymentAccountId: c.acc["1100"], referenceNo: "000123",
      lines: [{ accountId: c.acc["6100"], amount: "30000" }],
    });
    expect(await entryLines(await currentEntry(q.documentId))).toEqual([["6100", "30000.00", "0.00"], ["1100", "0.00", "30000.00"]]);
    expect((await ownerDb.document.findUniqueOrThrow({ where: { id: q.documentId } })).referenceNo).toBe("000123");
    await expectAppError(
      createPurchaseDocument(c.actor, "CHEQUE", { vendorId: null, date: "2026-07-12", paymentAccountId: c.card, lines: [{ accountId: c.acc["6100"], amount: "1" }] }),
      "VALIDATION", "bank account",
    );
    await expectAppError(
      createPurchaseDocument(c.actor, "EXPENSE", { vendorId: null, date: "2026-07-12", paymentAccountId: c.acc["6100"], lines: [{ accountId: c.acc["6100"], amount: "1" }] }),
      "VALIDATION", "bank or credit card",
    );
    await expectAppError(
      createPurchaseDocument(c.actor, "EXPENSE", { vendorId: null, date: "2026-07-12", lines: [{ accountId: c.acc["6100"], amount: "1" }] }),
      "VALIDATION", "Choose the account",
    );
    await expectBooksTie(c);
  });

  it("edit and void reverse the entry", async () => {
    const c = await setup();
    const e = await createPurchaseDocument(c.actor, "EXPENSE", {
      vendorId: null, date: "2026-07-12", paymentAccountId: c.acc["1100"], lines: [{ accountId: c.acc["6120"], amount: "100" }],
    });
    await updatePurchaseDocument(c.actor, "EXPENSE", e.documentId, {
      vendorId: null, date: "2026-07-13", paymentAccountId: c.acc["1000"], lines: [{ accountId: c.acc["6120"], amount: "150" }],
    });
    expect(await entryLines(await currentEntry(e.documentId))).toEqual([["6120", "150.00", "0.00"], ["1000", "0.00", "150.00"]]);
    await voidPurchaseDocument(c.actor, "EXPENSE", e.documentId);
    expect(await expectBooksTie(c)).toMatchObject({ assets: "0.00", expenses: "0.00" });
  });
});

describe("pay bills", () => {
  let c: Ctx;
  let b1: string, b2: string;
  beforeAll(async () => {
    c = await setup();
    b1 = (await createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [{ accountId: c.acc["6100"], amount: "10000" }] }))).documentId;
    b2 = (await createPurchaseDocument(c.actor, "BILL", bill(c, { date: "2026-07-20", lines: [{ accountId: c.acc["6100"], amount: "4000" }] }))).documentId;
  });

  it("a payment posts Dr Accounts Payable (vendor), Cr Bank — and settles the bill in the applications table", async () => {
    const p = await payBills(c.actor, {
      vendorId: c.landlord, date: "2026-07-25", amount: "6000", paymentAccountId: c.acc["1100"],
      applications: [{ billId: b1, amount: "6000" }],
    });
    expect(p.unapplied).toBe("0.00");
    expect(await entryLines(await currentEntry(p.documentId))).toEqual([["2000", "6000.00", "0.00"], ["1100", "0.00", "6000.00"]]);
    const apLine = await ownerDb.journalLine.findFirstOrThrow({ where: { journalEntryId: await currentEntry(p.documentId), lineNo: 1 } });
    expect(apLine.vendorId).toBe(c.landlord);
    expect(await balanceOf(b1)).toBe("4000.00"); // partly paid
    expect(await balanceOf(p.documentId)).toBe("0.00");
    const check = await expectBooksTie(c);
    expect(check.payables.control).toBe("8000.00"); // 4,000 + 4,000
    const ageing = await getApAgeing(c.actor, "2026-12-31");
    expect(ageing.rows[0].items.map((i) => [i.docNo, i.open])).toEqual([["1", "4000.00"], ["2", "4000.00"]]);
  });

  it("pays several bills at once; an over-application is rejected", async () => {
    await expectAppError(
      payBills(c.actor, { vendorId: c.landlord, date: "2026-07-26", amount: "5000", paymentAccountId: c.acc["1100"], applications: [{ billId: b1, amount: "4000.01" }] }),
      "VALIDATION", "has only 4000.00 open",
    );
    await expectAppError(
      payBills(c.actor, { vendorId: c.landlord, date: "2026-07-26", amount: "100", paymentAccountId: c.acc["1100"], applications: [{ billId: b1, amount: "200" }] }),
      "VALIDATION", "but paid only",
    );
    const p = await payBills(c.actor, {
      vendorId: c.landlord, date: "2026-07-26", amount: "8000", paymentAccountId: c.card,
      applications: [{ billId: b1, amount: "4000" }, { billId: b2, amount: "4000" }],
    });
    expect(await balanceOf(b1)).toBe("0.00");
    expect(await balanceOf(b2)).toBe("0.00");
    expect(await entryLines(await currentEntry(p.documentId))).toEqual([["2000", "8000.00", "0.00"], ["2050", "0.00", "8000.00"]]);
    const check = await expectBooksTie(c);
    expect(check.payables.control).toBe("0.00");
    expect((await getApAgeing(c.actor, "2026-12-31")).rows).toEqual([]);
  });

  it("a bill of another vendor, a void bill or a bill payment cannot be paid", async () => {
    const fresh = await setup();
    const a = (await createPurchaseDocument(fresh.actor, "BILL", bill(fresh))).documentId;
    const v = (await createPurchaseDocument(fresh.actor, "BILL", bill(fresh))).documentId;
    await voidPurchaseDocument(fresh.actor, "BILL", v);
    const pay = { date: "2026-07-26", amount: "10", paymentAccountId: fresh.acc["1100"] };
    await expectAppError(payBills(fresh.actor, { ...pay, vendorId: fresh.supplier, applications: [{ billId: a, amount: "10" }] }), "VALIDATION", "another vendor");
    await expectAppError(payBills(fresh.actor, { ...pay, vendorId: fresh.landlord, applications: [{ billId: v, amount: "10" }] }), "VALIDATION", "is void");
    await expectAppError(payBills(fresh.actor, { ...pay, vendorId: fresh.landlord, paymentAccountId: fresh.acc["6100"], applications: [] }), "VALIDATION", "bank or credit card");
  });

  it("a payment bigger than the bills stays as a vendor credit (prepayment) and can be applied later", async () => {
    const fresh = await setup();
    const pre = await payBills(fresh.actor, { vendorId: fresh.landlord, date: "2026-07-05", amount: "7000", paymentAccountId: fresh.acc["1100"] });
    expect(pre.unapplied).toBe("7000.00");
    expect(await balanceOf(pre.documentId)).toBe("7000.00");
    // The ledger shows a debit balance with the vendor (we are owed): still ties.
    let check = await expectBooksTie(fresh);
    expect(check.payables.control).toBe("-7000.00");
    const bl = (await createPurchaseDocument(fresh.actor, "BILL", bill(fresh, { lines: [{ accountId: fresh.acc["6100"], amount: "5000" }] }))).documentId;
    const open = await getVendorOpenDocuments(fresh.actor, fresh.landlord);
    expect(open.bills.map((x) => x.balance)).toEqual(["5000.00"]);
    expect(open.credits.map((x) => x.balance)).toEqual(["7000.00"]);
    await expectAppError(
      applyVendorCredits(fresh.actor, { billId: bl, date: "2026-07-20", credits: [{ documentId: pre.documentId, amount: "7000" }] }),
      "VALIDATION", "only 5000.00 open",
    );
    await applyVendorCredits(fresh.actor, { billId: bl, date: "2026-07-20", credits: [{ documentId: pre.documentId, amount: "5000" }] });
    expect(await balanceOf(bl)).toBe("0.00");
    expect(await balanceOf(pre.documentId)).toBe("2000.00");
    check = await expectBooksTie(fresh);
    expect(check.payables.control).toBe("-2000.00");
    expect((await getVendorBalances(fresh.actor, "2026-12-31")).rows).toEqual([expect.objectContaining({ name: "Landlord Ltd", balance: "-2000.00" })]);
  });

  it("editing a payment reverses and reposts it and re-applies it to different bills", async () => {
    const fresh = await setup();
    const a = (await createPurchaseDocument(fresh.actor, "BILL", bill(fresh, { lines: [{ accountId: fresh.acc["6100"], amount: "1000" }] }))).documentId;
    const b = (await createPurchaseDocument(fresh.actor, "BILL", bill(fresh, { lines: [{ accountId: fresh.acc["6100"], amount: "2000" }] }))).documentId;
    const p = await payBills(fresh.actor, { vendorId: fresh.landlord, date: "2026-07-15", amount: "1000", paymentAccountId: fresh.acc["1100"], applications: [{ billId: a, amount: "1000" }] });
    const first = await currentEntry(p.documentId);
    const u = await updateBillPayment(fresh.actor, p.documentId, {
      vendorId: fresh.landlord, date: "2026-07-16", amount: "1500", paymentAccountId: fresh.acc["1100"], applications: [{ billId: b, amount: "1500" }],
    });
    expect(u.version).toBe(2);
    expect(await balanceOf(a)).toBe("1000.00");
    expect(await balanceOf(b)).toBe("500.00");
    expect(await entryLines(await currentEntry(p.documentId))).toEqual([["2000", "1500.00", "0.00"], ["1100", "0.00", "1500.00"]]);
    expect((await ownerDb.journalEntry.findFirst({ where: { reversesEntryId: first } }))).toBeTruthy();
    const check = await expectBooksTie(fresh);
    expect(check.payables.control).toBe("1500.00");
  });

  it("voiding a payment reopens the bill; voiding a bill releases its payment as a credit", async () => {
    const fresh = await setup();
    const a = (await createPurchaseDocument(fresh.actor, "BILL", bill(fresh, { lines: [{ accountId: fresh.acc["6100"], amount: "1000" }] }))).documentId;
    const p = await payBills(fresh.actor, { vendorId: fresh.landlord, date: "2026-07-15", amount: "1000", paymentAccountId: fresh.acc["1100"], applications: [{ billId: a, amount: "1000" }] });
    await voidBillPayment(fresh.actor, p.documentId);
    expect(await balanceOf(a)).toBe("1000.00");
    expect(await expectBooksTie(fresh)).toMatchObject({ payables: { control: "1000.00" } });
    await expectAppError(voidBillPayment(fresh.actor, p.documentId), "VALIDATION", "already been voided");

    const p2 = await payBills(fresh.actor, { vendorId: fresh.landlord, date: "2026-07-16", amount: "1000", paymentAccountId: fresh.acc["1100"], applications: [{ billId: a, amount: "1000" }] });
    await voidPurchaseDocument(fresh.actor, "BILL", a);
    expect(await balanceOf(p2.documentId)).toBe("1000.00"); // credit with the vendor again
    expect(await expectBooksTie(fresh)).toMatchObject({ payables: { control: "-1000.00" } });
  });

  it("a bill cannot be edited below what has been paid, nor change vendor once paid", async () => {
    const fresh = await setup();
    const a = (await createPurchaseDocument(fresh.actor, "BILL", bill(fresh, { lines: [{ accountId: fresh.acc["6100"], amount: "1000" }] }))).documentId;
    await payBills(fresh.actor, { vendorId: fresh.landlord, date: "2026-07-15", amount: "600", paymentAccountId: fresh.acc["1100"], applications: [{ billId: a, amount: "600" }] });
    await expectAppError(updatePurchaseDocument(fresh.actor, "BILL", a, bill(fresh, { lines: [{ accountId: fresh.acc["6100"], amount: "500" }] })), "VALIDATION", "cannot be less");
    await expectAppError(updatePurchaseDocument(fresh.actor, "BILL", a, bill(fresh, { vendorId: fresh.supplier })), "VALIDATION", "vendor cannot be changed");
    await updatePurchaseDocument(fresh.actor, "BILL", a, bill(fresh, { lines: [{ accountId: fresh.acc["6100"], amount: "1200" }] }));
    expect(await balanceOf(a)).toBe("600.00");
    await expectBooksTie(fresh);
  });
});

describe("vendor credit", () => {
  it("posts Dr Accounts Payable (vendor), Cr Expense, and is applied to a bill", async () => {
    const c = await setup();
    const bl = (await createPurchaseDocument(c.actor, "BILL", bill(c, { lines: [{ accountId: c.acc["6120"], amount: "5000" }] }))).documentId;
    const vc = await createPurchaseDocument(c.actor, "VENDOR_CREDIT", {
      vendorId: c.landlord, date: "2026-07-18", lines: [{ accountId: c.acc["6120"], description: "Returned goods", amount: "1200" }],
    });
    expect(await entryLines(await currentEntry(vc.documentId))).toEqual([["2000", "1200.00", "0.00"], ["6120", "0.00", "1200.00"]]);
    expect(await balanceOf(vc.documentId)).toBe("1200.00");
    expect(await expectBooksTie(c)).toMatchObject({ expenses: "3800.00", payables: { control: "3800.00" } });
    await applyVendorCredits(c.actor, { billId: bl, date: "2026-07-19", credits: [{ documentId: vc.documentId, amount: "1200" }] });
    expect(await balanceOf(bl)).toBe("3800.00");
    expect(await balanceOf(vc.documentId)).toBe("0.00");
    const detail = await getPurchaseDocument(c.actor, bl);
    expect(detail.appliedFrom.map((a) => [a.label, a.amount])).toEqual([["Vendor credit 1", "1200.00"]]);
    await expectBooksTie(c);
    // Voiding the vendor credit reopens the bill.
    await voidPurchaseDocument(c.actor, "VENDOR_CREDIT", vc.documentId);
    expect(await balanceOf(bl)).toBe("5000.00");
    expect(await expectBooksTie(c)).toMatchObject({ payables: { control: "5000.00" } });
  });

  it("a credit of another vendor, or more than its balance, cannot be applied", async () => {
    const c = await setup();
    const bl = (await createPurchaseDocument(c.actor, "BILL", bill(c))).documentId;
    const other = await createPurchaseDocument(c.actor, "VENDOR_CREDIT", { vendorId: c.supplier, date: "2026-07-18", lines: [{ accountId: c.acc["6120"], amount: "100" }] });
    const mine = await createPurchaseDocument(c.actor, "VENDOR_CREDIT", { vendorId: c.landlord, date: "2026-07-18", lines: [{ accountId: c.acc["6120"], amount: "100" }] });
    await expectAppError(applyVendorCredits(c.actor, { billId: bl, date: "2026-07-19", credits: [{ documentId: other.documentId, amount: "50" }] }), "VALIDATION", "another vendor");
    await expectAppError(applyVendorCredits(c.actor, { billId: bl, date: "2026-07-19", credits: [{ documentId: mine.documentId, amount: "100.01" }] }), "VALIDATION", "only 100.00 available");
    await expectAppError(applyVendorCredits(c.actor, { billId: bl, date: "2026-07-19", credits: [{ documentId: bl, amount: "1" }] }), "VALIDATION", "Credit not found");
  });
});

describe("period close, tenancy and permissions", () => {
  it("nothing can be posted, edited or voided in a closed period without the Admin override", async () => {
    const c = await setup();
    const bl = (await createPurchaseDocument(c.actor, "BILL", bill(c, { date: "2026-06-20" }))).documentId;
    const pw = `close-${randomUUID()}`;
    await setClosingDate(c.actor, { closingDate: "2026-06-30", password: pw });
    await expectAppError(createPurchaseDocument(c.actor, "BILL", bill(c, { date: "2026-06-30" })), "CLOSED_PERIOD");
    await expectAppError(updatePurchaseDocument(c.actor, "BILL", bl, bill(c, { date: "2026-07-15" })), "CLOSED_PERIOD");
    await expectAppError(voidPurchaseDocument(c.actor, "BILL", bl), "CLOSED_PERIOD");
    // A payment made in July can still be applied to the June bill (the application is dated in July).
    await payBills(c.actor, { vendorId: c.landlord, date: "2026-07-05", amount: "100", paymentAccountId: c.acc["1100"], applications: [{ billId: bl, amount: "100" }] });
    await voidPurchaseDocument(c.actor, "BILL", bl, { password: pw, reason: "Duplicate bill" });
    await expectBooksTie(c);
  });

  it("another company's vendors, bills and accounts are invisible", async () => {
    const a = await setup();
    const b = await setup();
    const billA = (await createPurchaseDocument(a.actor, "BILL", bill(a))).documentId;
    await expectAppError(getPurchaseDocument(b.actor, billA), "NOT_FOUND");
    await expectAppError(voidPurchaseDocument(b.actor, "BILL", billA), "NOT_FOUND");
    await expectAppError(payBills(b.actor, { vendorId: a.landlord, date: "2026-07-26", amount: "10", paymentAccountId: b.acc["1100"] }), "VALIDATION", "Vendor not found");
    expect((await getVendorBalances(b.actor, "2026-12-31")).rows).toEqual([]);
  });

  it("view-only users can read but not write", async () => {
    const c = await setup();
    const viewer = await makeMember(c.actor, "VIEW_ONLY");
    const standard = await makeMember(c.actor, "STANDARD");
    await expectAppError(createPurchaseDocument(viewer, "BILL", bill(c)), "FORBIDDEN");
    await expectAppError(createVendor(viewer, { name: "X" }), "FORBIDDEN");
    await expectAppError(payBills(viewer, { vendorId: c.landlord, date: "2026-07-26", amount: "10", paymentAccountId: c.acc["1100"] }), "FORBIDDEN");
    const id = (await createPurchaseDocument(standard, "BILL", bill(c))).documentId;
    expect((await getPurchaseDocument(viewer, id)).docNo).toBe("1");
    expect((await getApAgeing(viewer, "2026-12-31")).total).toBe("35000.00");
  });
});

describe("vendors", () => {
  it("names are unique per company; registration fields are optional; vendors are made inactive, never deleted", async () => {
    const c = await setup();
    await expectAppError(createVendor(c.actor, { name: "Landlord Ltd" }), "CONFLICT", "already exists");
    const v = await createVendor(c.actor, { name: "Registered Ltd", bin: "123456789", tin: "987654321", isVatRegistered: true, address: "Dhaka" });
    expect(v).toMatchObject({ bin: "123456789", isVatRegistered: true });
    await expectAppError(createVendor(c.actor, { name: "  " }), "VALIDATION", "required");
    await expectAppError(createVendor(c.actor, { name: "Bad terms", termsId: "00000000-0000-4000-8000-000000000000" }), "VALIDATION", "terms not found");
    const off = await setVendorActive(c.actor, v.id, false);
    expect(off.isActive).toBe(false);
    expect(await ownerDb.vendor.count({ where: { id: v.id } })).toBe(1);
  });
});
