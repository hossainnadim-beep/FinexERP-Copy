import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { setClosingDate } from "@/ledger/closing";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { createAccount } from "@/modules/accounts/service";
import {
  cancelReconciliation, finishReconciliation, getReconciliation, getReconciliationHome, setTicked, startReconciliation, tickMatched, undoReconciliation,
} from "@/modules/banking/reconciliation";
import { createTransfer } from "@/modules/banking/transfers";
import { commitImport } from "@/modules/banking/import/importer";
import { confirmMatch } from "@/modules/banking/transactions";
import { createPurchaseDocument, updatePurchaseDocument, voidPurchaseDocument } from "@/modules/purchases/documents";
import { createCustomer } from "@/modules/sales/customers";
import { createSalesDocument, voidSalesDocument } from "@/modules/sales/documents";
import { createItem } from "@/modules/sales/items";
import { createJournal } from "@/modules/journals/service";
import { getReconciliationReport } from "@/reports/reconciliation";
import { accountIds, expectAppError, makeCompany, makeMember, ownerDb } from "../../../../tests/helpers/fixtures";

interface Ctx { actor: Actor; companyId: string; acc: Record<string, string>; card: string; item: string; karim: string }

async function setup(): Promise<Ctx> {
  const c = await makeCompany();
  const acc = await accountIds(c.company.id);
  const card = (await createAccount(c.actor, { code: "2050", name: "Company Visa", detailTypeCode: "CREDIT_CARD" })).id;
  const karim = (await createCustomer(c.actor, { name: "Karim Stores" })).id;
  const item = (await createItem(c.actor, { type: "SERVICE", name: "Consulting", salesPrice: "1000", incomeAccountId: acc["4100"] })).id;
  return { actor: c.actor, companyId: c.company.id, acc, card, item, karim };
}
const receipt = (c: Ctx, date: string, amount: string) =>
  createSalesDocument(c.actor, "SALES_RECEIPT", { customerId: c.karim, date, depositAccountId: c.acc["1100"], lines: [{ itemId: c.item, quantity: "1", unitPrice: amount }] });
const expense = (c: Ctx, date: string, amount: string, account = c.acc["1100"]) =>
  createPurchaseDocument(c.actor, "EXPENSE", { date, paymentAccountId: account, lines: [{ accountId: c.acc["6900"], amount }] });
const ids = (ws: Awaited<ReturnType<typeof getReconciliation>>) => ws.items.map((i) => i.documentId);

describe("bank reconciliation", () => {
  let c: Ctx;
  let r1: string, d1: string, d2: string, d3: string, dLate: string;
  beforeAll(async () => {
    c = await setup();
    d1 = (await receipt(c, "2026-07-06", "1000")).documentId;
    d2 = (await expense(c, "2026-07-05", "500")).documentId;
    d3 = (await expense(c, "2026-07-20", "200")).documentId;
    dLate = (await receipt(c, "2026-08-02", "300")).documentId;
  });

  it("offers every item up to the statement date, in statement sign, and nothing later", async () => {
    r1 = (await startReconciliation(c.actor, { accountId: c.acc["1100"], statementDate: "2026-07-31", endingBalance: "300.00" })).id;
    const ws = await getReconciliation(c.actor, r1);
    expect(ws.beginningBalance).toBe("0.00");
    expect(ws.items.map((i) => [i.date, i.amount])).toEqual([["2026-07-05", "-500.00"], ["2026-07-06", "1000.00"], ["2026-07-20", "-200.00"]]);
    expect(ids(ws)).not.toContain(dLate);
    expect(ws.difference).toBe("300.00");
    await expectAppError(startReconciliation(c.actor, { accountId: c.acc["1100"], statementDate: "2026-08-31", endingBalance: "0" }), "CONFLICT", "already in progress");
  });

  it("will not finish with a difference, and never adjusts it", async () => {
    await setTicked(c.actor, r1, [d1, d2], true);
    const ws = await getReconciliation(c.actor, r1);
    expect(ws).toMatchObject({ cleared: "500.00", difference: "-200.00", positive: { count: 1, total: "1000.00" }, negative: { count: 1, total: "500.00" } });
    await expectAppError(finishReconciliation(c.actor, r1), "VALIDATION", "difference is -200.00");
    expect((await ownerDb.reconciliation.findUniqueOrThrow({ where: { id: r1 } })).status).toBe("IN_PROGRESS");
    expect(await ownerDb.journalEntry.count({ where: { companyId: c.companyId, memo: { contains: "iscrepan" } } })).toBe(0);
  });

  it("refuses items dated after the statement and items that are not on this account", async () => {
    await expectAppError(setTicked(c.actor, r1, [dLate], true), "VALIDATION", "after the statement date");
    await expectAppError(setTicked(c.actor, r1, ["00000000-0000-4000-8000-000000000000"], true), "VALIDATION");
  });

  it("finishes when the difference is exactly nil; ticked documents are locked against edit and void", async () => {
    await setTicked(c.actor, r1, [d3], true);
    expect((await getReconciliation(c.actor, r1)).difference).toBe("0.00");
    await expectAppError(updatePurchaseDocument(c.actor, "EXPENSE", d2, { date: "2026-07-05", paymentAccountId: c.acc["1100"], lines: [{ accountId: c.acc["6900"], amount: "501" }] }), "VALIDATION", "bank reconciliation");
    await finishReconciliation(c.actor, r1);
    await expectAppError(voidPurchaseDocument(c.actor, "EXPENSE", d3), "VALIDATION", "bank reconciliation");
    await expectAppError(voidSalesDocument(c.actor, "SALES_RECEIPT", d1), "VALIDATION", "bank reconciliation");
    await expectAppError(setTicked(c.actor, r1, [d1], false), "VALIDATION", "finished");
    const check = await verifyAccountingEquation(c.companyId, "2026-12-31");
    expect(check.ok).toBe(true);
    expect(check.bankReconciliations.issues).toEqual([]);
  });

  it("the database itself refuses to change a reconciled document or a finished reconciliation", async () => {
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: d2 } });
    await expect(ownerDb.journalEntry.create({
      data: { companyId: c.companyId, entryNo: 99999, entryDate: new Date("2026-07-05"), currency: "BDT", sourceType: "EXPENSE", sourceId: d2, sourceVersion: 9, postedBy: doc.createdBy },
    })).rejects.toThrow(/part of a reconciliation/);
    await expect(ownerDb.reconciliation.update({ where: { id: r1 }, data: { statementEndingBalance: 1 } })).rejects.toThrow(/cannot be changed/);
    await expect(ownerDb.reconciliationItem.deleteMany({ where: { reconciliationId: r1 } })).rejects.toThrow(/cannot be removed/);
    await expect(ownerDb.reconciliationItem.create({ data: { companyId: c.companyId, reconciliationId: r1, accountId: c.acc["1100"], documentId: dLate, amount: 300, itemDate: new Date("2026-07-01") } })).rejects.toThrow(/finished/);
  });

  it("a finished reconciliation that does not tie cannot be created at all (database check)", async () => {
    const user = (await ownerDb.membership.findFirstOrThrow({ where: { companyId: c.companyId } })).userId;
    await expect(ownerDb.reconciliation.create({
      data: { companyId: c.companyId, accountId: c.acc["1000"], statementDate: new Date("2026-07-31"), statementEndingBalance: 5, beginningBalance: 0, status: "FINISHED", startedBy: user },
    })).rejects.toThrow(/does not tie/);
  });

  it("the next reconciliation starts from the last statement balance and skips what is already reconciled", async () => {
    const r2 = (await startReconciliation(c.actor, { accountId: c.acc["1100"], statementDate: "2026-08-31", endingBalance: "600" })).id;
    const ws = await getReconciliation(c.actor, r2);
    expect(ws.beginningBalance).toBe("300.00");
    expect(ids(ws)).toEqual([dLate]);
    await expectAppError(startReconciliation(c.actor, { accountId: c.acc["1100"], statementDate: "2026-07-15", endingBalance: "0" }), "CONFLICT");
    await setTicked(c.actor, r2, [dLate], true);
    await finishReconciliation(c.actor, r2);
    const home = await getReconciliationHome(c.actor, c.acc["1100"]);
    expect(home.history.map((h) => [h.statementDate, h.status, h.items])).toEqual([["2026-08-31", "FINISHED", 1], ["2026-07-31", "FINISHED", 3]]);
    expect((await verifyAccountingEquation(c.companyId, "2026-12-31")).bankReconciliations.issues).toEqual([]);
  });

  it("undo works newest first, needs a reason, and releases the documents for editing", async () => {
    const home = await getReconciliationHome(c.actor, c.acc["1100"]);
    await expectAppError(undoReconciliation(c.actor, r1, { reason: "wrong" }), "VALIDATION", "newest first");
    await expectAppError(undoReconciliation(c.actor, home.latestFinishedId!, { reason: " " }), "VALIDATION", "reason");
    await undoReconciliation(c.actor, home.latestFinishedId!, { reason: "Statement was for another account" });
    await undoReconciliation(c.actor, r1, { reason: "Re-do July" });
    expect(await ownerDb.reconciliationItem.count({ where: { companyId: c.companyId } })).toBe(0);
    await updatePurchaseDocument(c.actor, "EXPENSE", d2, { date: "2026-07-05", paymentAccountId: c.acc["1100"], lines: [{ accountId: c.acc["6900"], amount: "501" }] });
    const audit = await ownerDb.auditLog.findMany({ where: { companyId: c.companyId, action: "reconciliation.undo" } });
    expect(audit.map((a) => a.summary).join()).toContain("Re-do July");
  });

  it("cancel drops a reconciliation in progress and frees its items", async () => {
    const r = (await startReconciliation(c.actor, { accountId: c.acc["1100"], statementDate: "2026-07-31", endingBalance: "0" })).id;
    await setTicked(c.actor, r, [d1], true);
    await cancelReconciliation(c.actor, r);
    expect(await ownerDb.reconciliationItem.count({ where: { companyId: c.companyId } })).toBe(0);
    await voidSalesDocument(c.actor, "SALES_RECEIPT", d1); // unlocked again
  });
});

describe("reconciliation: matched lines, credit cards, closed periods, roles, report", () => {
  let c: Ctx;
  beforeAll(async () => { c = await setup(); });

  it("tick matched ticks exactly the items matched to imported bank lines", async () => {
    const e1 = await expense(c, "2026-07-02", "40");
    await expense(c, "2026-07-03", "60");
    await commitImport(c.actor, { accountId: c.acc["1100"], fileName: "s.csv", bytes: new TextEncoder().encode("Date,Description,Amount\n02/07/2026,Fee,-40\n"),
      mapping: { hasHeader: true, skipRows: 0, dateCol: 0, dateFormat: "DD/MM/YYYY", descriptionCols: [1], referenceCol: null, amountMode: "SIGNED", amountCol: 2, moneyInCol: null, moneyOutCol: null, balanceCol: null, invertSign: false } });
    const line = await ownerDb.bankTransaction.findFirstOrThrow({ where: { companyId: c.companyId } });
    await confirmMatch(c.actor, { bankTransactionId: line.id, documentId: e1.documentId });
    const r = (await startReconciliation(c.actor, { accountId: c.acc["1100"], statementDate: "2026-07-31", endingBalance: "-40" })).id;
    expect(await tickMatched(c.actor, r)).toEqual({ ticked: 1 });
    const ws = await getReconciliation(c.actor, r);
    expect(ws.difference).toBe("0.00");
    expect(ws.items.filter((i) => i.ticked).map((i) => i.documentId)).toEqual([e1.documentId]);
    await finishReconciliation(c.actor, r);
  });

  it("a credit card is shown in statement sign: charges +, payments −", async () => {
    await expense(c, "2026-07-10", "1000", c.card);
    await createTransfer(c.actor, { fromAccountId: c.acc["1100"], toAccountId: c.card, date: "2026-07-15", amount: "400" });
    const r = (await startReconciliation(c.actor, { accountId: c.card, statementDate: "2026-07-31", endingBalance: "600" })).id;
    const ws = await getReconciliation(c.actor, r);
    expect(ws.items.map((i) => i.amount)).toEqual(["1000.00", "-400.00"]);
    await setTicked(c.actor, r, ids(ws), true);
    const after = await getReconciliation(c.actor, r);
    expect(after).toMatchObject({ cleared: "600.00", difference: "0.00", positive: { total: "1000.00" }, negative: { total: "400.00" } });
    await finishReconciliation(c.actor, r);
    expect((await verifyAccountingEquation(c.companyId, "2026-12-31")).bankReconciliations.issues).toEqual([]);
  });

  it("a manual journal line on the bank account is reconcilable as one net item", async () => {
    const j = await createJournal(c.actor, { date: "2026-07-25", lines: [{ accountId: c.acc["1100"], debit: "75" }, { accountId: c.acc["3000"], credit: "75" }] });
    const r = (await startReconciliation(c.actor, { accountId: c.acc["1100"], statementDate: "2026-08-31", endingBalance: "75" })).id;
    const ws = await getReconciliation(c.actor, r);
    expect(ids(ws)).toContain(j.documentId);
    await cancelReconciliation(c.actor, r);
  });

  it("closed periods need the Admin override to undo; roles are enforced; companies are isolated", async () => {
    const home = await getReconciliationHome(c.actor, c.card);
    await setClosingDate(c.actor, { closingDate: "2026-07-31", password: "closing-pass-123" });
    await expectAppError(undoReconciliation(c.actor, home.latestFinishedId!, { reason: "x" }), "CLOSED_PERIOD");
    const standard = await makeMember(c.actor, "STANDARD");
    await expectAppError(startReconciliation(standard, { accountId: c.card, statementDate: "2026-08-31", endingBalance: "0" }), "FORBIDDEN");
    await undoReconciliation(c.actor, home.latestFinishedId!, { reason: "fix", closingOverride: { password: "closing-pass-123", reason: "Auditor request" } });
    expect(await ownerDb.closingOverride.count({ where: { companyId: c.companyId } })).toBe(1);
    const other = await makeCompany();
    await expectAppError(getReconciliation(other.actor, home.inProgressId ?? "00000000-0000-4000-8000-000000000000"), "NOT_FOUND");
  });

  it("the reconciliation report shows cleared items, uncleared items as at the statement date and ties", async () => {
    const c2 = await setup();
    const a = await expense(c2, "2026-07-05", "500");
    await receipt(c2, "2026-07-06", "1000");
    await expense(c2, "2026-07-28", "200");
    const r = (await startReconciliation(c2.actor, { accountId: c2.acc["1100"], statementDate: "2026-07-27", endingBalance: "500" })).id;
    const ws = await getReconciliation(c2.actor, r);
    expect(ws.items).toHaveLength(2);
    await setTicked(c2.actor, r, ids(ws), true);
    await finishReconciliation(c2.actor, r);
    await expense(c2, "2026-07-20", "50");
    const rep = await getReconciliationReport(c2.actor, r);
    expect(rep).toMatchObject({
      beginningBalance: "0.00", clearedPositive: { count: 1, total: "1000.00" }, clearedNegative: { count: 1, total: "500.00" },
      clearedBalance: "500.00", statementEndingBalance: "500.00", difference: "0.00",
    });
    // as at 27 Jul: the 20 Jul expense is uncleared; the 28 Jul one is after the statement date
    expect(rep.uncleared.map((u) => u.amount)).toEqual(["-50.00"]);
    expect(rep.registerBalance).toBe("450.00");
    expect(rep.cleared.map((x) => x.amount)).toEqual(["-500.00", "1000.00"]);
    expect(a.documentId).toBeTruthy();
  });
});
