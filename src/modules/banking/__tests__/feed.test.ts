import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { createAccount } from "@/modules/accounts/service";
import { createDeposit } from "@/modules/banking/deposits";
import { commitImport } from "@/modules/banking/import/importer";
import type { CsvMapping } from "@/modules/banking/import/types";
import { scoreCandidate, suggestForLines } from "@/modules/banking/matching";
import {
  addDepositFromTxn, addExpenseFromTxn, addTransferFromTxn, confirmMatch, excludeTransaction, listBankTransactions,
  restoreExcluded, undoAdded, unmatch,
} from "@/modules/banking/transactions";
import { createPurchaseDocument, updatePurchaseDocument, voidPurchaseDocument } from "@/modules/purchases/documents";
import { createVendor } from "@/modules/purchases/vendors";
import { createCustomer } from "@/modules/sales/customers";
import { createSalesDocument } from "@/modules/sales/documents";
import { createItem } from "@/modules/sales/items";
import { receivePayment } from "@/modules/sales/payments";
import { Decimal } from "@/ledger/money";
import { withCompany } from "@/lib/db";
import { accountIds, entryLines, expectAppError, makeCompany, makeMember, ownerDb } from "../../../../tests/helpers/fixtures";

const enc = (s: string) => new TextEncoder().encode(s);
const MAPPING: CsvMapping = {
  hasHeader: true, skipRows: 0, dateCol: 0, dateFormat: "DD/MM/YYYY", descriptionCols: [1], referenceCol: 2,
  amountMode: "SIGNED", amountCol: 3, moneyInCol: null, moneyOutCol: null, balanceCol: null, invertSign: false,
};

interface Ctx { actor: Actor; companyId: string; acc: Record<string, string>; card: string; vendor: string; karim: string; item: string }

async function setup(): Promise<Ctx> {
  const c = await makeCompany();
  const acc = await accountIds(c.company.id);
  const card = (await createAccount(c.actor, { code: "2050", name: "Company Visa", detailTypeCode: "CREDIT_CARD" })).id;
  const vendor = (await createVendor(c.actor, { name: "Landlord Ltd" })).id;
  const karim = (await createCustomer(c.actor, { name: "Karim Stores" })).id;
  const item = (await createItem(c.actor, { type: "SERVICE", name: "Consulting", salesPrice: "1000", incomeAccountId: acc["4100"] })).id;
  return { actor: c.actor, companyId: c.company.id, acc, card, vendor, karim, item };
}

async function importCsv(c: Ctx, accountId: string, body: string) {
  await commitImport(c.actor, { accountId, fileName: "s.csv", bytes: enc(`Date,Description,Ref,Amount\n${body}`), mapping: MAPPING });
  const feed = await listBankTransactions(c.actor, accountId, "review");
  return feed.rows;
}
const byDesc = (rows: { id: string; description: string }[], d: string) => rows.find((r) => r.description === d)!.id;

describe("scoreCandidate", () => {
  const item = (over: Partial<Parameters<typeof scoreCandidate>[1]> = {}) => ({
    documentId: "d1", docNo: "1001", type: "EXPENSE", date: "2026-07-10" as const, amount: new Decimal("-500"), party: "Landlord Ltd", memo: null, referenceNo: "CHQ 0042", ...over,
  });
  const line = { id: "b1", date: "2026-07-12" as const, description: "CHQ 0042 PAID", reference: null, amount: new Decimal("-500") };
  it("needs the exact amount and sign, within the window", () => {
    expect(scoreCandidate(line, item())).not.toBeNull();
    expect(scoreCandidate(line, item({ amount: new Decimal("500") }))).toBeNull();
    expect(scoreCandidate(line, item({ amount: new Decimal("-500.01") }))).toBeNull();
    expect(scoreCandidate(line, item({ date: "2026-06-01" }))).toBeNull();
  });
  it("ranks a nearer date and a reference / name hit higher", () => {
    const near = scoreCandidate(line, item({ referenceNo: null, party: null, date: "2026-07-12" }))!;
    const far = scoreCandidate(line, item({ referenceNo: null, party: null, date: "2026-07-01" }))!;
    const ref = scoreCandidate(line, item({ date: "2026-07-01" }))!;
    expect(near.score).toBeGreaterThan(far.score);
    expect(ref.score).toBeGreaterThan(far.score);
    expect(ref.reasons.join()).toContain("reference found");
  });
});

describe("matching a bank line to an existing transaction", () => {
  let c: Ctx;
  beforeAll(async () => { c = await setup(); });

  it("suggests the same-amount expense and confirms the match without posting anything", async () => {
    const exp = await createPurchaseDocument(c.actor, "EXPENSE", {
      vendorId: c.vendor, date: "2026-07-10", paymentAccountId: c.acc["1100"], referenceNo: "CHQ 0042",
      lines: [{ accountId: c.acc["6100"], amount: "30000" }],
    });
    const entries = await ownerDb.journalEntry.count({ where: { companyId: c.companyId } });
    const rows = await importCsv(c, c.acc["1100"], "12/07/2026,CHEQUE 0042 LANDLORD,0042,-30000\n13/07/2026,Unknown credit,,777");
    const row = rows.find((r) => r.description.startsWith("CHEQUE"))!;
    expect(row.suggestions.map((s) => s.documentId)).toEqual([exp.documentId]);
    expect(rows.find((r) => r.description === "Unknown credit")!.suggestions).toEqual([]);

    await confirmMatch(c.actor, { bankTransactionId: row.id, documentId: exp.documentId });
    const done = await listBankTransactions(c.actor, c.acc["1100"], "done");
    expect(done.rows[0]).toMatchObject({ status: "MATCHED", document: { label: `Expense ${exp.docNo}`, differs: false } });
    expect(await ownerDb.journalEntry.count({ where: { companyId: c.companyId } })).toBe(entries);

    // a matched transaction is no longer offered to other lines
    const more = await importCsv(c, c.acc["1100"], "14/07/2026,Second cheque,,-30000");
    expect(more.find((r) => r.description === "Second cheque")!.suggestions).toEqual([]);
    await expectAppError(confirmMatch(c.actor, { bankTransactionId: more[0].id, documentId: exp.documentId }), "VALIDATION", "already matched");
  });

  it("refuses a match whose amount differs, and shows a mismatch after the document is edited", async () => {
    const exp = await createPurchaseDocument(c.actor, "EXPENSE", {
      vendorId: c.vendor, date: "2026-08-01", paymentAccountId: c.acc["1100"], lines: [{ accountId: c.acc["6120"], amount: "400" }],
    });
    const rows = await importCsv(c, c.acc["1100"], "02/08/2026,Stationery,,-450\n02/08/2026,Stationery 2,,-400");
    await expectAppError(confirmMatch(c.actor, { bankTransactionId: byDesc(rows, "Stationery"), documentId: exp.documentId }), "VALIDATION", "amounts differ");
    await confirmMatch(c.actor, { bankTransactionId: byDesc(rows, "Stationery 2"), documentId: exp.documentId });
    await updatePurchaseDocument(c.actor, "EXPENSE", exp.documentId, {
      vendorId: c.vendor, date: "2026-08-01", paymentAccountId: c.acc["1100"], lines: [{ accountId: c.acc["6120"], amount: "410" }],
    });
    const done = await listBankTransactions(c.actor, c.acc["1100"], "done");
    expect(done.rows.find((r) => r.description === "Stationery 2")!.document).toMatchObject({ differs: true, amount: "-410.00" });
  });

  it("unmatch returns the line to review; voiding a matched document releases its line", async () => {
    const exp = await createPurchaseDocument(c.actor, "EXPENSE", { vendorId: c.vendor, date: "2026-09-01", paymentAccountId: c.acc["1100"], lines: [{ accountId: c.acc["6140"], amount: "90" }] });
    const rows = await importCsv(c, c.acc["1100"], "01/09/2026,Internet bill,,-90");
    const id = byDesc(rows, "Internet bill");
    await confirmMatch(c.actor, { bankTransactionId: id, documentId: exp.documentId });
    await unmatch(c.actor, id);
    expect((await ownerDb.bankTransaction.findUniqueOrThrow({ where: { id } })).status).toBe("PENDING");
    await confirmMatch(c.actor, { bankTransactionId: id, documentId: exp.documentId });
    await voidPurchaseDocument(c.actor, "EXPENSE", exp.documentId);
    const t = await ownerDb.bankTransaction.findUniqueOrThrow({ where: { id } });
    expect(t).toMatchObject({ status: "PENDING", matchedDocumentId: null });
  });

  it("two people cannot resolve the same line", async () => {
    const rows = await importCsv(c, c.acc["1100"], "05/09/2026,Race,,-10");
    const id = byDesc(rows, "Race");
    await excludeTransaction(c.actor, id, "personal");
    await expectAppError(excludeTransaction(c.actor, id), "CONFLICT");
    await restoreExcluded(c.actor, id);
    expect((await ownerDb.bankTransaction.findUniqueOrThrow({ where: { id } })).excludedReason).toBeNull();
    await expectAppError(restoreExcluded(c.actor, id), "VALIDATION", "not excluded");
  });
});

describe("adding a bank line as a new transaction", () => {
  let c: Ctx;
  beforeAll(async () => { c = await setup(); });
  const equationHolds = async () => {
    const r = await verifyAccountingEquation(c.companyId, "2026-12-31");
    expect(r.ok, JSON.stringify(r, null, 1)).toBe(true);
  };

  it("money out becomes an Expense: Dr category, Cr Bank — dated on the bank line", async () => {
    const rows = await importCsv(c, c.acc["1100"], "03/07/2026,Bank charges July,,-25.50");
    const r = await addExpenseFromTxn(c.actor, { bankTransactionId: rows[0].id, lines: [{ accountId: c.acc["6240"], amount: "25.50" }] });
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } });
    expect(doc.type).toBe("EXPENSE");
    expect(doc.docDate.toISOString().slice(0, 10)).toBe("2026-07-03");
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["6240", "25.50", "0.00"], ["1100", "0.00", "25.50"]]);
    expect(await ownerDb.bankTransaction.findUniqueOrThrow({ where: { id: rows[0].id } })).toMatchObject({ status: "ADDED", matchedDocumentId: r.documentId });
    await equationHolds();
  });

  it("supports a split, requires the lines to equal the bank amount, and a card charge posts Cr Credit Card", async () => {
    const rows = await importCsv(c, c.card, "04/07/2026,Daraz order,,-1000");
    const id = rows[0].id;
    await expectAppError(addExpenseFromTxn(c.actor, { bankTransactionId: id, lines: [{ accountId: c.acc["6120"], amount: "900" }] }), "VALIDATION", "add up to 900.00 but the bank line is 1000.00");
    expect((await ownerDb.bankTransaction.findUniqueOrThrow({ where: { id } })).status).toBe("PENDING"); // rolled back
    const r = await addExpenseFromTxn(c.actor, { bankTransactionId: id, vendorId: c.vendor, lines: [{ accountId: c.acc["6120"], amount: "700" }, { accountId: c.acc["6900"], description: "misc", amount: "300" }] });
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } });
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["6120", "700.00", "0.00"], ["6900", "300.00", "0.00"], ["2050", "0.00", "1000.00"]]);
    await equationHolds();
  });

  it("money in becomes a Bank Deposit of other funds; money in to the wrong kind of line is refused", async () => {
    const rows = await importCsv(c, c.acc["1100"], "05/07/2026,Interest credit,,120\n06/07/2026,Fee refund,,15");
    await expectAppError(addExpenseFromTxn(c.actor, { bankTransactionId: byDesc(rows, "Interest credit"), lines: [{ accountId: c.acc["7000"], amount: "120" }] }), "VALIDATION", "money going out");
    const r = await addDepositFromTxn(c.actor, { bankTransactionId: byDesc(rows, "Interest credit"), otherLines: [{ accountId: c.acc["7000"], amount: "120" }] });
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } });
    expect(doc.type).toBe("BANK_DEPOSIT");
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["1100", "120.00", "0.00"], ["7000", "0.00", "120.00"]]);
    const cardIn = await importCsv(c, c.card, "07/07/2026,Card payment,,500");
    await expectAppError(addDepositFromTxn(c.actor, { bankTransactionId: cardIn[0].id, otherLines: [{ accountId: c.acc["7000"], amount: "500" }] }), "VALIDATION", "bank account");
    await equationHolds();
  });

  it("builds a deposit from undeposited payments that add up to the bank line", async () => {
    const inv = await createSalesDocument(c.actor, "INVOICE", { customerId: c.karim, date: "2026-07-01", lines: [{ itemId: c.item, quantity: "3", unitPrice: "1000" }] });
    const p1 = await receivePayment(c.actor, { customerId: c.karim, date: "2026-07-08", amount: "1000", depositAccountId: c.acc["1190"], applications: [{ invoiceId: inv.documentId, amount: "1000" }] });
    const p2 = await receivePayment(c.actor, { customerId: c.karim, date: "2026-07-09", amount: "2000", depositAccountId: c.acc["1190"], applications: [{ invoiceId: inv.documentId, amount: "2000" }] });
    const rows = await importCsv(c, c.acc["1100"], "10/07/2026,Cash deposit slip 55,,3000");
    await expectAppError(addDepositFromTxn(c.actor, { bankTransactionId: rows[0].id, documentIds: [p1.documentId] }), "VALIDATION", "adds up to 1000.00");
    const r = await addDepositFromTxn(c.actor, { bankTransactionId: rows[0].id, documentIds: [p1.documentId, p2.documentId] });
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } });
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["1100", "3000.00", "0.00"], ["1190", "0.00", "1000.00"], ["1190", "0.00", "2000.00"]]);
    expect((await verifyAccountingEquation(c.companyId, "2026-12-31")).undepositedFunds.difference).toBe("0.00");
  });

  it("a transfer line goes the right way for money in and out", async () => {
    const out = await importCsv(c, c.acc["1100"], "11/07/2026,Pay Visa,,-800");
    const t1 = await addTransferFromTxn(c.actor, { bankTransactionId: out[0].id, otherAccountId: c.card });
    const d1 = await ownerDb.document.findUniqueOrThrow({ where: { id: t1.documentId } });
    expect(await entryLines(d1.currentJournalEntryId!)).toEqual([["2050", "800.00", "0.00"], ["1100", "0.00", "800.00"]]);
    // the card's own feed shows the same transfer as money in — it matches the transfer, creating nothing new
    const cardRows = await importCsv(c, c.card, "11/07/2026,Payment received,,800");
    expect(cardRows[0].suggestions.map((s) => s.documentId)).toEqual([t1.documentId]);
    await confirmMatch(c.actor, { bankTransactionId: cardRows[0].id, documentId: t1.documentId });
    await equationHolds();
  });

  it("undo voids the created document and returns the line to review", async () => {
    const rows = await importCsv(c, c.acc["1100"], "12/07/2026,Oops,,-77");
    const r = await addExpenseFromTxn(c.actor, { bankTransactionId: rows[0].id, lines: [{ accountId: c.acc["6900"], amount: "77" }] });
    await expectAppError(unmatch(c.actor, rows[0].id), "VALIDATION", "Use Undo");
    await undoAdded(c.actor, rows[0].id);
    expect((await ownerDb.document.findUniqueOrThrow({ where: { id: r.documentId } })).status).toBe("VOID");
    expect(await ownerDb.bankTransaction.findUniqueOrThrow({ where: { id: rows[0].id } })).toMatchObject({ status: "PENDING", matchedDocumentId: null });
    await equationHolds();
  });

  it("needs the right roles", async () => {
    const viewer = await makeMember(c.actor, "VIEW_ONLY");
    const rows = await importCsv(c, c.acc["1100"], "13/07/2026,Viewer test,,-1");
    await expectAppError(addExpenseFromTxn(viewer, { bankTransactionId: rows[0].id, lines: [{ accountId: c.acc["6900"], amount: "1" }] }), "FORBIDDEN");
    await expectAppError(excludeTransaction(viewer, rows[0].id), "FORBIDDEN");
    const other = await makeCompany();
    await expectAppError(excludeTransaction(other.actor, rows[0].id), "NOT_FOUND");
  });
});
