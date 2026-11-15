import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { setClosingDate } from "@/ledger/closing";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { createAccount } from "@/modules/accounts/service";
import { listAuditLog } from "@/modules/audit/service";
import { createDeposit, getDeposit, listUndepositedFunds, updateDeposit, voidDeposit } from "@/modules/banking/deposits";
import { createTransfer, updateTransfer, voidTransfer } from "@/modules/banking/transfers";
import { createCustomer } from "@/modules/sales/customers";
import { createSalesDocument } from "@/modules/sales/documents";
import { createItem } from "@/modules/sales/items";
import { receivePayment, updatePayment, voidPayment } from "@/modules/sales/payments";
import { voidSalesDocument } from "@/modules/sales/documents";
import { getTrialBalance } from "@/reports/trial-balance";
import { accountIds, entryLines, expectAppError, makeCompany, makeMember, ownerDb } from "../../../../tests/helpers/fixtures";

/**
 * Bank Deposit and Transfer posting tests (CLAUDE.md section K), tax OFF.
 * Accounts: 1000 Cash on Hand, 1100 Bank, 1190 Undeposited Funds, 7000 Interest Income,
 *           1101 second bank (created), 2050 credit card (created).
 * Deposits and transfers carry no tax lines, so there is no tax-ON variant; they look the same on
 * cash and accrual (checked with the Phase 7 reports). Multi-currency arrives in Phase 8.
 */

interface Ctx {
  actor: Actor;
  companyId: string;
  acc: Record<string, string>;
  bank2: string;
  card: string;
  karim: string;
  receipt: string; // sales receipt 1000 → Undeposited Funds
  payment: string; // payment 2000 → Undeposited Funds
}

async function setup(): Promise<Ctx> {
  const c = await makeCompany();
  const acc = await accountIds(c.company.id);
  const bank2 = (await createAccount(c.actor, { code: "1101", name: "Savings Bank", detailTypeCode: "SAVINGS_ACCOUNT" })).id;
  const card = (await createAccount(c.actor, { code: "2050", name: "Company Visa", detailTypeCode: "CREDIT_CARD" })).id;
  const karim = (await createCustomer(c.actor, { name: "Karim Stores" })).id;
  const item = (await createItem(c.actor, { type: "SERVICE", name: "Consulting", salesPrice: "1000", incomeAccountId: acc["4100"] })).id;
  const rec = await createSalesDocument(c.actor, "SALES_RECEIPT", {
    customerId: karim, date: "2026-07-10", depositAccountId: acc["1190"], lines: [{ itemId: item, quantity: "1", unitPrice: "1000" }],
  });
  const inv = await createSalesDocument(c.actor, "INVOICE", { customerId: karim, date: "2026-07-10", lines: [{ itemId: item, quantity: "2", unitPrice: "1000" }] });
  const pay = await receivePayment(c.actor, {
    customerId: karim, date: "2026-07-12", amount: "2000", depositAccountId: acc["1190"], applications: [{ invoiceId: inv.documentId, amount: "2000" }],
  });
  return { actor: c.actor, companyId: c.company.id, acc, bank2, card, karim, receipt: rec.documentId, payment: pay.documentId };
}

async function expectBooksTie(c: Ctx, asOf = "2026-12-31") {
  const check = await verifyAccountingEquation(c.companyId, asOf);
  expect(check.ok, JSON.stringify(check, null, 1)).toBe(true);
  expect(check.undepositedFunds.difference).toBe("0.00");
  const tb = await getTrialBalance(c.actor, asOf);
  expect(tb.totalDebit).toBe(tb.totalCredit);
  return check;
}

describe("bank deposit", () => {
  let c: Ctx;
  let depositId: string;
  beforeAll(async () => {
    c = await setup();
  });

  it("lists the payments waiting in Undeposited Funds", async () => {
    const list = await listUndepositedFunds(c.actor);
    expect(list.map((l) => l.amount).sort()).toEqual(["1000.00", "2000.00"]);
    const check = await expectBooksTie(c);
    expect(check.undepositedFunds.control).toBe("3000.00");
    expect(check.undepositedFunds.subledger).toBe("3000.00");
  });

  it("posts Dr Bank, Cr Undeposited Funds per payment, Cr other funds — and nothing else", async () => {
    const dep = await createDeposit(c.actor, {
      accountId: c.acc["1100"], date: "2026-07-15", referenceNo: "SLIP-1",
      documentIds: [c.receipt, c.payment],
      otherLines: [{ accountId: c.acc["7000"], description: "Interest", amount: "50.50" }],
    });
    depositId = dep.documentId;
    expect(dep.total).toBe("3050.50");
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: depositId } });
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([
      ["1100", "3050.50", "0.00"],
      ["1190", "0.00", "1000.00"],
      ["1190", "0.00", "2000.00"],
      ["7000", "0.00", "50.50"],
    ]);
    expect((await listUndepositedFunds(c.actor)).length).toBe(0);
    const check = await expectBooksTie(c);
    expect(check.undepositedFunds.control).toBe("0.00");
    expect((await ownerDb.depositItem.count({ where: { depositId } }))).toBe(2);
    const audit = await listAuditLog(c.actor, {});
    expect(JSON.stringify(audit)).toContain("deposit.create");
  });

  it("a deposited payment cannot be edited or voided until the deposit is voided", async () => {
    await expectAppError(voidPayment(c.actor, c.payment), "VALIDATION", "deposited in bank deposit");
    await expectAppError(
      updatePayment(c.actor, c.payment, { customerId: c.karim, date: "2026-07-12", amount: "2000", depositAccountId: c.acc["1100"], applications: [] }),
      "VALIDATION", "deposited in bank deposit",
    );
    await expectAppError(voidSalesDocument(c.actor, "SALES_RECEIPT", c.receipt), "VALIDATION", "deposited in bank deposit");
  });

  it("the same payment cannot be deposited twice", async () => {
    await expectAppError(
      createDeposit(c.actor, { accountId: c.acc["1100"], date: "2026-07-16", documentIds: [c.payment] }),
      "VALIDATION", "not in Undeposited Funds",
    );
  });

  it("edit reverses and reposts; dropping a payment puts it back in Undeposited Funds", async () => {
    const r = await updateDeposit(c.actor, depositId, {
      accountId: c.acc["1100"], date: "2026-07-15", documentIds: [c.payment],
      otherLines: [{ accountId: c.acc["7000"], amount: "50.50" }],
    });
    expect(r.version).toBe(2);
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: depositId } });
    expect(doc.total.toFixed(2)).toBe("2050.50");
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["1100", "2050.50", "0.00"], ["1190", "0.00", "2000.00"], ["7000", "0.00", "50.50"]]);
    expect((await listUndepositedFunds(c.actor)).map((l) => l.amount)).toEqual(["1000.00"]);
    await expectBooksTie(c);
  });

  it("void posts a reversal and releases the payments", async () => {
    await voidDeposit(c.actor, depositId);
    const d = await getDeposit(c.actor, depositId);
    expect(d.status).toBe("VOID");
    expect((await listUndepositedFunds(c.actor)).length).toBe(2);
    await expectAppError(voidDeposit(c.actor, depositId), "VALIDATION", "already been voided");
    const check = await expectBooksTie(c);
    expect(check.undepositedFunds.control).toBe("3000.00");
    // and the payment can be voided now
    await voidPayment(c.actor, c.payment);
    await expectBooksTie(c);
  });
});

describe("bank deposit validation", () => {
  let c: Ctx;
  beforeAll(async () => {
    c = await setup();
  });

  it("rejects an empty deposit, a deposit dated before the payment, and AR / Undeposited Funds / own-account lines", async () => {
    await expectAppError(createDeposit(c.actor, { accountId: c.acc["1100"], date: "2026-07-15" }), "VALIDATION", "Choose payments");
    await expectAppError(createDeposit(c.actor, { accountId: c.acc["1100"], date: "2026-07-11", documentIds: [c.payment] }), "VALIDATION", "dated after the deposit date");
    await expectAppError(createDeposit(c.actor, { accountId: c.acc["1100"], date: "2026-07-15", otherLines: [{ accountId: c.acc["1200"], amount: "10" }] }), "VALIDATION", "Receive payment");
    await expectAppError(createDeposit(c.actor, { accountId: c.acc["1100"], date: "2026-07-15", otherLines: [{ accountId: c.acc["1190"], amount: "10" }] }), "VALIDATION", "Undeposited Funds");
    await expectAppError(createDeposit(c.actor, { accountId: c.acc["1100"], date: "2026-07-15", otherLines: [{ accountId: c.acc["1100"], amount: "10" }] }), "VALIDATION", "account being deposited to");
    await expectAppError(createDeposit(c.actor, { accountId: c.acc["4000"], date: "2026-07-15", documentIds: [c.payment] }), "VALIDATION", "not a bank or credit card");
    await expectAppError(createDeposit(c.actor, { accountId: c.card, date: "2026-07-15", documentIds: [c.payment] }), "VALIDATION", "bank account");
  });

  it("respects roles and the closing date", async () => {
    const viewer = await makeMember(c.actor, "VIEW_ONLY");
    await expectAppError(createDeposit(viewer, { accountId: c.acc["1100"], date: "2026-07-15", documentIds: [c.payment] }), "FORBIDDEN");
    const standard = await makeMember(c.actor, "STANDARD");
    const ok = await createDeposit(standard, { accountId: c.acc["1100"], date: "2026-07-15", documentIds: [c.payment] });
    expect(ok.total).toBe("2000.00");
    await setClosingDate(c.actor, { closingDate: "2026-07-31", password: "closing-pass-123" });
    await expectAppError(createDeposit(c.actor, { accountId: c.acc["1100"], date: "2026-07-20", documentIds: [c.receipt] }), "CLOSED_PERIOD");
    await expectAppError(voidDeposit(c.actor, ok.documentId), "CLOSED_PERIOD");
  });
});

describe("transfer", () => {
  let c: Ctx;
  let id: string;
  beforeAll(async () => {
    c = await setup();
  });

  it("posts Dr to-account, Cr from-account — bank to bank", async () => {
    const t = await createTransfer(c.actor, { fromAccountId: c.acc["1100"], toAccountId: c.bank2, date: "2026-08-01", amount: "500" });
    id = t.documentId;
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id } });
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["1101", "500.00", "0.00"], ["1100", "0.00", "500.00"]]);
    expect(doc.fromAccountId).toBe(c.acc["1100"]);
    expect(doc.depositAccountId).toBe(c.bank2);
    await expectBooksTie(c);
  });

  it("paying a credit card posts Dr Credit Card (liability falls), Cr Bank", async () => {
    const t = await createTransfer(c.actor, { fromAccountId: c.acc["1100"], toAccountId: c.card, date: "2026-08-02", amount: "120.25" });
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: t.documentId } });
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["2050", "120.25", "0.00"], ["1100", "0.00", "120.25"]]);
    await expectBooksTie(c);
  });

  it("edit reverses and reposts; void reverses", async () => {
    const r = await updateTransfer(c.actor, id, { fromAccountId: c.acc["1100"], toAccountId: c.bank2, date: "2026-08-01", amount: "750" });
    expect(r.version).toBe(2);
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id } });
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["1101", "750.00", "0.00"], ["1100", "0.00", "750.00"]]);
    await voidTransfer(c.actor, id);
    expect((await ownerDb.document.findUniqueOrThrow({ where: { id } })).status).toBe("VOID");
    await expectBooksTie(c);
  });

  it("rejects the same account twice, non-bank accounts, zero amounts and viewers", async () => {
    await expectAppError(createTransfer(c.actor, { fromAccountId: c.bank2, toAccountId: c.bank2, date: "2026-08-01", amount: "5" }), "VALIDATION", "two different");
    await expectAppError(createTransfer(c.actor, { fromAccountId: c.acc["1100"], toAccountId: c.acc["4000"], date: "2026-08-01", amount: "5" }), "VALIDATION", "not a bank or credit card");
    await expectAppError(createTransfer(c.actor, { fromAccountId: c.acc["1100"], toAccountId: c.bank2, date: "2026-08-01", amount: "0" }), "VALIDATION", "Enter the amount");
    const viewer = await makeMember(c.actor, "VIEW_ONLY");
    await expectAppError(createTransfer(viewer, { fromAccountId: c.acc["1100"], toAccountId: c.bank2, date: "2026-08-01", amount: "5" }), "FORBIDDEN");
  });
});
