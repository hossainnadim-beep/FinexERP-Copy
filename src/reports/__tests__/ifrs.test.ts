import { beforeAll, describe, expect, it } from "vitest";
import { createAccount } from "@/modules/accounts/service";
import { createJournal } from "@/modules/journals/service";
import type { StatementRow } from "@/reports/engine/presentation";
import { getChangesInEquity } from "@/reports/ifrs/changes-in-equity";
import { getFinancialPosition } from "@/reports/ifrs/financial-position";
import { getIfrsProfitOrLoss } from "@/reports/ifrs/profit-or-loss";
import { getBalanceSheet } from "@/reports/management/balance-sheet";
import { getProfitAndLoss } from "@/reports/management/profit-and-loss";
import { accountIds, expectAppError, makeCompany, ownerDb } from "../../../tests/helpers/fixtures";

/**
 * IFRS statements (CLAUDE.md G), accrual, fiscal year 1 July – 30 June.
 *
 *   FY 2025-26  Share capital 1,000,000; long-term loan 500,000; office equipment 200,000
 *               Sales 300,000 less returns 10,000 = revenue 290,000; cost of sales 100,000 → gross profit 190,000
 *               Rent 120,000, salaries 30,000, advertising 8,000, depreciation 20,000 → operating profit 12,000
 *               Interest income 5,000, interest expense 2,000 → profit before tax 15,000
 *               Income tax 5,000 (unpaid) → profit 10,000
 *               Land revalued by 50,000 through OCI → total comprehensive income 60,000
 *               Dividends 10,000 paid
 *   FY 2026-27  Sales 50,000; prior-period correction: Dr Retained Earnings 4,000, Cr Accrued Expenses 4,000
 */
describe("IFRS statements", () => {
  let c: Awaited<ReturnType<typeof makeCompany>>;
  let acc: Record<string, string>;
  const byKey = (rows: StatementRow[]) => Object.fromEntries(rows.filter((r) => r.kind !== "heading").map((r) => [r.key, r.amounts]));
  const FY1 = { from: "2025-07-01", to: "2026-06-30" };
  const FY2 = { from: "2026-07-01", to: "2027-06-30" };

  beforeAll(async () => {
    c = await makeCompany();
    await createAccount(c.actor, { code: "7900", name: "Revaluation Surplus (OCI)", detailTypeCode: "OCI_NOT_RECLASSIFIABLE" });
    acc = await accountIds(c.company.id);
    const post = (date: string, dr: string, cr: string, amount: string) =>
      createJournal(c.actor, { date, memo: "Test", lines: [{ accountId: acc[dr], debit: amount }, { accountId: acc[cr], credit: amount }] });
    await post("2025-07-01", "1100", "3000", "1000000");
    await post("2025-07-15", "1100", "2600", "500000");
    await post("2025-08-01", "1540", "1100", "200000");
    await post("2025-12-10", "1100", "4000", "300000");
    await post("2025-12-12", "4900", "1100", "10000");
    await post("2025-12-15", "5000", "1100", "100000");
    await post("2026-01-05", "6100", "1100", "120000");
    await post("2026-02-01", "6000", "1100", "30000");
    await post("2026-03-01", "6400", "1100", "8000");
    await post("2026-03-31", "1100", "7000", "5000");
    await post("2026-06-30", "8000", "1100", "2000");
    await post("2026-06-30", "6300", "1590", "20000");
    await post("2026-06-30", "8900", "2300", "5000");
    await post("2026-06-30", "1500", "7900", "50000");
    await post("2026-06-30", "3300", "1100", "10000");
    await post("2026-08-01", "1100", "4000", "50000");
    await post("2026-08-15", "3100", "2100", "4000");
  });

  it("Statement of Profit or Loss by function, with OCI and a comparative column", async () => {
    const pl = await getIfrsProfitOrLoss(c.actor, FY2);
    expect(pl).toMatchObject({ basis: "ACCRUAL", analysis: "FUNCTION", ociPresentation: "SINGLE_STATEMENT", columns: [FY2, FY1] });
    const r = byKey(pl.rows);
    expect(r.REVENUE).toEqual(["50000.00", "290000.00"]); // sales less returns
    expect(r.COST_OF_SALES).toEqual(["0.00", "-100000.00"]);
    expect(r.grossProfit).toEqual(["50000.00", "190000.00"]);
    expect(r.operatingProfit).toEqual(["50000.00", "12000.00"]);
    expect(r.FINANCE_INCOME).toEqual(["0.00", "5000.00"]);
    expect(r.FINANCE_COSTS).toEqual(["0.00", "-2000.00"]);
    expect(r.profitBeforeTax).toEqual(["50000.00", "15000.00"]);
    expect(r.INCOME_TAX_EXPENSE).toEqual(["0.00", "-5000.00"]);
    expect(r.profit).toEqual(["50000.00", "10000.00"]);
    expect(r.profitContinuing).toBeUndefined(); // no discontinued operations
    // The four operating expense groups add up to gross profit less operating profit.
    const operating = ["DISTRIBUTION_COSTS", "ADMINISTRATIVE_EXPENSES", "OTHER_EXPENSES", "OTHER_INCOME"].reduce((t, k) => t + Number(r[k]?.[1] ?? 0), 0);
    expect(operating).toBe(-178000);

    const o = byKey(pl.ociRows);
    expect(o["oci:OCI_NOT_RECLASSIFIABLE"]).toEqual(["0.00", "50000.00"]);
    expect(o.otherComprehensiveIncome).toEqual(["0.00", "50000.00"]);
    expect(o.totalComprehensiveIncome).toEqual(["50000.00", "60000.00"]);
    expect(pl.totalComprehensiveIncome).toEqual(["50000.00", "60000.00"]);

    // Drill-down: a line lists the accounts behind it (J4).
    const revenue = pl.rows.find((x) => x.key === "REVENUE")!;
    expect(revenue.accounts.map((a) => [a.code, a.amounts[1]])).toEqual([["4000", "300000.00"], ["4900", "-10000.00"]]);
  });

  it("note: operating expenses by nature tie to the statement by function", async () => {
    const pl = await getIfrsProfitOrLoss(c.actor, { ...FY1, compare: "NONE" });
    const n = byKey(pl.expensesByNature);
    expect(n.totalOperatingExpenses).toEqual(["278000.00"]); // cost of sales 100,000 + 178,000
    expect(n["nature:DEPRECIATION"]).toEqual(["20000.00"]);
    expect(n["nature:EMPLOYEE_BENEFITS"]).toEqual(["30000.00"]);
    const lines = pl.expensesByNature.filter((x) => x.kind === "line").reduce((t, x) => t + Number(x.amounts[0]), 0);
    expect(lines).toBe(278000);
  });

  it("Statement of Profit or Loss by nature gives the same profit", async () => {
    await ownerDb.company.update({ where: { id: c.company.id }, data: { expenseAnalysis: "NATURE", ociPresentation: "TWO_STATEMENTS" } });
    try {
      const pl = await getIfrsProfitOrLoss(c.actor, { ...FY1, compare: "NONE" });
      expect(pl).toMatchObject({ analysis: "NATURE", ociPresentation: "TWO_STATEMENTS" });
      const r = byKey(pl.rows);
      expect(r.grossProfit).toBeUndefined();
      expect(r.COST_OF_SALES).toBeUndefined();
      expect(r["nature:DEPRECIATION"]).toEqual(["-20000.00"]);
      expect(r["nature:EMPLOYEE_BENEFITS"]).toEqual(["-30000.00"]);
      expect(r.operatingProfit).toEqual(["12000.00"]);
      expect(r.profit).toEqual(["10000.00"]);
    } finally {
      await ownerDb.company.update({ where: { id: c.company.id }, data: { expenseAnalysis: "FUNCTION", ociPresentation: "SINGLE_STATEMENT" } });
    }
  });

  it("Statement of Financial Position: current / non-current, equity with OCI in its own reserve (Q10)", async () => {
    const sfp = await getFinancialPosition(c.actor, { asOf: "2026-06-30", compare: "NONE" });
    const r = byKey(sfp.rows);
    expect(r["nca:PPE"]).toEqual(["230000.00"]); // equipment 200,000 − depreciation 20,000 + land 50,000
    expect(r.totalNonCurrentAssets).toEqual(["230000.00"]);
    expect(r["ca:CASH_AND_CASH_EQUIVALENTS"]).toEqual(["1325000.00"]);
    expect(r.totalAssets).toEqual(["1555000.00"]);
    expect(r["eq:SHARE_CAPITAL"]).toEqual(["1000000.00"]);
    expect(r["eq:RETAINED_EARNINGS"]).toEqual(["-10000.00"]); // dividends paid; this year's profit is shown separately
    expect(r["eq:PROFIT"]).toEqual(["10000.00"]);
    expect(r["eq:OTHER_RESERVES"]).toEqual(["50000.00"]); // revaluation through OCI
    expect(r.totalEquity).toEqual(["1050000.00"]);
    expect(r["ncl:BORROWINGS"]).toEqual(["500000.00"]);
    expect(r["cl:CURRENT_TAX_LIABILITIES"]).toEqual(["5000.00"]);
    expect(r.totalLiabilities).toEqual(["505000.00"]);
    expect(r.totalEquityAndLiabilities).toEqual(["1555000.00"]);
    // The contra account sits inside its line and is not flagged; nothing is abnormal here.
    expect(sfp.rows.some((x) => x.abnormal)).toBe(false);
    expect(sfp.rows.find((x) => x.key === "nca:PPE")!.accounts.map((a) => [a.code, a.amounts[0]])).toEqual([["1500", "50000.00"], ["1540", "200000.00"], ["1590", "-20000.00"]]);
  });

  it("Statement of Financial Position next year: the OCI reserve stays, profit has moved into retained earnings", async () => {
    const sfp = await getFinancialPosition(c.actor, { asOf: "2027-06-30" });
    expect(sfp.columns).toEqual(["2027-06-30", "2026-06-30"]);
    const r = byKey(sfp.rows);
    expect(r["eq:RETAINED_EARNINGS"]).toEqual(["-4000.00", "-10000.00"]); // −10,000 dividends + 10,000 profit of FY1 − 4,000 correction
    expect(r["eq:PROFIT"]).toEqual(["50000.00", "10000.00"]);
    expect(r["eq:OTHER_RESERVES"]).toEqual(["50000.00", "50000.00"]);
    expect(r.totalEquity).toEqual(["1096000.00", "1050000.00"]);
    expect(r.totalAssets).toEqual(r.totalEquityAndLiabilities);
    // Same total assets as the management Balance Sheet, which closes OCI to Retained Earnings (QBO has no OCI).
    const bs = await getBalanceSheet(c.actor, { asOf: "2027-06-30" });
    expect(bs.totalAssets[0]).toBe(sfp.totalAssets[0]);
    expect(bs.totalEquity[0]).toBe(sfp.totalEquity[0]);
  });

  it("Statement of Changes in Equity: every movement classified, closing = Statement of Financial Position", async () => {
    const soce = await getChangesInEquity(c.actor, FY2);
    expect(soce.components.map((x) => x.key)).toEqual(["SHARE_CAPITAL", "RETAINED_EARNINGS", "OTHER_RESERVES"]);
    const rows = (i: number) => Object.fromEntries(soce.periods[i].rows.map((x) => [x.key, x.amounts]));
    expect(soce.periods.map((p) => p.range)).toEqual([FY2, FY1]);
    // Columns: share capital, retained earnings, other reserves, total.
    expect(rows(1)).toEqual({
      opening: ["0.00", "0.00", "0.00", "0.00"],
      profit: ["0.00", "10000.00", "0.00", "10000.00"],
      oci: ["0.00", "0.00", "50000.00", "50000.00"],
      capitalIntroduced: ["1000000.00", "0.00", "0.00", "1000000.00"],
      dividends: ["0.00", "-10000.00", "0.00", "-10000.00"],
      closing: ["1000000.00", "0.00", "50000.00", "1050000.00"],
    });
    expect(rows(0)).toEqual({
      opening: ["1000000.00", "0.00", "50000.00", "1050000.00"], // = last year's closing (G)
      profit: ["0.00", "50000.00", "0.00", "50000.00"],
      oci: ["0.00", "0.00", "0.00", "0.00"],
      priorPeriodAdjustments: ["0.00", "-4000.00", "0.00", "-4000.00"], // IAS 8: not through this year's profit
      closing: ["1000000.00", "46000.00", "50000.00", "1096000.00"],
    });
    const sfp = await getFinancialPosition(c.actor, { asOf: "2027-06-30", compare: "NONE" });
    expect(rows(0).closing[3]).toBe(sfp.totalEquity[0]);
  });

  it("interlinks across the two report families (G)", async () => {
    const ifrs = await getIfrsProfitOrLoss(c.actor, { ...FY1, compare: "NONE" });
    const mgmt = await getProfitAndLoss(c.actor, FY1);
    // QBO Net Income includes the OCI account (it is an Other Income account); IFRS shows it below profit.
    expect(mgmt.netIncome[0]).toBe(ifrs.totalComprehensiveIncome[0]);
    const sfp = await getFinancialPosition(c.actor, { asOf: "2026-06-30", compare: "NONE" });
    expect(byKey(sfp.rows)["eq:PROFIT"]).toEqual(ifrs.profit);
  });

  it("an abnormal balance is flagged in its line, not reclassified (Q16)", async () => {
    const other = await makeCompany();
    const a = await accountIds(other.company.id);
    await createJournal(other.actor, { date: "2026-07-05", memo: "Rent", lines: [{ accountId: a["6100"], debit: "500" }, { accountId: a["1100"], credit: "500" }] });
    const sfp = await getFinancialPosition(other.actor, { asOf: "2026-07-31", compare: "NONE" });
    const cash = sfp.rows.find((x) => x.key === "ca:CASH_AND_CASH_EQUIVALENTS")!;
    expect([cash.amounts[0], cash.abnormal, cash.accounts[0].abnormal]).toEqual(["-500.00", true, true]);
    expect(sfp.totalAssets).toEqual(["-500.00"]);
    expect(sfp.totalEquityAndLiabilities).toEqual(["-500.00"]);
  });

  it("a statement that does not tie is blocked, never plugged: expense account mapped to a balance sheet line", async () => {
    const other = await makeCompany();
    const a = await accountIds(other.company.id);
    await createJournal(other.actor, { date: "2026-07-05", memo: "Rent", lines: [{ accountId: a["6100"], debit: "500" }, { accountId: a["1100"], credit: "500" }] });
    await ownerDb.account.update({ where: { id: a["6100"] }, data: { lineItemCode: "PPE" } });
    await expectAppError(getIfrsProfitOrLoss(other.actor, { from: "2026-07-01", to: "2026-07-31" }), "INTEGRITY", "does not tie");
    await expectAppError(getFinancialPosition(other.actor, { asOf: "2026-07-31" }), "INTEGRITY", "does not tie");
    await expectAppError(getChangesInEquity(other.actor, { from: "2026-07-01", to: "2026-07-31" }), "INTEGRITY", "does not tie");
  });

  it("validates dates and keeps companies apart (J2)", async () => {
    await expectAppError(getIfrsProfitOrLoss(c.actor, { from: "2026-07-01", to: "2026-06-30" }), "VALIDATION");
    await expectAppError(getFinancialPosition(c.actor, { asOf: "2026-13-01" }), "VALIDATION");
    const other = await makeCompany();
    const pl = await getIfrsProfitOrLoss(other.actor, FY1);
    expect(pl.profit).toEqual(["0.00", "0.00"]);
    expect((await getFinancialPosition(other.actor, { asOf: "2026-06-30" })).totalAssets).toEqual(["0.00", "0.00"]);
  });
});
