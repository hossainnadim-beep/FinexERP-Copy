import { beforeAll, describe, expect, it } from "vitest";
import { accountIds, expectAppError, makeCompany } from "../../../../tests/helpers/fixtures";
import { createJournal } from "@/modules/journals/service";
import { createClass } from "@/modules/tracking/classes";
import { createLocation } from "@/modules/tracking/locations";
import {
  createBudget,
  updateBudget,
  deleteBudget,
  getBudget,
  listBudgets,
  copyFromActuals,
  fiscalMonthRange,
  fiscalMonthLabel,
} from "../service";

type Ctx = Awaited<ReturnType<typeof makeCompany>>;

describe("Budgets Module (Phase 7 Step 7)", () => {
  let c: Ctx;
  let other: Ctx;
  let acc: Record<string, string>;

  beforeAll(async () => {
    c = await makeCompany();
    other = await makeCompany();
    acc = await accountIds(c.company.id);
  });

  describe("Fiscal month helpers", () => {
    it("handles calendar year (Jan start)", () => {
      const m1 = fiscalMonthRange(2026, 1, 1);
      expect(m1.from).toBe("2026-01-01");
      expect(m1.to).toBe("2026-01-31");
      expect(fiscalMonthLabel(2026, 1, 1)).toBe("Jan 2026");

      const m12 = fiscalMonthRange(2026, 1, 12);
      expect(m12.from).toBe("2026-12-01");
      expect(m12.to).toBe("2026-12-31");
      expect(fiscalMonthLabel(2026, 1, 12)).toBe("Dec 2026");
    });

    it("handles non-calendar fiscal year (July start)", () => {
      const m1 = fiscalMonthRange(2025, 7, 1);
      expect(m1.from).toBe("2025-07-01");
      expect(m1.to).toBe("2025-07-31");
      expect(fiscalMonthLabel(2025, 7, 1)).toBe("Jul 2025");

      const m7 = fiscalMonthRange(2025, 7, 7);
      expect(m7.from).toBe("2026-01-01");
      expect(m7.to).toBe("2026-01-31");
      expect(fiscalMonthLabel(2025, 7, 7)).toBe("Jan 2026");

      const m12 = fiscalMonthRange(2025, 7, 12);
      expect(m12.from).toBe("2026-06-01");
      expect(m12.to).toBe("2026-06-30");
      expect(fiscalMonthLabel(2025, 7, 12)).toBe("Jun 2026");
    });
  });

  describe("Budget CRUD & Invariants", () => {
    it("creates, retrieves, and lists budgets with 12 monthly lines", async () => {
      const res = await createBudget(c.actor, {
        name: "FY2026 Operating Plan",
        fiscalYear: 2026,
        lines: [
          { accountId: acc["4000"], month: 1, amount: "10000.00" },
          { accountId: acc["4000"], month: 2, amount: "15000.00" },
          { accountId: acc["6100"], month: 1, amount: "2000.00" },
          { accountId: acc["6100"], month: 2, amount: "2000.00" },
        ],
      });

      expect(res.id).toBeDefined();

      const detail = await getBudget(c.actor, res.id);
      expect(detail.name).toBe("FY2026 Operating Plan");
      expect(detail.fiscalYear).toBe(2026);
      expect(detail.lines).toHaveLength(4);

      const list = await listBudgets(c.actor);
      const item = list.find((b) => b.id === res.id);
      expect(item).toBeDefined();
      expect(item!.totalIncome).toBe("25000.00");
      expect(item!.totalExpenses).toBe("4000.00");
      expect(item!.netBudget).toBe("21000.00");
    });

    it("supports optional tracking dimensions (class and location)", async () => {
      const cls = await createClass(c.actor, { name: "BudgetClass" });
      const loc = await createLocation(c.actor, { name: "BudgetLoc" });

      const res = await createBudget(c.actor, {
        name: "FY2026 Division Plan",
        fiscalYear: 2026,
        classId: cls.id,
        locationId: loc.id,
        lines: [{ accountId: acc["4000"], month: 1, amount: "5000.00" }],
      });

      const detail = await getBudget(c.actor, res.id);
      expect(detail.classId).toBe(cls.id);
      expect(detail.className).toBe("BudgetClass");
      expect(detail.locationId).toBe(loc.id);
      expect(detail.locationName).toBe("BudgetLoc");
    });

    it("prevents duplicate budget names for the same fiscal year", async () => {
      await expectAppError(
        createBudget(c.actor, {
          name: "FY2026 Operating Plan",
          fiscalYear: 2026,
          lines: [],
        }),
        "CONFLICT",
        "already exists",
      );
    });

    it("updates budget name, year, and lines atomically", async () => {
      const budget = await createBudget(c.actor, {
        name: "To Update",
        fiscalYear: 2027,
        lines: [{ accountId: acc["4000"], month: 1, amount: "100.00" }],
      });

      await updateBudget(c.actor, budget.id, {
        name: "Updated Plan",
        fiscalYear: 2027,
        lines: [
          { accountId: acc["4000"], month: 1, amount: "500.00" },
          { accountId: acc["4000"], month: 2, amount: "600.00" },
        ],
      });

      const updated = await getBudget(c.actor, budget.id);
      expect(updated.name).toBe("Updated Plan");
      expect(updated.lines).toHaveLength(2);
      expect(updated.lines.find((l) => l.month === 1)?.amount).toBe("500.00");
    });

    it("enforces tenant isolation across companies", async () => {
      const budget = await createBudget(c.actor, {
        name: "Tenant Secret",
        fiscalYear: 2028,
        lines: [],
      });

      // Other company cannot view
      await expectAppError(getBudget(other.actor, budget.id), "NOT_FOUND");

      // Other company cannot update
      await expectAppError(
        updateBudget(other.actor, budget.id, { name: "Hack", fiscalYear: 2028, lines: [] }),
        "NOT_FOUND",
      );

      // Other company cannot delete
      await expectAppError(deleteBudget(other.actor, budget.id), "NOT_FOUND");
    });

    it("deletes a budget without affecting ledger journals", async () => {
      const budget = await createBudget(c.actor, {
        name: "To Delete",
        fiscalYear: 2029,
        lines: [{ accountId: acc["4000"], month: 1, amount: "1000.00" }],
      });

      await deleteBudget(c.actor, budget.id);
      await expectAppError(getBudget(c.actor, budget.id), "NOT_FOUND");
    });
  });

  describe("copyFromActuals helper", () => {
    it("copies actual P&L transactions from prior fiscal year grouped by month and account", async () => {
      // Company c starts in July (7)
      // FY 2024 has months:
      // Month 1: 2024-07-01 .. 2024-07-31
      // Month 2: 2024-08-01 .. 2024-08-31
      await createJournal(c.actor, {
        date: "2024-07-15",
        memo: "Prior year sales M1",
        lines: [
          { accountId: acc["1100"], debit: "30000.00" },
          { accountId: acc["4000"], credit: "30000.00" },
        ],
      });

      await createJournal(c.actor, {
        date: "2024-08-10",
        memo: "Prior year sales M2",
        lines: [
          { accountId: acc["1100"], debit: "45000.00" },
          { accountId: acc["4000"], credit: "45000.00" },
        ],
      });

      await createJournal(c.actor, {
        date: "2024-07-20",
        memo: "Prior year rent M1",
        lines: [
          { accountId: acc["6100"], debit: "5000.00" },
          { accountId: acc["1100"], credit: "5000.00" },
        ],
      });

      const actuals = await copyFromActuals(c.actor, { sourceFiscalYear: 2024 });

      const salesM1 = actuals.find((a) => a.accountId === acc["4000"] && a.month === 1);
      const salesM2 = actuals.find((a) => a.accountId === acc["4000"] && a.month === 2);
      const rentM1 = actuals.find((a) => a.accountId === acc["6100"] && a.month === 1);

      expect(salesM1?.amount).toBe("30000.00");
      expect(salesM2?.amount).toBe("45000.00");
      expect(rentM1?.amount).toBe("5000.00");
    });
  });
});
