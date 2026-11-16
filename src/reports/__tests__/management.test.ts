import { beforeAll, describe, expect, it } from "vitest";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { createJournal } from "@/modules/journals/service";
import { comparativeDate, comparativeRange, shiftMonths, shiftYears } from "@/reports/engine/periods";
import { getBalanceSheet } from "@/reports/management/balance-sheet";
import { getProfitAndLoss } from "@/reports/management/profit-and-loss";
import { getTrialBalance } from "@/reports/trial-balance";
import { accountIds, expectAppError, makeCompany, makeMember } from "../../../tests/helpers/fixtures";

describe("report periods and comparatives (I3)", () => {
  it("previous year keeps the same dates", () => {
    expect(comparativeRange({ from: "2026-07-01", to: "2027-06-30" }, "PRIOR_YEAR")).toEqual({ from: "2025-07-01", to: "2026-06-30" });
    expect(shiftYears("2024-02-29", -1)).toBe("2023-02-28");
    expect(shiftYears("2025-02-28", -1)).toBe("2024-02-29"); // a month-end stays a month-end
  });
  it("previous period: whole months stay whole months, other ranges use the same number of days", () => {
    expect(comparativeRange({ from: "2026-03-01", to: "2026-03-31" }, "PRIOR_PERIOD")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(comparativeRange({ from: "2026-01-01", to: "2026-03-31" }, "PRIOR_PERIOD")).toEqual({ from: "2025-10-01", to: "2025-12-31" });
    expect(comparativeRange({ from: "2026-03-10", to: "2026-03-19" }, "PRIOR_PERIOD")).toEqual({ from: "2026-02-28", to: "2026-03-09" });
    expect(comparativeRange({ from: "2026-03-01", to: "2026-03-31" }, "NONE")).toBeNull();
  });
  it("as-at comparatives: one year or one month earlier", () => {
    expect(comparativeDate("2026-06-30", "PRIOR_YEAR")).toBe("2025-06-30");
    expect(comparativeDate("2026-03-31", "PRIOR_PERIOD")).toBe("2026-02-28");
    expect(shiftMonths("2026-03-15", -1)).toBe("2026-02-15");
    expect(comparativeDate("2026-06-30", "NONE")).toBeNull();
  });
});

/**
 * Profit and Loss and Balance Sheet (QBO layout, accrual), fiscal year 1 July – 30 June.
 *
 *   FY 2025-26  01/07/2025  Dr Bank 1,000,000        Cr Share Capital 1,000,000
 *               15/07/2025  Dr Bank   500,000        Cr Long-term Loans 500,000
 *               01/08/2025  Dr Office Equipment 200,000   Cr Bank 200,000
 *               10/12/2025  Dr Bank   300,000        Cr Sales 300,000
 *               12/12/2025  Dr Sales Returns 10,000  Cr Bank 10,000
 *               15/12/2025  Dr Cost of Goods Sold 100,000  Cr Bank 100,000
 *               05/01/2026  Dr Rent 120,000          Cr Bank 120,000
 *               31/03/2026  Dr Bank 5,000            Cr Interest Income 5,000
 *               30/06/2026  Dr Interest Expense 2,000  Cr Bank 2,000
 *               → income 290,000; gross profit 190,000; net operating income 70,000; net income 73,000
 *   FY 2026-27  01/08/2026  Dr Bank 50,000           Cr Sales 50,000
 */
describe("Profit and Loss and Balance Sheet (management, accrual)", () => {
  let c: Awaited<ReturnType<typeof makeCompany>>;
  const rows = (g: { rows: { code: string; amounts: string[] }[] }) => g.rows.map((r) => [r.code, ...r.amounts]);

  beforeAll(async () => {
    c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const post = (date: string, dr: string, cr: string, amount: string) =>
      createJournal(c.actor, { date, memo: "Test", lines: [{ accountId: acc[dr], debit: amount }, { accountId: acc[cr], credit: amount }] });
    await post("2025-07-01", "1100", "3000", "1000000");
    await post("2025-07-15", "1100", "2600", "500000");
    await post("2025-08-01", "1540", "1100", "200000");
    await post("2025-12-10", "1100", "4000", "300000");
    await post("2025-12-12", "4900", "1100", "10000");
    await post("2025-12-15", "5000", "1100", "100000");
    await post("2026-01-05", "6100", "1100", "120000");
    await post("2026-03-31", "1100", "7000", "5000");
    await post("2026-06-30", "8000", "1100", "2000");
    await post("2026-08-01", "1100", "4000", "50000");
  });

  it("Profit and Loss for the year: QBO subtotals", async () => {
    const pl = await getProfitAndLoss(c.actor, { from: "2025-07-01", to: "2026-06-30" });
    expect(pl.basis).toBe("ACCRUAL");
    expect(pl.columns).toEqual([{ from: "2025-07-01", to: "2026-06-30" }]);
    // The contra account Sales Returns shows as a deduction inside Income.
    expect(rows(pl.income)).toEqual([["4000", "300000.00"], ["4900", "-10000.00"]]);
    expect(pl.income.totals).toEqual(["290000.00"]);
    expect(rows(pl.costOfSales)).toEqual([["5000", "100000.00"]]);
    expect(pl.grossProfit).toEqual(["190000.00"]);
    expect(rows(pl.expenses)).toEqual([["6100", "120000.00"]]);
    expect(pl.netOperatingIncome).toEqual(["70000.00"]);
    expect(rows(pl.otherIncome)).toEqual([["7000", "5000.00"]]);
    expect(rows(pl.otherExpenses)).toEqual([["8000", "2000.00"]]);
    expect(pl.netOtherIncome).toEqual(["3000.00"]);
    expect(pl.netIncome).toEqual(["73000.00"]);
    expect(pl.income.rows.every((r) => !r.abnormal)).toBe(true);
  });

  it("Profit and Loss for part of a year counts only that period", async () => {
    const pl = await getProfitAndLoss(c.actor, { from: "2025-12-01", to: "2025-12-31" });
    expect(pl.income.totals).toEqual(["290000.00"]);
    expect(pl.grossProfit).toEqual(["190000.00"]);
    expect(pl.expenses.rows).toEqual([]);
    expect(pl.netIncome).toEqual(["190000.00"]);
  });

  it("Profit and Loss with a comparative column: the new year starts at zero", async () => {
    const pl = await getProfitAndLoss(c.actor, { from: "2026-07-01", to: "2027-06-30", compare: "PRIOR_YEAR" });
    expect(pl.columns).toEqual([{ from: "2026-07-01", to: "2027-06-30" }, { from: "2025-07-01", to: "2026-06-30" }]);
    expect(rows(pl.income)).toEqual([["4000", "50000.00", "300000.00"], ["4900", "0.00", "-10000.00"]]);
    expect(pl.netIncome).toEqual(["50000.00", "73000.00"]);
  });

  it("Balance Sheet at year end: Assets = Liabilities + Equity, Net Income = P&L", async () => {
    const bs = await getBalanceSheet(c.actor, { asOf: "2026-06-30" });
    expect(bs.columns).toEqual(["2026-06-30"]);
    expect(bs.fiscalYearStarts).toEqual(["2025-07-01"]);
    expect(bs.currentAssets.map((g) => [g.key, g.totals[0]])).toEqual([["bank", "1373000.00"], ["ar", "0.00"], ["otherCurrentAssets", "0.00"]]);
    expect(bs.totalCurrentAssets).toEqual(["1373000.00"]);
    expect(rows(bs.fixedAssets)).toEqual([["1540", "200000.00"]]);
    expect(bs.totalAssets).toEqual(["1573000.00"]);
    expect(bs.totalCurrentLiabilities).toEqual(["0.00"]);
    expect(rows(bs.longTermLiabilities)).toEqual([["2600", "500000.00"]]);
    expect(bs.totalLiabilities).toEqual(["500000.00"]);
    expect(rows(bs.equity)).toEqual([["3000", "1000000.00"], ["", "73000.00"]]);
    expect(bs.equity.rows[1].name).toBe("Net Income");
    expect(bs.totalEquity).toEqual(["1073000.00"]);
    expect(bs.totalLiabilitiesAndEquity).toEqual(["1573000.00"]);

    const pl = await getProfitAndLoss(c.actor, { from: "2025-07-01", to: "2026-06-30" });
    expect(bs.equity.rows[1].amounts).toEqual(pl.netIncome); // interlink (G)
  });

  it("Balance Sheet in the next year: last year's profit is in Retained Earnings, with a comparative", async () => {
    const bs = await getBalanceSheet(c.actor, { asOf: "2026-08-31", compare: "PRIOR_YEAR" });
    expect(bs.columns).toEqual(["2026-08-31", "2025-08-31"]);
    expect(bs.fiscalYearStarts).toEqual(["2026-07-01", "2025-07-01"]);
    expect(bs.totalAssets).toEqual(["1623000.00", "1500000.00"]);
    expect(bs.totalLiabilities).toEqual(["500000.00", "500000.00"]);
    expect(rows(bs.equity)).toEqual([
      ["3000", "1000000.00", "1000000.00"],
      ["3100", "73000.00", "0.00"], // Retained Earnings = profit of FY 2025-26; no closing entry was posted
      ["", "50000.00", "0.00"], // Net Income, this fiscal year only
    ]);
    expect(bs.totalLiabilitiesAndEquity).toEqual(["1623000.00", "1500000.00"]);
  });

  it("closing balances of one period are the opening balances of the next (G)", async () => {
    const yearEnd = await getBalanceSheet(c.actor, { asOf: "2026-06-30" });
    const nextDay = await getBalanceSheet(c.actor, { asOf: "2026-07-01" });
    expect(nextDay.totalAssets).toEqual(yearEnd.totalAssets);
    expect(nextDay.totalLiabilities).toEqual(yearEnd.totalLiabilities);
    expect(nextDay.totalEquity).toEqual(yearEnd.totalEquity);
    // Net Income of the closed year has become Retained Earnings.
    expect(rows(nextDay.equity)).toEqual([["3000", "1000000.00"], ["3100", "73000.00"]]);
  });

  it("the Balance Sheet agrees with the Trial Balance and the accounting equation", async () => {
    const [bs, tb, eq] = [
      await getBalanceSheet(c.actor, { asOf: "2026-08-31" }),
      await getTrialBalance(c.actor, "2026-08-31"),
      await verifyAccountingEquation(c.company.id, "2026-08-31"),
    ];
    expect(tb.totalDebit).toBe(tb.totalCredit);
    expect(eq.ok).toBe(true);
    expect(bs.totalAssets[0]).toBe(eq.assets);
    expect(bs.totalLiabilities[0]).toBe(eq.liabilities);
    const bank = tb.rows.find((r) => r.code === "1100");
    expect(bs.currentAssets[0].rows.find((r) => r.code === "1100")?.amounts[0]).toBe(bank?.debit);
  });

  it("an abnormal balance is flagged, not hidden (B)", async () => {
    const other = await makeCompany();
    const acc = await accountIds(other.company.id);
    // Bank overdrawn: a credit balance on an asset account.
    await createJournal(other.actor, { date: "2026-07-05", memo: "Rent", lines: [{ accountId: acc["6100"], debit: "500" }, { accountId: acc["1100"], credit: "500" }] });
    const bs = await getBalanceSheet(other.actor, { asOf: "2026-07-31" });
    const bank = bs.currentAssets[0].rows[0];
    expect([bank.code, bank.amounts[0], bank.abnormal]).toEqual(["1100", "-500.00", true]);
    expect(bs.totalAssets).toEqual(["-500.00"]);
    expect(bs.totalLiabilitiesAndEquity).toEqual(["-500.00"]); // a loss of 500 in equity
  });

  it("validates dates, permissions and the basis", async () => {
    await expectAppError(getProfitAndLoss(c.actor, { from: "2026-07-01", to: "2026-06-30" }), "VALIDATION", "start date must be on or before");
    await expectAppError(getBalanceSheet(c.actor, { asOf: "30/06/2026" }), "VALIDATION");
    // Manual journals appear on both bases exactly as entered (H4).
    expect(await getProfitAndLoss(c.actor, { from: "2025-07-01", to: "2026-06-30", basis: "CASH" })).toMatchObject({ basis: "CASH", netIncome: ["73000.00"] });
    const viewer = await makeMember(c.actor, "VIEW_ONLY");
    expect((await getBalanceSheet(viewer, { asOf: "2026-06-30" })).totalAssets).toEqual(["1573000.00"]);
  });

  it("another company's figures never appear (J2)", async () => {
    const other = await makeCompany();
    const pl = await getProfitAndLoss(other.actor, { from: "2025-07-01", to: "2026-06-30" });
    expect(pl.netIncome).toEqual(["0.00"]);
    expect(pl.income.rows).toEqual([]);
  });
});
