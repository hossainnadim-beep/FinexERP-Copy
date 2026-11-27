import { beforeAll, describe, expect, it } from "vitest";
import { accountIds, makeCompany } from "../../../tests/helpers/fixtures";
import { createJournal } from "@/modules/journals/service";
import { createBudget } from "@/modules/budgets/service";
import { getBudgetVsActuals } from "../management/budget-vs-actuals";
import { getProfitAndLoss } from "../management/profit-and-loss";

type Ctx = Awaited<ReturnType<typeof makeCompany>>;

describe("Budget vs Actuals Report (Phase 7 Step 7)", () => {
  let c: Ctx;
  let acc: Record<string, string>;
  let budgetId: string;

  beforeAll(async () => {
    c = await makeCompany(); // fiscalYearStartMonth = 7 (July)
    acc = await accountIds(c.company.id);

    // Setup Budget for FY2025 (July 2025 .. June 2026)
    // Month 1 = July 2025, Month 2 = August 2025
    const budget = await createBudget(c.actor, {
      name: "FY2025 Target Plan",
      fiscalYear: 2025,
      lines: [
        { accountId: acc["4000"], month: 1, amount: "50000.00" },
        { accountId: acc["4000"], month: 2, amount: "60000.00" },
        { accountId: acc["5000"], month: 1, amount: "20000.00" },
        { accountId: acc["5000"], month: 2, amount: "25000.00" },
        { accountId: acc["6100"], month: 1, amount: "10000.00" },
        { accountId: acc["6100"], month: 2, amount: "10000.00" },
      ],
    });
    budgetId = budget.id;

    // Post actual transactions
    // Month 1: July 2025
    await createJournal(c.actor, {
      date: "2025-07-15",
      memo: "July Revenue",
      lines: [
        { accountId: acc["1100"], debit: "55000.00" },
        { accountId: acc["4000"], credit: "55000.00" },
      ],
    });
    await createJournal(c.actor, {
      date: "2025-07-20",
      memo: "July COGS",
      lines: [
        { accountId: acc["5000"], debit: "18000.00" },
        { accountId: acc["1100"], credit: "18000.00" },
      ],
    });
    await createJournal(c.actor, {
      date: "2025-07-25",
      memo: "July Rent",
      lines: [
        { accountId: acc["6100"], debit: "10000.00" },
        { accountId: acc["1100"], credit: "10000.00" },
      ],
    });

    // Month 2: August 2025
    await createJournal(c.actor, {
      date: "2025-08-10",
      memo: "August Revenue",
      lines: [
        { accountId: acc["1100"], debit: "70000.00" },
        { accountId: acc["4000"], credit: "70000.00" },
      ],
    });
    await createJournal(c.actor, {
      date: "2025-08-18",
      memo: "August COGS",
      lines: [
        { accountId: acc["5000"], debit: "30000.00" },
        { accountId: acc["1100"], credit: "30000.00" },
      ],
    });
    await createJournal(c.actor, {
      date: "2025-08-25",
      memo: "August Rent",
      lines: [
        { accountId: acc["6100"], debit: "12000.00" },
        { accountId: acc["1100"], credit: "12000.00" },
      ],
    });
  });

  it("calculates 1-month variance strictly as Actual - Budget (decision Q12)", async () => {
    const report = await getBudgetVsActuals(c.actor, {
      budgetId,
      from: "2025-07-01",
      to: "2025-07-31",
      basis: "ACCRUAL",
    });

    // Sales (4000)
    const salesRow = report.income.rows.find((r) => r.code === "4000");
    expect(salesRow).toBeDefined();
    expect(salesRow!.actual).toBe("55000.00");
    expect(salesRow!.budget).toBe("50000.00");
    expect(salesRow!.variance).toBe("5000.00"); // 55000 - 50000
    expect(salesRow!.percentOfBudget).toBe("110.0%");

    // Cost of Goods Sold (5000)
    const cogsRow = report.costOfSales.rows.find((r) => r.code === "5000");
    expect(cogsRow).toBeDefined();
    expect(cogsRow!.actual).toBe("18000.00");
    expect(cogsRow!.budget).toBe("20000.00");
    expect(cogsRow!.variance).toBe("-2000.00"); // 18000 - 20000 (no sign flip per Q12)
    expect(cogsRow!.percentOfBudget).toBe("90.0%");

    // Gross Profit
    expect(report.grossProfit.actual).toBe("37000.00"); // 55000 - 18000
    expect(report.grossProfit.budget).toBe("30000.00"); // 50000 - 20000
    expect(report.grossProfit.variance).toBe("7000.00");
    expect(report.grossProfit.percentOfBudget).toBe("123.3%");

    // Rent Expense (6100)
    const rentRow = report.expenses.rows.find((r) => r.code === "6100");
    expect(rentRow).toBeDefined();
    expect(rentRow!.actual).toBe("10000.00");
    expect(rentRow!.budget).toBe("10000.00");
    expect(rentRow!.variance).toBe("0.00");
    expect(rentRow!.percentOfBudget).toBe("100.0%");

    // Net Income
    expect(report.netIncome.actual).toBe("27000.00"); // 37000 - 10000
    expect(report.netIncome.budget).toBe("20000.00"); // 30000 - 10000
    expect(report.netIncome.variance).toBe("7000.00");
    expect(report.netIncome.percentOfBudget).toBe("135.0%");
  });

  it("accumulates multiple active fiscal months when range spans months 1 and 2", async () => {
    const report = await getBudgetVsActuals(c.actor, {
      budgetId,
      from: "2025-07-01",
      to: "2025-08-31",
      basis: "ACCRUAL",
    });

    const salesRow = report.income.rows.find((r) => r.code === "4000");
    expect(salesRow).toBeDefined();
    expect(salesRow!.actual).toBe("125000.00"); // 55000 + 70000
    expect(salesRow!.budget).toBe("110000.00"); // 50000 + 60000
    expect(salesRow!.variance).toBe("15000.00");
    expect(salesRow!.percentOfBudget).toBe("113.6%");

    const cogsRow = report.costOfSales.rows.find((r) => r.code === "5000");
    expect(cogsRow!.actual).toBe("48000.00"); // 18000 + 30000
    expect(cogsRow!.budget).toBe("45000.00"); // 20000 + 25000
    expect(cogsRow!.variance).toBe("3000.00");
  });

  it("matches Profit and Loss actuals exactly for parity", async () => {
    const from = "2025-07-01";
    const to = "2025-08-31";
    const [bva, pl] = await Promise.all([
      getBudgetVsActuals(c.actor, { budgetId, from, to, basis: "ACCRUAL" }),
      getProfitAndLoss(c.actor, { from, to, basis: "ACCRUAL", compare: "NONE" }),
    ]);

    expect(bva.income.totalActual).toBe(pl.income.totals[0]);
    expect(bva.costOfSales.totalActual).toBe(pl.costOfSales.totals[0]);
    expect(bva.grossProfit.actual).toBe(pl.grossProfit[0]);
    expect(bva.expenses.totalActual).toBe(pl.expenses.totals[0]);
    expect(bva.netIncome.actual).toBe(pl.netIncome[0]);
  });
});
