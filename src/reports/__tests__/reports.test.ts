import { beforeAll, describe, expect, it } from "vitest";
import { verifyAccountingEquation, type IntegrityResult } from "@/ledger/integrity";
import { createJournal, voidJournal } from "@/modules/journals/service";
import { getGeneralLedger } from "@/reports/general-ledger";
import { getTrialBalance } from "@/reports/trial-balance";
import { accountIds, expectAppError, makeCompany, makeMember, ownerDb } from "../../../tests/helpers/fixtures";

/**
 * Trial Balance, General Ledger and the integrity checks, over two fiscal
 * years (1 July – 30 June):
 *
 *   FY 2025-26   01/07/2025  Dr Bank 1,000,000   Cr Share Capital 1,000,000
 *                10/12/2025  Dr Bank   300,000   Cr Sales           300,000
 *                05/01/2026  Dr Rent   120,000   Cr Bank            120,000
 *                → profit for the year 180,000
 *   FY 2026-27   01/08/2026  Dr Bank    50,000   Cr Sales            50,000
 */
describe("Trial Balance and General Ledger", () => {
  let c: Awaited<ReturnType<typeof makeCompany>>;
  let acc: Record<string, string>;
  const tbRows = async (asOf: string) => (await getTrialBalance(c.actor, asOf)).rows.map((r) => [r.code, r.debit, r.credit]);

  beforeAll(async () => {
    c = await makeCompany();
    acc = await accountIds(c.company.id);
    const post = (date: string, dr: string, cr: string, amount: string, memo: string) =>
      createJournal(c.actor, { date, memo, lines: [{ accountId: acc[dr], debit: amount }, { accountId: acc[cr], credit: amount }] });
    await post("2025-07-01", "1100", "3000", "1000000", "Capital");
    await post("2025-12-10", "1100", "4000", "300000", "Sales");
    await post("2026-01-05", "6100", "1100", "120000", "Rent");
    await post("2026-08-01", "1100", "4000", "50000", "Sales");
  });

  it("Trial Balance at year end: debits = credits", async () => {
    const tb = await getTrialBalance(c.actor, "2026-06-30");
    expect(tb).toMatchObject({ basis: "ACCRUAL", fiscalYearStart: "2025-07-01", totalDebit: "1300000.00", totalCredit: "1300000.00", priorYearEarnings: "0.00" });
    expect(await tbRows("2026-06-30")).toEqual([
      ["1100", "1180000.00", ""],
      ["3000", "", "1000000.00"],
      ["4000", "", "300000.00"],
      ["6100", "120000.00", ""],
    ]);
  });

  it("automatic year-end close: the new year's P&L starts at zero and profit rolls into Retained Earnings (I1)", async () => {
    // First day of the new fiscal year: no income or expense rows at all.
    expect(await tbRows("2026-07-01")).toEqual([
      ["1100", "1180000.00", ""],
      ["3000", "", "1000000.00"],
      ["3100", "", "180000.00"], // Retained Earnings = last year's profit
    ]);
    const tb = await getTrialBalance(c.actor, "2026-08-31");
    expect(tb.rows.map((r) => [r.code, r.debit, r.credit])).toEqual([
      ["1100", "1230000.00", ""],
      ["3000", "", "1000000.00"],
      ["3100", "", "180000.00"],
      ["4000", "", "50000.00"], // this year only
    ]);
    expect(tb).toMatchObject({ fiscalYearStart: "2026-07-01", totalDebit: "1230000.00", totalCredit: "1230000.00", priorYearEarnings: "180000.00" });
    expect(tb.rows.find((r) => r.code === "3100")?.includesPriorYearEarnings).toBe(true);
    // No closing entry was written to the ledger.
    expect(await ownerDb.journalEntry.count({ where: { companyId: c.company.id } })).toBe(4);
  });

  it("closing balances of one period are the opening balances of the next (G)", async () => {
    const gl = await getGeneralLedger(c.actor, { from: "2026-07-01", to: "2026-08-31" });
    const opening = Object.fromEntries(gl.accounts.map((a) => [a.code, a.opening]));
    // = Trial Balance at 30/06/2026 after the year-end roll (debit-positive)
    expect(opening).toEqual({ "1100": "1180000.00", "3000": "-1000000.00", "3100": "-180000.00", "4000": "0.00" });
  });

  it("Trial Balance before any transaction is empty and still ties", async () => {
    const tb = await getTrialBalance(c.actor, "2025-06-30");
    expect(tb).toMatchObject({ rows: [], totalDebit: "0.00", totalCredit: "0.00" });
  });

  it("General Ledger: opening balance, running balance, closing balance, drill-down links", async () => {
    const gl = await getGeneralLedger(c.actor, { from: "2026-01-01", to: "2026-06-30", accountId: acc["1100"] });
    expect(gl.accounts).toHaveLength(1);
    const bank = gl.accounts[0];
    expect(bank).toMatchObject({ code: "1100", opening: "1300000.00", totalDebit: "0.00", totalCredit: "120000.00", closing: "1180000.00" });
    expect(bank.lines).toHaveLength(1);
    expect(bank.lines[0]).toMatchObject({ date: "2026-01-05", debit: "", credit: "120000.00", balance: "1180000.00", documentType: "JOURNAL", docNo: "3", entryNo: 3, description: "Rent", yearEndClose: false });
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: bank.lines[0].documentId! } });
    expect(doc.currentJournalEntryId).toBe(bank.lines[0].entryId);
  });

  it("General Ledger across a year end shows the automatic close and ties to the Trial Balance", async () => {
    const gl = await getGeneralLedger(c.actor, { from: "2025-07-01", to: "2026-08-31" });
    const sales = gl.accounts.find((a) => a.code === "4000")!;
    expect(sales.lines.map((l) => [l.date, l.debit, l.credit, l.balance, l.yearEndClose])).toEqual([
      ["2025-12-10", "", "300000.00", "-300000.00", false],
      ["2026-07-01", "300000.00", "", "0.00", true],
      ["2026-08-01", "", "50000.00", "-50000.00", false],
    ]);
    const rent = gl.accounts.find((a) => a.code === "6100")!;
    expect(rent.closing).toBe("0.00");
    const retained = gl.accounts.find((a) => a.code === "3100")!;
    expect(retained.lines.map((l) => [l.date, l.debit, l.credit, l.balance, l.yearEndClose, l.entryId])).toEqual([
      ["2026-07-01", "", "180000.00", "-180000.00", true, null],
    ]);
    expect(retained.lines[0].description).toContain("year ended 2026-06-30");

    // Every account's GL closing balance = its Trial Balance figure at the end date.
    const tb = await getTrialBalance(c.actor, "2026-08-31");
    const tbNet = Object.fromEntries(tb.rows.map((r) => [r.code, r.debit ? r.debit : `-${r.credit}`]));
    const glNet = Object.fromEntries(gl.accounts.filter((a) => a.closing !== "0.00").map((a) => [a.code, a.closing]));
    expect(glNet).toEqual(tbNet);
  });

  it("validates report parameters and permissions", async () => {
    await expectAppError(getGeneralLedger(c.actor, { from: "2026-08-01", to: "2026-07-01" }), "VALIDATION", "on or before");
    await expectAppError(getTrialBalance(c.actor, "31/12/2026"), "VALIDATION");
    const other = await makeCompany();
    const otherAcc = await accountIds(other.company.id);
    await expectAppError(getGeneralLedger(c.actor, { from: "2026-01-01", to: "2026-12-31", accountId: otherAcc["1100"] }), "NOT_FOUND");
    expect((await getTrialBalance(other.actor, "2026-12-31")).rows).toEqual([]); // other company sees none of this
    const viewer = await makeMember(c.actor, "VIEW_ONLY");
    expect((await getTrialBalance(viewer, "2026-06-30")).totalDebit).toBe("1300000.00"); // View-only may read reports
  });

  it("accounting equation: Assets = Liabilities + Equity (including profit not yet closed)", async () => {
    const check = await verifyAccountingEquation(c.company.id, "2026-08-31");
    expect(check).toMatchObject({
      ok: true, assets: "1230000.00", liabilities: "0.00", equity: "1000000.00",
      income: "350000.00", expenses: "120000.00", netIncome: "230000.00",
      equationDifference: "0.00", trialBalanceDifference: "0.00", unbalancedEntries: [], documentLinkIssues: [],
    });
    // and at an earlier date
    expect(await verifyAccountingEquation(c.company.id, "2025-12-31")).toMatchObject({ ok: true, assets: "1300000.00", netIncome: "300000.00" });
  });
});

describe("abnormal balances and reversals in reports", () => {
  it("flags a balance on the wrong side; a contra account's opposite balance is normal (B)", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const post = (dr: string, cr: string, amount: string) =>
      createJournal(c.actor, { date: "2026-09-01", lines: [{ accountId: acc[dr], debit: amount }, { accountId: acc[cr], credit: amount }] });
    await post("6300", "1590", "5000"); // Dr Depreciation, Cr Accumulated Depreciation (contra asset: credit is normal)
    await post("6100", "1100", "700"); // bank overdrawn: credit balance on an asset
    await post("4000", "3000", "250"); // debit balance on Sales
    const tb = await getTrialBalance(c.actor, "2026-09-30");
    expect(tb.rows.map((r) => [r.code, r.debit || `(${r.credit})`, r.abnormal])).toEqual([
      ["1100", "(700.00)", true],
      ["1590", "(5000.00)", false],
      ["3000", "(250.00)", false],
      ["4000", "250.00", true],
      ["6100", "700.00", false],
      ["6300", "5000.00", false],
    ]);
  });

  it("a voided journal shows both the entry and its reversal in the General Ledger", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const j = await createJournal(c.actor, { date: "2026-09-01", lines: [{ accountId: acc["1100"], debit: "80" }, { accountId: acc["4000"], credit: "80" }] });
    await voidJournal(c.actor, j.documentId);
    const gl = await getGeneralLedger(c.actor, { from: "2026-09-01", to: "2026-09-30", accountId: acc["1100"] });
    expect(gl.accounts[0].lines.map((l) => [l.debit, l.credit, l.balance, l.isReversal])).toEqual([
      ["80.00", "", "80.00", false],
      ["", "80.00", "0.00", true],
    ]);
  });
});

describe("integrity failure blocks reports (C3)", () => {
  it("lists the offending entry and refuses to produce any report", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const j = await createJournal(c.actor, { date: "2026-09-01", lines: [{ accountId: acc["1100"], debit: "400" }, { accountId: acc["4000"], credit: "400" }] });
    expect((await verifyAccountingEquation(c.company.id, "2026-12-31")).ok).toBe(true);

    // Simulate corruption that no application path can cause: a superuser
    // switches the triggers off and adds a one-sided line.
    await ownerDb.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      await tx.$executeRaw`
        INSERT INTO journal_lines (company_id, journal_entry_id, line_no, account_id, debit, currency, exchange_rate, home_debit, entry_date)
        VALUES (${c.company.id}::uuid, ${j.entryId}::uuid, 3, ${acc["1100"]}::uuid, 25, 'BDT', 1, 25, '2026-09-01'::date)`;
    });

    const check = await verifyAccountingEquation(c.company.id, "2026-12-31");
    expect(check).toMatchObject({ ok: false, equationDifference: "25.00", trialBalanceDifference: "25.00" });
    expect(check.unbalancedEntries).toHaveLength(1);
    expect(check.unbalancedEntries[0]).toMatchObject({ entryId: j.entryId, entryNo: 1, docNo: j.docNo, documentId: j.documentId, lineCount: 3 });
    expect(check.unbalancedEntries[0].problem).toContain("debits 425.0000 do not equal credits 400.0000");

    for (const run of [
      () => getTrialBalance(c.actor, "2026-12-31"),
      () => getGeneralLedger(c.actor, { from: "2026-01-01", to: "2026-12-31" }),
    ]) {
      let error: unknown;
      await run().catch((e) => (error = e));
      expect(error).toMatchObject({ code: "INTEGRITY" });
      expect((error as { result: IntegrityResult }).result.unbalancedEntries[0].entryId).toBe(j.entryId);
    }
    // A report dated BEFORE the corrupt entry is unaffected.
    expect((await getTrialBalance(c.actor, "2026-08-31")).rows).toEqual([]);
  });

  it("detects a document whose link to the ledger is broken (A6)", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const j = await createJournal(c.actor, { date: "2026-09-01", lines: [{ accountId: acc["1100"], debit: "400" }, { accountId: acc["4000"], credit: "400" }] });
    await ownerDb.document.update({ where: { id: j.documentId }, data: { status: "VOID" } }); // void without a reversal
    const check = await verifyAccountingEquation(c.company.id, "2026-12-31");
    expect(check.ok).toBe(false);
    expect(check.documentLinkIssues).toEqual([
      { documentId: j.documentId, documentType: "JOURNAL", docNo: j.docNo, problem: "is void but its ledger entry has not been reversed" },
    ]);
    await expectAppError(getTrialBalance(c.actor, "2026-12-31"), "INTEGRITY");
  });
});
