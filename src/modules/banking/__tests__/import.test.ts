import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { createAccount } from "@/modules/accounts/service";
import { listAuditLog } from "@/modules/audit/service";
import { commitImport, listImportBatches, previewImport } from "@/modules/banking/import/importer";
import type { CsvMapping } from "@/modules/banking/import/types";
import { listBankTransactions } from "@/modules/banking/transactions";
import { accountIds, expectAppError, makeCompany, makeMember, ownerDb } from "../../../../tests/helpers/fixtures";

const enc = (s: string) => new TextEncoder().encode(s);
const MAPPING: CsvMapping = {
  hasHeader: true, skipRows: 0, dateCol: 0, dateFormat: "DD/MM/YYYY", descriptionCols: [1], referenceCol: null,
  amountMode: "SIGNED", amountCol: 2, moneyInCol: null, moneyOutCol: null, balanceCol: null, invertSign: false,
};
const CSV = "Date,Description,Amount\n01/07/2026,Customer deposit,5000\n02/07/2026,Office rent,-3000\n03/07/2026,Bank fee,-25.50\n";

describe("bank statement import", () => {
  let actor: Actor;
  let companyId: string;
  let bank: string;
  let card: string;
  beforeAll(async () => {
    const c = await makeCompany();
    actor = c.actor;
    companyId = c.company.id;
    bank = (await accountIds(companyId))["1100"];
    card = (await createAccount(actor, { code: "2050", name: "Company Visa", detailTypeCode: "CREDIT_CARD" })).id;
  });

  it("previews without saving anything, then imports a CSV into the feed as PENDING", async () => {
    const p = await previewImport(actor, { accountId: bank, bytes: enc(CSV), mapping: MAPPING });
    expect(p.totalRows).toBe(3);
    expect(p.newRows).toBe(3);
    expect(await ownerDb.bankTransaction.count({ where: { companyId } })).toBe(0);

    const r = await commitImport(actor, { accountId: bank, fileName: "july.csv", bytes: enc(CSV), mapping: MAPPING });
    expect(r).toMatchObject({ imported: 3, duplicates: 0 });
    const feed = await listBankTransactions(actor, bank, "review");
    expect(feed.counts).toEqual({ review: 3, done: 0, excluded: 0 });
    expect(feed.rows.map((x) => [x.date, x.description, x.amount])).toEqual([
      ["2026-07-03", "Bank fee", "-25.50"], ["2026-07-02", "Office rent", "-3000.00"], ["2026-07-01", "Customer deposit", "5000.00"],
    ]);
    // Importing never touches the ledger.
    expect(await ownerDb.journalEntry.count({ where: { companyId } })).toBe(0);
    expect(JSON.stringify(await listAuditLog(actor, {}))).toContain("bank.import");
    expect((await listImportBatches(actor, bank))[0]).toMatchObject({ fileName: "july.csv", source: "CSV", imported: 3 });
  });

  it("re-importing the same file, or an overlapping one, skips what is already there", async () => {
    const again = await commitImport(actor, { accountId: bank, fileName: "july.csv", bytes: enc(CSV), mapping: MAPPING });
    expect(again).toMatchObject({ imported: 0, duplicates: 3 });
    const overlap = "Date,Description,Amount\n03/07/2026,Bank fee,-25.50\n04/07/2026,Interest,10\n";
    const r = await commitImport(actor, { accountId: bank, fileName: "overlap.csv", bytes: enc(overlap), mapping: MAPPING });
    expect(r).toMatchObject({ imported: 1, duplicates: 1 });
    expect(await ownerDb.bankTransaction.count({ where: { companyId, accountId: bank } })).toBe(4);
    const p = await previewImport(actor, { accountId: bank, bytes: enc(CSV), mapping: MAPPING });
    expect(p.duplicateRows).toBe(3);
  });

  it("refuses a file with an unreadable row and imports nothing", async () => {
    const before = await ownerDb.bankTransaction.count({ where: { companyId } });
    await expectAppError(
      commitImport(actor, { accountId: bank, fileName: "bad.csv", bytes: enc("Date,Description,Amount\n05/07/2026,Fine,5\n99/99/2026,Bad,5\n"), mapping: MAPPING }),
      "VALIDATION", "could not be read",
    );
    expect(await ownerDb.bankTransaction.count({ where: { companyId } })).toBe(before);
  });

  it("imports OFX and keeps the file's own transaction ids", async () => {
    const ofx = "OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKTRANLIST><STMTTRN><DTPOSTED>20260710<TRNAMT>750.00<FITID>F1<NAME>Wire in</STMTTRN><STMTTRN><DTPOSTED>20260711<TRNAMT>-50.00<FITID>F2<NAME>Fee</STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>700.00</LEDGERBAL></OFX>";
    const r = await commitImport(actor, { accountId: card, fileName: "card.ofx", bytes: enc(ofx) });
    expect(r.imported).toBe(2);
    const rows = await ownerDb.bankTransaction.findMany({ where: { companyId, accountId: card }, orderBy: { txnDate: "asc" } });
    expect(rows.map((x) => x.externalId)).toEqual(["ofx:F1", "ofx:F2"]);
    const batch = await ownerDb.bankImportBatch.findFirstOrThrow({ where: { companyId, accountId: card } });
    expect(batch.statementBalance?.toFixed(2)).toBe("700.00");
    // The same transaction id on ANOTHER account is a different transaction.
    const other = await commitImport(actor, { accountId: bank, fileName: "card.ofx", bytes: enc(ofx) });
    expect(other.imported).toBe(2);
  });

  it("saves the CSV mapping per account and offers it next time", async () => {
    const p = await previewImport(actor, { accountId: bank, bytes: enc(CSV) });
    expect(p.savedMapping).toMatchObject({ dateCol: 0, amountCol: 2, amountMode: "SIGNED" });
    const none = await previewImport(actor, { accountId: card, bytes: enc(CSV) });
    expect(none.savedMapping).toBeNull();
  });

  it("only bank / credit card accounts, valid mappings, and the right roles", async () => {
    const acc = await accountIds(companyId);
    await expectAppError(commitImport(actor, { accountId: acc["4000"], fileName: "x.csv", bytes: enc(CSV), mapping: MAPPING }), "VALIDATION", "not a bank or credit card");
    await expectAppError(commitImport(actor, { accountId: bank, fileName: "x.csv", bytes: enc(CSV), mapping: { ...MAPPING, amountCol: null } }), "VALIDATION", "amount column");
    await expectAppError(commitImport(actor, { accountId: bank, fileName: "x.csv", bytes: enc(CSV) }), "VALIDATION", "Choose which columns");
    const viewer = await makeMember(actor, "VIEW_ONLY");
    await expectAppError(commitImport(viewer, { accountId: bank, fileName: "x.csv", bytes: enc(CSV), mapping: MAPPING }), "FORBIDDEN");
    expect((await listBankTransactions(viewer, bank, "review")).rows.length).toBeGreaterThan(0);
  });

  it("is isolated per company (row-level security)", async () => {
    const other = await makeCompany();
    await expectAppError(listBankTransactions(other.actor, bank, "review"), "VALIDATION", "Account not found");
    expect(await ownerDb.bankTransaction.count({ where: { companyId: other.company.id } })).toBe(0);
  });
});
