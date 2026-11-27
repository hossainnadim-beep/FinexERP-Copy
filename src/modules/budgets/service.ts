import { z } from "zod";
import { withCompany } from "@/lib/db";
import { conflict, isUniqueViolation, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { Decimal, parseAmount, ZERO } from "@/ledger/money";
import { writeAudit } from "@/modules/audit/service";
import { addDays, type ISODate } from "@/ledger/dates";

export const budgetLineSchema = z.object({
  accountId: z.string().uuid("Invalid account ID"),
  month: z.number().int().min(1).max(12),
  amount: z.string().trim().default("0"),
});

export const budgetSchema = z.object({
  name: z.string().trim().min(1, "Budget name is required.").max(80, "Budget name can have at most 80 characters."),
  fiscalYear: z.number().int().min(1900, "Invalid fiscal year.").max(2100, "Invalid fiscal year."),
  classId: z.string().uuid().nullish(),
  locationId: z.string().uuid().nullish(),
  lines: z.array(budgetLineSchema).default([]),
});

export type BudgetInput = z.input<typeof budgetSchema>;

export function fiscalMonthRange(fiscalYear: number, startMonth: number, monthOffset: number): { from: ISODate; to: ISODate } {
  const idx = startMonth - 1 + (monthOffset - 1);
  const year = fiscalYear + Math.floor(idx / 12);
  const month = (idx % 12) + 1;
  const from = `${year}-${String(month).padStart(2, "0")}-01` as ISODate;

  const nextMonthYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const firstOfNext = `${nextMonthYear}-${String(nextMonth).padStart(2, "0")}-01` as ISODate;
  const to = addDays(firstOfNext, -1);
  return { from, to };
}

export function fiscalMonthLabel(fiscalYear: number, startMonth: number, monthOffset: number): string {
  const idx = startMonth - 1 + (monthOffset - 1);
  const year = fiscalYear + Math.floor(idx / 12);
  const month = (idx % 12) + 1;
  const date = new Date(Date.UTC(year, month - 1, 1));
  const monthName = date.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  return `${monthName} ${year}`;
}

export async function createBudget(actor: Actor, input: BudgetInput): Promise<{ id: string; name: string }> {
  assertCan(actor, "budgets.manage");
  const parsed = budgetSchema.safeParse(input);
  if (!parsed.success) throw validation(parsed.error.issues[0].message);
  const data = parsed.data;

  try {
    return await withCompany(actor.companyId, async (tx) => {
      if (data.classId) {
        const cls = await tx.class.findFirst({ where: { id: data.classId, companyId: actor.companyId } });
        if (!cls) throw notFound("Tracking class not found.");
      }
      if (data.locationId) {
        const loc = await tx.location.findFirst({ where: { id: data.locationId, companyId: actor.companyId } });
        if (!loc) throw notFound("Tracking location not found.");
      }

      // Validate account IDs
      const accountIds = [...new Set(data.lines.map((l) => l.accountId))];
      if (accountIds.length > 0) {
        const accounts = await tx.account.findMany({
          where: { id: { in: accountIds }, companyId: actor.companyId },
          include: { accountType: true },
        });
        const byId = new Map(accounts.map((a) => [a.id, a]));
        for (const id of accountIds) {
          const acc = byId.get(id);
          if (!acc) throw validation(`Account ${id} not found in this company.`);
          if (acc.accountType.class !== "INCOME" && acc.accountType.class !== "EXPENSE") {
            throw validation(`Account ${acc.code} ${acc.name} is not a Profit & Loss account.`);
          }
        }
      }

      const budget = await tx.budget.create({
        data: {
          companyId: actor.companyId,
          name: data.name,
          fiscalYear: data.fiscalYear,
          classId: data.classId || null,
          locationId: data.locationId || null,
          createdBy: actor.userId,
        },
      });

      if (data.lines.length > 0) {
        await tx.budgetLine.createMany({
          data: data.lines.map((l) => ({
            companyId: actor.companyId,
            budgetId: budget.id,
            accountId: l.accountId,
            month: l.month,
            amount: parseAmount(l.amount, { maxDecimals: 4, label: "Budget amount" }),
          })),
        });
      }

      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "budget.create",
        entityType: "budget",
        entityId: budget.id,
        summary: `Created budget "${data.name}" for fiscal year ${data.fiscalYear}`,
        newValue: { name: data.name, fiscalYear: data.fiscalYear, linesCount: data.lines.length },
      });

      return { id: budget.id, name: budget.name };
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw conflict(`A budget named "${data.name}" already exists for fiscal year ${data.fiscalYear}.`);
    }
    throw e;
  }
}

export async function updateBudget(actor: Actor, budgetId: string, input: BudgetInput): Promise<{ id: string; name: string }> {
  assertCan(actor, "budgets.manage");
  const parsed = budgetSchema.safeParse(input);
  if (!parsed.success) throw validation(parsed.error.issues[0].message);
  const data = parsed.data;

  try {
    return await withCompany(actor.companyId, async (tx) => {
      const existing = await tx.budget.findFirst({
        where: { id: budgetId, companyId: actor.companyId },
      });
      if (!existing) throw notFound("Budget not found.");

      if (data.classId) {
        const cls = await tx.class.findFirst({ where: { id: data.classId, companyId: actor.companyId } });
        if (!cls) throw notFound("Tracking class not found.");
      }
      if (data.locationId) {
        const loc = await tx.location.findFirst({ where: { id: data.locationId, companyId: actor.companyId } });
        if (!loc) throw notFound("Tracking location not found.");
      }

      const accountIds = [...new Set(data.lines.map((l) => l.accountId))];
      if (accountIds.length > 0) {
        const accounts = await tx.account.findMany({
          where: { id: { in: accountIds }, companyId: actor.companyId },
          include: { accountType: true },
        });
        const byId = new Map(accounts.map((a) => [a.id, a]));
        for (const id of accountIds) {
          const acc = byId.get(id);
          if (!acc) throw validation(`Account ${id} not found in this company.`);
          if (acc.accountType.class !== "INCOME" && acc.accountType.class !== "EXPENSE") {
            throw validation(`Account ${acc.code} ${acc.name} is not a Profit & Loss account.`);
          }
        }
      }

      const updated = await tx.budget.update({
        where: { id: budgetId },
        data: {
          name: data.name,
          fiscalYear: data.fiscalYear,
          classId: data.classId || null,
          locationId: data.locationId || null,
        },
      });

      // Replace lines
      await tx.budgetLine.deleteMany({
        where: { budgetId, companyId: actor.companyId },
      });

      if (data.lines.length > 0) {
        await tx.budgetLine.createMany({
          data: data.lines.map((l) => ({
            companyId: actor.companyId,
            budgetId,
            accountId: l.accountId,
            month: l.month,
            amount: parseAmount(l.amount, { maxDecimals: 4, label: "Budget amount" }),
          })),
        });
      }

      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "budget.update",
        entityType: "budget",
        entityId: budgetId,
        summary: `Updated budget "${data.name}" for fiscal year ${data.fiscalYear}`,
        oldValue: { name: existing.name, fiscalYear: existing.fiscalYear },
        newValue: { name: data.name, fiscalYear: data.fiscalYear, linesCount: data.lines.length },
      });

      return { id: updated.id, name: updated.name };
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw conflict(`A budget named "${data.name}" already exists for fiscal year ${data.fiscalYear}.`);
    }
    throw e;
  }
}

export async function deleteBudget(actor: Actor, budgetId: string): Promise<void> {
  assertCan(actor, "budgets.manage");
  await withCompany(actor.companyId, async (tx) => {
    const budget = await tx.budget.findFirst({
      where: { id: budgetId, companyId: actor.companyId },
    });
    if (!budget) throw notFound("Budget not found.");

    await tx.budget.delete({ where: { id: budgetId } });

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "budget.delete",
      entityType: "budget",
      entityId: budgetId,
      summary: `Deleted budget "${budget.name}" (fiscal year ${budget.fiscalYear})`,
      oldValue: { name: budget.name, fiscalYear: budget.fiscalYear },
    });
  });
}

export interface BudgetDetail {
  id: string;
  name: string;
  fiscalYear: number;
  classId: string | null;
  className: string | null;
  locationId: string | null;
  locationName: string | null;
  createdAt: string;
  updatedAt: string;
  lines: {
    accountId: string;
    accountCode: string;
    accountName: string;
    accountClass: string;
    month: number;
    amount: string;
  }[];
}

export async function getBudget(actor: Actor, budgetId: string): Promise<BudgetDetail> {
  assertCan(actor, "budgets.view");
  return withCompany(actor.companyId, async (tx) => {
    const budget = await tx.budget.findFirst({
      where: { id: budgetId, companyId: actor.companyId },
      include: {
        class: { select: { id: true, name: true } },
        location: { select: { id: true, name: true } },
        lines: {
          include: {
            account: {
              select: {
                id: true,
                code: true,
                name: true,
                accountType: { select: { class: true } },
              },
            },
          },
          orderBy: [{ month: "asc" }],
        },
      },
    });
    if (!budget) throw notFound("Budget not found.");

    return {
      id: budget.id,
      name: budget.name,
      fiscalYear: budget.fiscalYear,
      classId: budget.classId,
      className: budget.class?.name ?? null,
      locationId: budget.locationId,
      locationName: budget.location?.name ?? null,
      createdAt: budget.createdAt.toISOString(),
      updatedAt: budget.updatedAt.toISOString(),
      lines: budget.lines.map((l) => ({
        accountId: l.accountId,
        accountCode: l.account.code,
        accountName: l.account.name,
        accountClass: l.account.accountType.class,
        month: l.month,
        amount: l.amount.toFixed(2),
      })),
    };
  });
}

export interface BudgetListItem {
  id: string;
  name: string;
  fiscalYear: number;
  classId: string | null;
  className: string | null;
  locationId: string | null;
  locationName: string | null;
  totalIncome: string;
  totalExpenses: string;
  netBudget: string;
}

export async function listBudgets(actor: Actor): Promise<BudgetListItem[]> {
  assertCan(actor, "budgets.view");
  return withCompany(actor.companyId, async (tx) => {
    const budgets = await tx.budget.findMany({
      where: { companyId: actor.companyId },
      include: {
        class: { select: { name: true } },
        location: { select: { name: true } },
        lines: {
          include: {
            account: { select: { accountType: { select: { class: true } } } },
          },
        },
      },
      orderBy: [{ fiscalYear: "desc" }, { name: "asc" }],
    });

    return budgets.map((b) => {
      let income = ZERO;
      let expenses = ZERO;
      for (const l of b.lines) {
        if (l.account.accountType.class === "INCOME") {
          income = income.plus(l.amount);
        } else if (l.account.accountType.class === "EXPENSE") {
          expenses = expenses.plus(l.amount);
        }
      }
      return {
        id: b.id,
        name: b.name,
        fiscalYear: b.fiscalYear,
        classId: b.classId,
        className: b.class?.name ?? null,
        locationId: b.locationId,
        locationName: b.location?.name ?? null,
        totalIncome: income.toFixed(2),
        totalExpenses: expenses.toFixed(2),
        netBudget: income.minus(expenses).toFixed(2),
      };
    });
  });
}

export async function copyFromActuals(
  actor: Actor,
  opts: { sourceFiscalYear: number; classId?: string | null; locationId?: string | null },
): Promise<{ accountId: string; month: number; amount: string }[]> {
  assertCan(actor, "budgets.manage");
  return withCompany(actor.companyId, async (tx) => {
    const company = await tx.company.findUniqueOrThrow({
      where: { id: actor.companyId },
      select: { fiscalYearStartMonth: true },
    });

    const results: { accountId: string; month: number; amount: string }[] = [];

    for (let m = 1; m <= 12; m++) {
      const range = fiscalMonthRange(opts.sourceFiscalYear, company.fiscalYearStartMonth, m);

      // Query actual ledger entries in this month
      const lines = await tx.journalLine.findMany({
        where: {
          companyId: actor.companyId,
          entryDate: { gte: new Date(`${range.from}T00:00:00Z`), lte: new Date(`${range.to}T00:00:00Z`) },
          account: { accountType: { class: { in: ["INCOME", "EXPENSE"] } } },
          ...(opts.classId ? { classId: opts.classId } : {}),
          ...(opts.locationId ? { locationId: opts.locationId } : {}),
        },
        select: {
          accountId: true,
          homeDebit: true,
          homeCredit: true,
          account: { select: { accountType: { select: { class: true } } } },
        },
      });

      const monthSums = new Map<string, Decimal>();
      for (const l of lines) {
        const isIncome = l.account.accountType.class === "INCOME";
        const net = isIncome ? l.homeCredit.minus(l.homeDebit) : l.homeDebit.minus(l.homeCredit);
        monthSums.set(l.accountId, (monthSums.get(l.accountId) ?? ZERO).plus(net));
      }

      for (const [accountId, amount] of monthSums) {
        if (!amount.isZero()) {
          results.push({ accountId, month: m, amount: amount.toFixed(2) });
        }
      }
    }

    return results;
  });
}
