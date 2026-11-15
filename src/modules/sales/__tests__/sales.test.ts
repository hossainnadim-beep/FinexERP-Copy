import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@/lib/db";
import type { Actor } from "@/lib/rbac";
import { setClosingDate } from "@/ledger/closing";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { listAuditLog } from "@/modules/audit/service";
import { createCustomer, setCustomerActive } from "@/modules/sales/customers";
import {
  convertEstimateToInvoice,
  createSalesDocument,
  setEstimateStatus,
  updateSalesDocument,
  voidSalesDocument,
  type SalesDocInput,
} from "@/modules/sales/documents";
import { createItem } from "@/modules/sales/items";
import { applyCredits, createRefund, receivePayment, updatePayment, voidPayment, voidRefund } from "@/modules/sales/payments";
import { getCustomerOpenDocuments, getSalesDocument } from "@/modules/sales/queries";
import { getArAgeing, getCustomerBalances, getCustomerStatement } from "@/reports/receivables";
import { getTrialBalance } from "@/reports/trial-balance";
import { accountIds, entryLines, expectAppError, makeCompany, makeMember, ownerDb } from "../../../../tests/helpers/fixtures";

/**
 * Sales posting tests (CLAUDE.md section K), tax OFF.
 * Accounts: 1100 Bank, 1190 Undeposited Funds, 1200 Accounts Receivable,
 *           4000 Sales, 4100 Service Revenue.
 * Tax-ON variants are added in Phase 6; cash-basis results in Phase 7.
 */

interface Ctx {
  actor: Actor;
  userId: string;
  companyId: string;
  acc: Record<string, string>;
  karim: string; // customer
  rahim: string; // customer
  consulting: string; // service item → 4100
  widget: string; // product item → 4000
}

async function setup(): Promise<Ctx> {
  const c = await makeCompany();
  const acc = await accountIds(c.company.id);
  const karim = (await createCustomer(c.actor, { name: "Karim Stores" })).id;
  const rahim = (await createCustomer(c.actor, { name: "Rahim Traders" })).id;
  const consulting = (await createItem(c.actor, { type: "SERVICE", name: "Consulting", salesPrice: "5000", incomeAccountId: acc["4100"] })).id;
  const widget = (await createItem(c.actor, { type: "NON_INVENTORY", name: "Widget", salesPrice: "250", incomeAccountId: acc["4000"] })).id;
  return { actor: c.actor, userId: c.userId, companyId: c.company.id, acc, karim, rahim, consulting, widget };
}

const invoice = (c: Ctx, over: Partial<SalesDocInput> = {}): SalesDocInput => ({
  customerId: c.karim,
  date: "2026-07-10",
  lines: [
    { itemId: c.consulting, quantity: "2", unitPrice: "5000" },
    { itemId: c.widget, quantity: "10", unitPrice: "250" },
  ],
  ...over,
});

/** Accounting equation, trial balance and AR sub-ledger = control all hold (C, E, G). */
async function expectBooksTie(c: Ctx, asOf = "2026-12-31") {
  const check = await verifyAccountingEquation(c.companyId, asOf);
  expect(check.ok, JSON.stringify(check, null, 1)).toBe(true);
  expect(check.receivables.difference).toBe("0.00");
  const ageing = await getArAgeing(c.actor, asOf);
  expect(ageing.total).toBe(check.receivables.control);
  return check;
}

const balanceOf = async (id: string) => (await ownerDb.document.findUniqueOrThrow({ where: { id } })).balance.toFixed(2);

describe("invoice", () => {
  let c: Ctx;
  beforeAll(async () => {
    c = await setup();
  });

  it("posts Dr Accounts Receivable, Cr Revenue per line — and nothing else", async () => {
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    expect(inv.total).toBe("12500.00");
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: inv.documentId } });
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([
      ["1200", "12500.00", "0.00"],
      ["4100", "0.00", "10000.00"],
      ["4000", "0.00", "2500.00"],
    ]);
    const arLine = await ownerDb.journalLine.findFirstOrThrow({ where: { journalEntryId: doc.currentJournalEntryId!, lineNo: 1 } });
    expect(arLine.customerId).toBe(c.karim);
    expect(doc).toMatchObject({ type: "INVOICE", status: "POSTED", customerId: c.karim });
    expect(doc.balance.toFixed(2)).toBe("12500.00");
    const check = await expectBooksTie(c);
    expect(check).toMatchObject({ assets: "12500.00", income: "12500.00", receivables: { control: "12500.00", subledger: "12500.00" } });
  });

  it("computes line amounts as quantity × rate, rounded to the paisa", async () => {
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c, {
      lines: [{ itemId: c.widget, quantity: "3", unitPrice: "33.3333" }, { itemId: c.widget, quantity: "0.5", unitPrice: "10.01" }],
    }));
    // 99.9999 → 100.00 ; 5.005 → 5.01
    expect(inv.total).toBe("105.01");
    const lines = await ownerDb.documentLine.findMany({ where: { documentId: inv.documentId }, orderBy: { lineNo: "asc" } });
    expect(lines.map((l) => l.amount.toFixed(2))).toEqual(["100.00", "5.01"]);
    await voidSalesDocument(c.actor, "INVOICE", inv.documentId);
  });

  it("sets the due date from the terms (customer default or chosen)", async () => {
    const terms = await ownerDb.paymentTerm.create({ data: { companyId: c.companyId, name: "Net 45", dueDays: 45 } });
    const a = await createSalesDocument(c.actor, "INVOICE", invoice(c, { termsId: terms.id }));
    expect((await getSalesDocument(c.actor, a.documentId)).dueDate).toBe("2026-08-24");
    const b = await createSalesDocument(c.actor, "INVOICE", invoice(c, { dueDate: "2026-07-31" }));
    expect((await getSalesDocument(c.actor, b.documentId)).dueDate).toBe("2026-07-31");
    const d = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    expect((await getSalesDocument(c.actor, d.documentId)).dueDate).toBe("2026-07-10"); // no terms: due on receipt
    await expectAppError(createSalesDocument(c.actor, "INVOICE", invoice(c, { dueDate: "2026-07-01" })), "VALIDATION", "before the invoice date");
    for (const id of [a.documentId, b.documentId, d.documentId]) await voidSalesDocument(c.actor, "INVOICE", id);
  });

  it("rejects bad input", async () => {
    await expectAppError(createSalesDocument(c.actor, "INVOICE", invoice(c, { customerId: null })), "VALIDATION", "Choose a customer");
    await expectAppError(createSalesDocument(c.actor, "INVOICE", invoice(c, { lines: [] })), "VALIDATION", "at least one line");
    await expectAppError(createSalesDocument(c.actor, "INVOICE", invoice(c, { lines: [{ itemId: c.widget, quantity: "0", unitPrice: "5" }] })), "VALIDATION", "quantity must be greater than zero");
    await expectAppError(createSalesDocument(c.actor, "INVOICE", invoice(c, { lines: [{ itemId: c.widget, quantity: "1", unitPrice: "0" }] })), "VALIDATION", "total must be greater than zero");
    await expectAppError(createSalesDocument(c.actor, "INVOICE", invoice(c, { lines: [{ itemId: c.widget, quantity: "1", unitPrice: "-5" }] })), "VALIDATION", "positive number");
    await expectAppError(createSalesDocument(c.actor, "INVOICE", invoice(c, { lines: [{ itemId: randomUUID(), quantity: "1", unitPrice: "5" }] })), "VALIDATION", "not found");
    const other = await setup();
    await expectAppError(createSalesDocument(c.actor, "INVOICE", invoice(c, { customerId: other.karim })), "VALIDATION", "Customer not found");
    await expectAppError(createSalesDocument(c.actor, "INVOICE", invoice(c, { lines: [{ itemId: other.widget, quantity: "1", unitPrice: "5" }] })), "VALIDATION", "not found");
  });

  it("numbers invoices 1, 2, 3 … and refuses a duplicate number", async () => {
    const fresh = await setup();
    const a = await createSalesDocument(fresh.actor, "INVOICE", invoice(fresh));
    const b = await createSalesDocument(fresh.actor, "INVOICE", invoice(fresh));
    expect([a.docNo, b.docNo]).toEqual(["1", "2"]);
    await expectAppError(createSalesDocument(fresh.actor, "INVOICE", invoice(fresh, { docNo: "1" })), "CONFLICT", "already in use");
    // Payments have their own numbering.
    const p = await receivePayment(fresh.actor, { customerId: fresh.karim, date: "2026-07-11", amount: "1", depositAccountId: fresh.acc["1100"] });
    expect(p.docNo).toBe("1");
  });

  it("an inactive customer cannot get a new invoice", async () => {
    const fresh = await setup();
    await setCustomerActive(fresh.actor, fresh.rahim, false);
    await expectAppError(createSalesDocument(fresh.actor, "INVOICE", invoice(fresh, { customerId: fresh.rahim })), "VALIDATION", "inactive");
  });
});

describe("sales receipt", () => {
  it("posts Dr Undeposited Funds (or Bank), Cr Revenue; no Accounts Receivable", async () => {
    const c = await setup();
    const r = await createSalesDocument(c.actor, "SALES_RECEIPT", {
      date: "2026-07-12", depositAccountId: c.acc["1190"], paymentMethod: "bKash",
      lines: [{ itemId: c.widget, quantity: "4", unitPrice: "250" }],
    });
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } });
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["1190", "1000.00", "0.00"], ["4000", "0.00", "1000.00"]]);
    expect(doc.balance.toFixed(2)).toBe("0.00");
    expect(doc.customerId).toBeNull(); // customer is optional on a receipt

    const r2 = await createSalesDocument(c.actor, "SALES_RECEIPT", {
      customerId: c.karim, date: "2026-07-12", depositAccountId: c.acc["1110"], // bKash wallet (bank-type)
      lines: [{ itemId: c.consulting, quantity: "1", unitPrice: "5000" }],
    });
    const doc2 = await ownerDb.document.findUniqueOrThrow({ where: { id: r2.documentId } });
    expect(await entryLines(doc2.currentJournalEntryId!)).toEqual([["1110", "5000.00", "0.00"], ["4100", "0.00", "5000.00"]]);

    await expectAppError(
      createSalesDocument(c.actor, "SALES_RECEIPT", { date: "2026-07-12", depositAccountId: c.acc["6100"], lines: [{ itemId: c.widget, quantity: "1", unitPrice: "1" }] }),
      "VALIDATION",
      "bank account or Undeposited Funds",
    );
    await expectAppError(
      createSalesDocument(c.actor, "SALES_RECEIPT", { date: "2026-07-12", lines: [{ itemId: c.widget, quantity: "1", unitPrice: "1" }] }),
      "VALIDATION",
      "deposited to",
    );
    const check = await expectBooksTie(c);
    expect(check.receivables.control).toBe("0.00");
  });
});

describe("receive payment", () => {
  it("full payment: Dr Bank, Cr Accounts Receivable; invoice is paid", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    const p = await receivePayment(c.actor, {
      customerId: c.karim, date: "2026-08-01", amount: "12500", depositAccountId: c.acc["1100"], paymentMethod: "Bank transfer (BEFTN)",
      applications: [{ invoiceId: inv.documentId, amount: "12500" }],
    });
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: p.documentId } });
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["1100", "12500.00", "0.00"], ["1200", "0.00", "12500.00"]]);
    expect(await balanceOf(inv.documentId)).toBe("0.00");
    expect(await balanceOf(p.documentId)).toBe("0.00");
    const check = await expectBooksTie(c);
    expect(check.receivables.control).toBe("0.00");
    const app = await ownerDb.application.findFirstOrThrow({ where: { sourceDocumentId: p.documentId } });
    expect(app.appliedDate.toISOString().slice(0, 10)).toBe("2026-08-01");
  });

  it("partial payment leaves the rest open; a second payment settles it", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    await receivePayment(c.actor, { customerId: c.karim, date: "2026-07-20", amount: "5000", depositAccountId: c.acc["1100"], applications: [{ invoiceId: inv.documentId, amount: "5000" }] });
    expect(await balanceOf(inv.documentId)).toBe("7500.00");
    let check = await expectBooksTie(c);
    expect(check.receivables.control).toBe("7500.00");

    // As at a date between the two payments, and before the first one.
    expect((await verifyAccountingEquation(c.companyId, "2026-07-15")).receivables.control).toBe("12500.00");
    expect((await getArAgeing(c.actor, "2026-07-15")).total).toBe("12500.00");

    await receivePayment(c.actor, { customerId: c.karim, date: "2026-08-20", amount: "7500", depositAccountId: c.acc["1190"], applications: [{ invoiceId: inv.documentId, amount: "7500" }] });
    expect(await balanceOf(inv.documentId)).toBe("0.00");
    check = await expectBooksTie(c);
    expect(check.receivables.control).toBe("0.00");
    expect((await getArAgeing(c.actor, "2026-07-31")).total).toBe("7500.00");
  });

  it("one payment across two invoices, with the rest left as an unapplied credit", async () => {
    const c = await setup();
    const a = await createSalesDocument(c.actor, "INVOICE", invoice(c, { lines: [{ itemId: c.widget, quantity: "4", unitPrice: "250" }] }));
    const b = await createSalesDocument(c.actor, "INVOICE", invoice(c, { lines: [{ itemId: c.widget, quantity: "8", unitPrice: "250" }] }));
    const p = await receivePayment(c.actor, {
      customerId: c.karim, date: "2026-07-15", amount: "3500", depositAccountId: c.acc["1100"],
      applications: [{ invoiceId: a.documentId, amount: "1000" }, { invoiceId: b.documentId, amount: "2000" }],
    });
    expect(p.unapplied).toBe("500.00");
    expect(await balanceOf(p.documentId)).toBe("500.00");
    const open = await getCustomerOpenDocuments(c.actor, c.karim);
    expect(open.invoices).toEqual([]);
    expect(open.credits.map((x) => [x.label, x.balance])).toEqual([[`Payment ${p.docNo}`, "500.00"]]);
    const check = await expectBooksTie(c);
    expect(check.receivables.control).toBe("-500.00"); // customer is in credit
  });

  it("a payment with nothing applied is a credit on the customer, applied later", async () => {
    const c = await setup();
    const p = await receivePayment(c.actor, { customerId: c.karim, date: "2026-07-01", amount: "2000", depositAccountId: c.acc["1100"] });
    expect((await verifyAccountingEquation(c.companyId, "2026-12-31")).receivables.control).toBe("-2000.00");
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c, { date: "2026-07-05", lines: [{ itemId: c.widget, quantity: "4", unitPrice: "250" }] }));
    await applyCredits(c.actor, { invoiceId: inv.documentId, date: "2026-07-06", credits: [{ documentId: p.documentId, amount: "1000" }] });
    expect(await balanceOf(inv.documentId)).toBe("0.00");
    expect(await balanceOf(p.documentId)).toBe("1000.00");
    const app = await ownerDb.application.findFirstOrThrow({ where: { sourceDocumentId: p.documentId } });
    expect(app.appliedDate.toISOString().slice(0, 10)).toBe("2026-07-06");
    // Applying credit never touches the ledger.
    expect(await ownerDb.journalEntry.count({ where: { companyId: c.companyId } })).toBe(2);
    const check = await expectBooksTie(c);
    expect(check.receivables.control).toBe("-1000.00");
  });

  it("refuses over-payment of an invoice, applying more than received, and other customers' invoices", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    const rahimInv = await createSalesDocument(c.actor, "INVOICE", invoice(c, { customerId: c.rahim }));
    const pay = (amount: string, apps: { invoiceId: string; amount: string }[]) =>
      receivePayment(c.actor, { customerId: c.karim, date: "2026-07-20", amount, depositAccountId: c.acc["1100"], applications: apps });
    await expectAppError(pay("20000", [{ invoiceId: inv.documentId, amount: "12500.01" }]), "VALIDATION", "has only 12500.00 open");
    await expectAppError(pay("100", [{ invoiceId: inv.documentId, amount: "200" }]), "VALIDATION", "received only 100.00");
    await expectAppError(pay("100", [{ invoiceId: rahimInv.documentId, amount: "100" }]), "VALIDATION", "another customer");
    await expectAppError(pay("0", []), "VALIDATION", "amount received");
    await expectAppError(
      receivePayment(c.actor, { customerId: c.karim, date: "2026-07-20", amount: "5", depositAccountId: c.acc["4000"] }),
      "VALIDATION",
      "bank account or Undeposited Funds",
    );
    expect(await ownerDb.document.count({ where: { companyId: c.companyId, type: "PAYMENT" } })).toBe(0);
  });

  it("editing a payment reverses and reposts, and re-applies it", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    const p = await receivePayment(c.actor, { customerId: c.karim, date: "2026-07-20", amount: "5000", depositAccountId: c.acc["1100"], applications: [{ invoiceId: inv.documentId, amount: "5000" }] });
    await updatePayment(c.actor, p.documentId, { customerId: c.karim, date: "2026-07-21", amount: "6000", depositAccountId: c.acc["1100"], applications: [{ invoiceId: inv.documentId, amount: "6000" }] });
    const entries = await ownerDb.journalEntry.findMany({ where: { sourceId: p.documentId }, orderBy: { entryNo: "asc" } });
    expect(entries.map((e) => [e.isReversal, e.sourceVersion])).toEqual([[false, 1], [true, 1], [false, 2]]);
    expect(await entryLines(entries[2].id)).toEqual([["1100", "6000.00", "0.00"], ["1200", "0.00", "6000.00"]]);
    expect(await balanceOf(inv.documentId)).toBe("6500.00");
    await expectBooksTie(c);
  });

  it("voiding a payment re-opens the invoices it paid", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    const p = await receivePayment(c.actor, { customerId: c.karim, date: "2026-07-20", amount: "12500", depositAccountId: c.acc["1100"], applications: [{ invoiceId: inv.documentId, amount: "12500" }] });
    await voidPayment(c.actor, p.documentId);
    expect(await balanceOf(inv.documentId)).toBe("12500.00");
    expect(await ownerDb.application.count({ where: { sourceDocumentId: p.documentId } })).toBe(0);
    const tb = await getTrialBalance(c.actor, "2026-12-31");
    expect(tb.rows.map((r) => [r.code, r.debit, r.credit])).toEqual([["1200", "12500.00", ""], ["4000", "", "2500.00"], ["4100", "", "10000.00"]]);
    await expectBooksTie(c);
  });
});

describe("invoice edit and void", () => {
  it("edit = reverse + repost; the old entry stays", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    await updateSalesDocument(c.actor, "INVOICE", inv.documentId, invoice(c, { lines: [{ itemId: c.consulting, quantity: "1", unitPrice: "6000" }] }));
    const entries = await ownerDb.journalEntry.findMany({ where: { sourceId: inv.documentId }, orderBy: { entryNo: "asc" } });
    expect(entries.map((e) => [e.isReversal, e.sourceVersion, e.entryDate.toISOString().slice(0, 10)])).toEqual([
      [false, 1, "2026-07-10"], [true, 1, "2026-07-10"], [false, 2, "2026-07-10"],
    ]);
    expect(await entryLines(entries[1].id)).toEqual([["1200", "0.00", "12500.00"], ["4100", "10000.00", "0.00"], ["4000", "2500.00", "0.00"]]);
    expect(await entryLines(entries[2].id)).toEqual([["1200", "6000.00", "0.00"], ["4100", "0.00", "6000.00"]]);
    expect(await balanceOf(inv.documentId)).toBe("6000.00");
    const log = (await listAuditLog(c.actor)).find((r) => r.action === "invoice.update")!;
    expect(log.oldValue).toMatchObject({ total: "12500.00" });
    expect(log.newValue).toMatchObject({ total: "6000.00", lines: [{ item: "Consulting", quantity: "1", amount: "6000.00" }] });
    await expectBooksTie(c);
  });

  it("a part-paid invoice keeps its payment; its total cannot fall below what was received", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    await receivePayment(c.actor, { customerId: c.karim, date: "2026-07-20", amount: "5000", depositAccountId: c.acc["1100"], applications: [{ invoiceId: inv.documentId, amount: "5000" }] });
    await expectAppError(
      updateSalesDocument(c.actor, "INVOICE", inv.documentId, invoice(c, { lines: [{ itemId: c.widget, quantity: "1", unitPrice: "4999.99" }] })),
      "VALIDATION",
      "5000.00 has already been received",
    );
    await expectAppError(updateSalesDocument(c.actor, "INVOICE", inv.documentId, invoice(c, { customerId: c.rahim })), "VALIDATION", "customer cannot be changed");
    await updateSalesDocument(c.actor, "INVOICE", inv.documentId, invoice(c, { date: "2026-07-25", lines: [{ itemId: c.consulting, quantity: "1", unitPrice: "8000" }] }));
    expect(await balanceOf(inv.documentId)).toBe("3000.00");
    // The application is moved so it is never dated before the invoice.
    const app = await ownerDb.application.findFirstOrThrow({ where: { targetDocumentId: inv.documentId } });
    expect(app.appliedDate.toISOString().slice(0, 10)).toBe("2026-07-25");
    await expectBooksTie(c);
    await expectBooksTie(c, "2026-07-22");
  });

  it("voiding a paid invoice reverses it and turns the payment into an unapplied credit", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    const p = await receivePayment(c.actor, { customerId: c.karim, date: "2026-07-20", amount: "12500", depositAccountId: c.acc["1100"], applications: [{ invoiceId: inv.documentId, amount: "12500" }] });
    await voidSalesDocument(c.actor, "INVOICE", inv.documentId);
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: inv.documentId } });
    expect(doc.status).toBe("VOID");
    expect(await balanceOf(p.documentId)).toBe("12500.00");
    expect((await getCustomerBalances(c.actor, "2026-12-31")).rows).toEqual([{ customerId: c.karim, name: "Karim Stores", balance: "-12500.00" }]);
    await expectAppError(voidSalesDocument(c.actor, "INVOICE", inv.documentId), "VALIDATION", "already been voided");
    await expectAppError(updateSalesDocument(c.actor, "INVOICE", inv.documentId, invoice(c)), "VALIDATION", "voided");
    expect((await listAuditLog(c.actor)).find((r) => r.action === "invoice.void")!.summary).toContain("1 applied payment(s)/credit(s) released");
    await expectBooksTie(c);
  });

  it("closed period: editing or voiding an invoice needs the closing override", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c, { date: "2026-06-15" }));
    const pw = `close-${randomUUID()}`;
    await setClosingDate(c.actor, { closingDate: "2026-06-30", password: pw });
    await expectAppError(createSalesDocument(c.actor, "INVOICE", invoice(c, { date: "2026-06-30" })), "CLOSED_PERIOD");
    await expectAppError(updateSalesDocument(c.actor, "INVOICE", inv.documentId, invoice(c, { date: "2026-07-15" })), "CLOSED_PERIOD");
    await expectAppError(voidSalesDocument(c.actor, "INVOICE", inv.documentId), "CLOSED_PERIOD");
    // A payment received in July can still be applied to the June invoice (the application is dated in July).
    await receivePayment(c.actor, { customerId: c.karim, date: "2026-07-05", amount: "100", depositAccountId: c.acc["1100"], applications: [{ invoiceId: inv.documentId, amount: "100" }] });
    await voidSalesDocument(c.actor, "INVOICE", inv.documentId, { password: pw, reason: "Duplicate invoice" });
    await expectBooksTie(c);
  });
});

describe("credit note", () => {
  it("posts Dr Revenue per line, Cr Accounts Receivable; applied to an invoice it reduces the balance", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    const cn = await createSalesDocument(c.actor, "CREDIT_NOTE", { customerId: c.karim, date: "2026-07-15", lines: [{ itemId: c.widget, quantity: "2", unitPrice: "250" }] });
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: cn.documentId } });
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["4000", "500.00", "0.00"], ["1200", "0.00", "500.00"]]);
    expect(await balanceOf(cn.documentId)).toBe("500.00");
    await expectBooksTie(c);

    await applyCredits(c.actor, { invoiceId: inv.documentId, date: "2026-07-16", credits: [{ documentId: cn.documentId, amount: "500" }] });
    expect(await balanceOf(inv.documentId)).toBe("12000.00");
    expect(await balanceOf(cn.documentId)).toBe("0.00");
    const check = await expectBooksTie(c);
    expect(check).toMatchObject({ income: "12000.00", receivables: { control: "12000.00" } });
    await expectAppError(
      applyCredits(c.actor, { invoiceId: inv.documentId, date: "2026-07-16", credits: [{ documentId: cn.documentId, amount: "1" }] }),
      "VALIDATION",
      "has only 0.00 available",
    );
  });

  it("applying credit is limited by the invoice balance and the customer; applying twice adds up", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c, { lines: [{ itemId: c.widget, quantity: "4", unitPrice: "250" }] }));
    const cn = await createSalesDocument(c.actor, "CREDIT_NOTE", { customerId: c.karim, date: "2026-07-15", lines: [{ itemId: c.widget, quantity: "8", unitPrice: "250" }] });
    const rahimCn = await createSalesDocument(c.actor, "CREDIT_NOTE", { customerId: c.rahim, date: "2026-07-15", lines: [{ itemId: c.widget, quantity: "1", unitPrice: "250" }] });
    await expectAppError(applyCredits(c.actor, { invoiceId: inv.documentId, date: "2026-07-16", credits: [{ documentId: cn.documentId, amount: "1500" }] }), "VALIDATION", "has only 1000.00 open");
    await expectAppError(applyCredits(c.actor, { invoiceId: inv.documentId, date: "2026-07-16", credits: [{ documentId: rahimCn.documentId, amount: "10" }] }), "VALIDATION", "another customer");
    await applyCredits(c.actor, { invoiceId: inv.documentId, date: "2026-07-16", credits: [{ documentId: cn.documentId, amount: "300" }] });
    await applyCredits(c.actor, { invoiceId: inv.documentId, date: "2026-07-18", credits: [{ documentId: cn.documentId, amount: "200" }] });
    const apps = await ownerDb.application.findMany({ where: { targetDocumentId: inv.documentId } });
    expect(apps.map((a) => [a.amount.toFixed(2), a.appliedDate.toISOString().slice(0, 10)])).toEqual([["500.00", "2026-07-18"]]);
    expect(await balanceOf(cn.documentId)).toBe("1500.00");
    await expectBooksTie(c);
  });

  it("a credit note cannot be voided while part of it has been refunded", async () => {
    const c = await setup();
    const cn = await createSalesDocument(c.actor, "CREDIT_NOTE", { customerId: c.karim, date: "2026-07-15", lines: [{ itemId: c.widget, quantity: "2", unitPrice: "250" }] });
    const r = await createRefund(c.actor, { customerId: c.karim, date: "2026-07-20", depositAccountId: c.acc["1100"], credits: [{ documentId: cn.documentId, amount: "500" }] });
    await expectAppError(voidSalesDocument(c.actor, "CREDIT_NOTE", cn.documentId), "VALIDATION", "Void the refund first");
    await voidRefund(c.actor, r.documentId);
    await voidSalesDocument(c.actor, "CREDIT_NOTE", cn.documentId);
    await expectBooksTie(c);
  });
});

describe("refund", () => {
  it("refunding an unapplied payment posts Dr Accounts Receivable, Cr Bank and uses up the credit", async () => {
    const c = await setup();
    const p = await receivePayment(c.actor, { customerId: c.karim, date: "2026-07-01", amount: "3000", depositAccountId: c.acc["1100"] });
    const r = await createRefund(c.actor, { customerId: c.karim, date: "2026-07-10", depositAccountId: c.acc["1100"], paymentMethod: "Cheque", credits: [{ documentId: p.documentId, amount: "1200" }] });
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } });
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["1200", "1200.00", "0.00"], ["1100", "0.00", "1200.00"]]);
    expect(await balanceOf(p.documentId)).toBe("1800.00");
    expect(await balanceOf(r.documentId)).toBe("0.00");
    let check = await expectBooksTie(c);
    // Bank 1,800 Dr and AR 1,800 Cr (the customer's remaining credit): total assets nil.
    expect(check).toMatchObject({ assets: "0.00", receivables: { control: "-1800.00" } });

    await expectAppError(createRefund(c.actor, { customerId: c.karim, date: "2026-07-10", depositAccountId: c.acc["1100"], credits: [{ documentId: p.documentId, amount: "1800.01" }] }), "VALIDATION", "has only 1800.00 available");
    await expectAppError(createRefund(c.actor, { customerId: c.karim, date: "2026-07-10", depositAccountId: c.acc["1190"], credits: [{ documentId: p.documentId, amount: "1" }] }), "VALIDATION", "Choose a bank account");
    await expectAppError(voidPayment(c.actor, p.documentId), "VALIDATION", "Void the refund first");
    await expectAppError(updatePayment(c.actor, p.documentId, { customerId: c.karim, date: "2026-07-01", amount: "1000", depositAccountId: c.acc["1100"] }), "VALIDATION", "received only 1000.00");

    await voidRefund(c.actor, r.documentId);
    expect(await balanceOf(p.documentId)).toBe("3000.00");
    check = await expectBooksTie(c);
    expect(check.receivables.control).toBe("-3000.00");
  });
});

describe("estimate", () => {
  it("posts nothing; converting it creates an invoice and closes the estimate", async () => {
    const c = await setup();
    const est = await createSalesDocument(c.actor, "ESTIMATE", { customerId: c.karim, date: "2026-07-01", dueDate: "2026-07-31", lines: [{ itemId: c.consulting, quantity: "3", unitPrice: "4500" }] });
    expect(est.entryNo).toBeNull();
    expect(await ownerDb.journalEntry.count({ where: { companyId: c.companyId } })).toBe(0);
    const estDoc = await getSalesDocument(c.actor, est.documentId);
    expect(estDoc).toMatchObject({ status: "NON_POSTING", estimateStatus: "PENDING", total: "13500.00", balance: "0.00" });
    expect((await verifyAccountingEquation(c.companyId, "2026-12-31")).ok).toBe(true); // estimates are not "missing" entries

    await setEstimateStatus(c.actor, est.documentId, "REJECTED");
    await expectAppError(convertEstimateToInvoice(c.actor, est.documentId, { date: "2026-07-05" }), "VALIDATION", "rejected");
    await setEstimateStatus(c.actor, est.documentId, "ACCEPTED");
    const inv = await convertEstimateToInvoice(c.actor, est.documentId, { date: "2026-07-05" });
    const invDoc = await getSalesDocument(c.actor, inv.documentId);
    expect(invDoc).toMatchObject({ type: "INVOICE", total: "13500.00", customerId: c.karim, convertedFrom: { id: est.documentId } });
    expect(invDoc.lines).toEqual([expect.objectContaining({ itemName: "Consulting", quantity: "3", unitPrice: "4500" })]);
    expect((await getSalesDocument(c.actor, est.documentId)).estimateStatus).toBe("CLOSED");
    await expectAppError(convertEstimateToInvoice(c.actor, est.documentId, { date: "2026-07-05" }), "VALIDATION", "already been converted");
    await expectAppError(updateSalesDocument(c.actor, "ESTIMATE", est.documentId, { customerId: c.karim, date: "2026-07-01", lines: [{ itemId: c.widget, quantity: "1", unitPrice: "1" }] }), "VALIDATION", "converted");
    await expectBooksTie(c);
  });
});

describe("receivables reports", () => {
  it("AR ageing buckets by days past due and equals the AR control account", async () => {
    const c = await setup();
    const mk = (date: string, dueDate: string, customerId: string, qty: string) =>
      createSalesDocument(c.actor, "INVOICE", { customerId, date, dueDate, lines: [{ itemId: c.widget, quantity: qty, unitPrice: "100" }] });
    await mk("2026-09-01", "2026-10-05", c.karim, "1"); // not yet due at 30/09 → Current
    await mk("2026-08-01", "2026-09-15", c.karim, "2"); // 15 days → 1–30
    await mk("2026-07-01", "2026-07-31", c.karim, "3"); // 61 days → 61–90
    await mk("2026-05-01", "2026-05-31", c.rahim, "4"); // 122 days → 91+
    await receivePayment(c.actor, { customerId: c.rahim, date: "2026-09-10", amount: "50", depositAccountId: c.acc["1100"] }); // unapplied → credit
    const ageing = await getArAgeing(c.actor, "2026-09-30");
    expect(ageing.rows.map((r) => [r.customerName, ...r.buckets, r.total])).toEqual([
      ["Karim Stores", "100.00", "200.00", "0.00", "300.00", "0.00", "600.00"],
      ["Rahim Traders", "0.00", "-50.00", "0.00", "0.00", "400.00", "350.00"], // a credit is aged by its date (20 days)
    ]);
    expect(ageing.totals).toEqual(["100.00", "150.00", "0.00", "300.00", "400.00"]);
    expect(ageing.total).toBe("950.00");
    expect(ageing.controlBalance).toBe("950.00");
    const tb = await getTrialBalance(c.actor, "2026-09-30");
    expect(tb.rows.find((r) => r.code === "1200")?.debit).toBe("950.00");
  });

  it("customer statement: opening balance, movements with running balance, closing = customer balance", async () => {
    const c = await setup();
    const a = await createSalesDocument(c.actor, "INVOICE", invoice(c, { date: "2026-06-20", lines: [{ itemId: c.widget, quantity: "4", unitPrice: "250" }] }));
    const b = await createSalesDocument(c.actor, "INVOICE", invoice(c, { date: "2026-07-05", lines: [{ itemId: c.widget, quantity: "8", unitPrice: "250" }] }));
    await receivePayment(c.actor, { customerId: c.karim, date: "2026-07-10", amount: "1500", depositAccountId: c.acc["1100"], applications: [{ invoiceId: a.documentId, amount: "1000" }, { invoiceId: b.documentId, amount: "500" }] });
    await createSalesDocument(c.actor, "CREDIT_NOTE", { customerId: c.karim, date: "2026-07-12", lines: [{ itemId: c.widget, quantity: "1", unitPrice: "250" }] });
    const st = await getCustomerStatement(c.actor, c.karim, "2026-07-01", "2026-07-31");
    expect(st.opening).toBe("1000.00");
    expect(st.lines.map((l) => [l.date, l.type, l.charge, l.credit, l.balance])).toEqual([
      ["2026-07-05", "INVOICE", "2000.00", "", "3000.00"],
      ["2026-07-10", "PAYMENT", "", "1500.00", "1500.00"],
      ["2026-07-12", "CREDIT_NOTE", "", "250.00", "1250.00"],
    ]);
    expect(st.closing).toBe("1250.00");
    const balances = await getCustomerBalances(c.actor, "2026-07-31");
    expect(balances.rows).toEqual([{ customerId: c.karim, name: "Karim Stores", balance: "1250.00" }]);
  });
});

describe("integrity and database rules for settlement", () => {
  it("the database refuses applying a credit to another customer's invoice, or beyond the invoice total", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c, { lines: [{ itemId: c.widget, quantity: "4", unitPrice: "250" }] }));
    const rahimPay = await receivePayment(c.actor, { customerId: c.rahim, date: "2026-07-20", amount: "500", depositAccountId: c.acc["1100"] });
    const karimPay = await receivePayment(c.actor, { customerId: c.karim, date: "2026-07-20", amount: "5000", depositAccountId: c.acc["1100"] });
    const app = (source: string, amount: string) =>
      ownerDb.application.create({ data: { companyId: c.companyId, sourceDocumentId: source, targetDocumentId: inv.documentId, amount, appliedDate: new Date("2026-07-20T00:00:00Z"), createdBy: c.userId } });
    await expect(app(rahimPay.documentId, "10")).rejects.toThrow(/same customer/);
    await expect(app(karimPay.documentId, "1000.01")).rejects.toThrow(/exceed its total/);
    await expect(app(karimPay.documentId, "-1")).rejects.toThrow(/applications_amount_check/);
  });

  it("detects an AR sub-ledger that does not agree with the control account, and blocks reports", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    // Corrupt the sub-ledger: change the stored invoice total behind the app's back.
    await ownerDb.document.update({ where: { id: inv.documentId }, data: { total: "13000", balance: "13000" } });
    const check = await verifyAccountingEquation(c.companyId, "2026-12-31");
    expect(check.ok).toBe(false);
    expect(check.receivables).toMatchObject({ control: "12500.00", subledger: "13000.00", difference: "-500.00" });
    expect(check.receivables.mismatches).toEqual([{ customerId: c.karim, name: "Karim Stores", ledger: "12500.00", openItems: "13000.00" }]);
    await expectAppError(getArAgeing(c.actor, "2026-12-31"), "INTEGRITY");
    await expectAppError(getTrialBalance(c.actor, "2026-12-31"), "INTEGRITY");
  });

  it("detects a stored open balance that disagrees with the applications", async () => {
    const c = await setup();
    const inv = await createSalesDocument(c.actor, "INVOICE", invoice(c));
    await ownerDb.document.update({ where: { id: inv.documentId }, data: { balance: "0" } });
    const check = await verifyAccountingEquation(c.companyId, "2026-12-31");
    expect(check.receivables.balanceIssues).toEqual([{ documentId: inv.documentId, type: "INVOICE", docNo: inv.docNo, stored: "0.00", expected: "12500.00" }]);
    expect(check.ok).toBe(false);
  });

  it("customers, items and documents are isolated per company", async () => {
    const a = await setup();
    const b = await setup();
    await createSalesDocument(a.actor, "INVOICE", invoice(a));
    const seen = await withCompany(b.companyId, async (tx) => ({
      customers: await tx.customer.findMany({ where: { companyId: a.companyId } }),
      items: await tx.item.findMany({ where: { companyId: a.companyId } }),
      lines: await tx.documentLine.findMany(),
      apps: await tx.application.findMany(),
    }));
    expect(seen).toEqual({ customers: [], items: [], lines: [], apps: [] });
    await expectAppError(getSalesDocument(b.actor, (await ownerDb.document.findFirstOrThrow({ where: { companyId: a.companyId } })).id), "NOT_FOUND");
  });

  it("permissions: Standard users can enter sales; View-only users cannot", async () => {
    const c = await setup();
    const standard = await makeMember(c.actor, "STANDARD");
    const viewer = await makeMember(c.actor, "VIEW_ONLY");
    await createSalesDocument(standard, "INVOICE", invoice(c));
    await expectAppError(createSalesDocument(viewer, "INVOICE", invoice(c)), "FORBIDDEN");
    await expectAppError(receivePayment(viewer, { customerId: c.karim, date: "2026-07-20", amount: "5", depositAccountId: c.acc["1100"] }), "FORBIDDEN");
    await expectAppError(createCustomer(viewer, { name: "X" }), "FORBIDDEN");
  });
});
