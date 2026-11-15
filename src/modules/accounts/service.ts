import { z } from "zod";
import { prisma, withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import type { TemplateAccount } from "@/localisation";
import { firstIssue } from "@/modules/auth/service";
import { diff, writeAudit } from "@/modules/audit/service";

/**
 * Chart of Accounts (CLAUDE.md section D).
 *
 * Rules enforced here (and, where possible, again in the database):
 *  - the account type always follows from the detail type;
 *  - every account carries its presentation mapping (D2);
 *  - a sub-account must sit under a parent of the same type, same company;
 *  - system accounts cannot be deactivated, re-typed or deleted (D3);
 *  - accounts are never deleted — they are made inactive (D4, QBO behaviour).
 */

const CASHFLOW = ["OPERATING", "INVESTING", "FINANCING", "CASH_EQUIVALENT"] as const;

const accountInput = z.object({
  code: z.string().trim().min(1, "Account code is required").max(20),
  name: z.string().trim().min(1, "Account name is required").max(120),
  description: z.string().trim().max(500).nullish(),
  detailTypeCode: z.string().min(1, "Detail type is required"),
  parentId: z.uuid().nullish(),
  currency: z.string().length(3).toUpperCase().optional(),
  // Presentation mapping: omitted values fall back to the detail type's defaults.
  lineItemCode: z.string().optional(),
  isCurrent: z.boolean().nullish(),
  expenseNatureCode: z.string().nullish(),
  cashflowClass: z.enum(CASHFLOW).optional(),
  isContra: z.boolean().optional(),
});

export type AccountInput = z.input<typeof accountInput>;

interface ResolvedMapping {
  accountTypeCode: string;
  detailTypeCode: string;
  lineItemCode: string;
  isCurrent: boolean | null;
  expenseNatureCode: string | null;
  cashflowClass: (typeof CASHFLOW)[number];
  isContra: boolean;
}

/** Work out, and validate, the type and presentation mapping of an account. */
async function resolveMapping(
  tx: Tx,
  input: Pick<
    z.output<typeof accountInput>,
    "detailTypeCode" | "lineItemCode" | "isCurrent" | "expenseNatureCode" | "cashflowClass" | "isContra"
  >,
): Promise<ResolvedMapping> {
  const detail = await tx.detailType.findUnique({
    where: { code: input.detailTypeCode },
    include: { accountType: true },
  });
  if (!detail) throw validation("Unknown detail type.");
  const accountClass = detail.accountType.class;
  const isBalanceSheet = accountClass === "ASSET" || accountClass === "LIABILITY" || accountClass === "EQUITY";

  const lineItemCode = input.lineItemCode ?? detail.defaultLineItemCode;
  const lineItem = await tx.statementLineItem.findUnique({ where: { code: lineItemCode } });
  if (!lineItem) throw validation("Unknown financial statement line item.");
  // A Balance Sheet account maps to a Statement of Financial Position line;
  // an income/expense account maps to a Profit or Loss / OCI line.
  if (isBalanceSheet !== (lineItem.statement === "SFP")) {
    throw validation(
      isBalanceSheet
        ? "A Balance Sheet account must be mapped to a Statement of Financial Position line item."
        : "An income or expense account must be mapped to a Profit or Loss / OCI line item.",
    );
  }

  // Current / non-current applies to assets and liabilities only (IAS 1).
  let isCurrent: boolean | null = null;
  if (accountClass === "ASSET" || accountClass === "LIABILITY") {
    isCurrent = input.isCurrent ?? detail.defaultIsCurrent;
    if (isCurrent === null) throw validation("Choose current or non-current for this account.");
  }

  // Expense nature applies to expense accounts only.
  let expenseNatureCode: string | null = null;
  if (accountClass === "EXPENSE") {
    expenseNatureCode =
      input.expenseNatureCode === undefined ? detail.defaultExpenseNatureCode : input.expenseNatureCode;
    if (!expenseNatureCode) throw validation("Choose an expense nature for this account.");
    const nature = await tx.expenseNature.findUnique({ where: { code: expenseNatureCode } });
    if (!nature) throw validation("Unknown expense nature.");
  }

  const cashflowClass = input.cashflowClass ?? detail.defaultCashflowClass;
  if (cashflowClass === "CASH_EQUIVALENT" && accountClass !== "ASSET") {
    throw validation("Only asset accounts can be classified as cash and cash equivalents.");
  }

  return {
    accountTypeCode: detail.accountTypeCode,
    detailTypeCode: detail.code,
    lineItemCode,
    isCurrent,
    expenseNatureCode,
    cashflowClass,
    isContra: input.isContra ?? detail.defaultIsContra,
  };
}

async function assertValidParent(
  tx: Tx,
  companyId: string,
  parentId: string,
  accountTypeCode: string,
  selfId?: string,
): Promise<void> {
  // Walk up from the proposed parent; it must exist in THIS company, share the
  // account type, and never lead back to the account itself (no cycles).
  let currentId: string | null = parentId;
  let first = true;
  for (let depth = 0; currentId; depth++) {
    if (currentId === selfId) throw validation("An account cannot be its own parent or sub-account.");
    if (depth > 20) throw validation("Sub-account nesting is too deep.");
    const p: { parentId: string | null; accountTypeCode: string; isActive: boolean } | null =
      await tx.account.findFirst({
        where: { id: currentId, companyId },
        select: { parentId: true, accountTypeCode: true, isActive: true },
      });
    if (!p) throw validation("Parent account not found in this company.");
    if (first) {
      if (p.accountTypeCode !== accountTypeCode) {
        throw validation("A sub-account must have the same account type as its parent.");
      }
      if (!p.isActive) throw validation("The parent account is inactive.");
      first = false;
    }
    currentId = p.parentId;
  }
}

/** An account that appears on any journal line can no longer change type or be deleted (D4). */
async function accountHasTransactions(tx: Tx, accountId: string): Promise<boolean> {
  return (await tx.journalLine.count({ where: { accountId }, take: 1 })) > 0;
}

export async function listAccounts(actor: Actor, opts: { includeInactive?: boolean } = {}) {
  assertCan(actor, "accounts.view");
  return withCompany(actor.companyId, (tx) =>
    tx.account.findMany({
      where: { companyId: actor.companyId, ...(opts.includeInactive ? {} : { isActive: true }) },
      include: { accountType: true, detailType: true, lineItem: true, expenseNature: true },
      orderBy: [{ code: "asc" }],
    }),
  );
}

export async function getAccount(actor: Actor, id: string) {
  assertCan(actor, "accounts.view");
  const account = await withCompany(actor.companyId, (tx) =>
    tx.account.findFirst({ where: { id, companyId: actor.companyId } }),
  );
  if (!account) throw notFound("Account not found.");
  return account;
}

export async function createAccount(actor: Actor, input: AccountInput) {
  assertCan(actor, "accounts.manage");
  const parsed = accountInput.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parsed.data;
  try {
    return await withCompany(actor.companyId, async (tx) => {
      const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId } });
      const mapping = await resolveMapping(tx, data);
      if (data.parentId) await assertValidParent(tx, actor.companyId, data.parentId, mapping.accountTypeCode);
      const account = await tx.account.create({
        data: {
          companyId: actor.companyId,
          code: data.code,
          name: data.name,
          description: data.description || null,
          parentId: data.parentId ?? null,
          currency: data.currency ?? company.homeCurrency,
          ...mapping,
        },
      });
      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "account.create",
        entityType: "account",
        entityId: account.id,
        summary: `Created account ${account.code} ${account.name}`,
        newValue: account,
      });
      return account;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`Account code ${data.code} is already in use.`);
    throw e;
  }
}

export async function updateAccount(actor: Actor, id: string, input: AccountInput) {
  assertCan(actor, "accounts.manage");
  const parsed = accountInput.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parsed.data;
  try {
    return await withCompany(actor.companyId, async (tx) => {
      const before = await tx.account.findFirst({ where: { id, companyId: actor.companyId } });
      if (!before) throw notFound("Account not found.");
      const mapping = await resolveMapping(tx, data);

      if (before.systemRole && mapping.detailTypeCode !== before.detailTypeCode) {
        throw validation("The type of a system account cannot be changed.");
      }
      if (mapping.accountTypeCode !== before.accountTypeCode) {
        if (await accountHasTransactions(tx, id)) {
          throw validation("The account type cannot be changed once the account has transactions.");
        }
        const childCount = await tx.account.count({ where: { companyId: actor.companyId, parentId: id } });
        if (childCount > 0) throw validation("Move the sub-accounts first: they must share the parent's type.");
      }
      if (data.parentId) {
        await assertValidParent(tx, actor.companyId, data.parentId, mapping.accountTypeCode, id);
      }

      const after = await tx.account.update({
        where: { id },
        data: {
          code: data.code,
          name: data.name,
          description: data.description || null,
          parentId: data.parentId ?? null,
          ...(data.currency ? { currency: data.currency } : {}),
          ...mapping,
        },
      });
      const d = diff(before, after);
      delete d.oldValue.updatedAt;
      delete d.newValue.updatedAt;
      if (Object.keys(d.newValue).length > 0) {
        await writeAudit(tx, {
          companyId: actor.companyId,
          userId: actor.userId,
          action: "account.update",
          entityType: "account",
          entityId: id,
          summary: `Edited account ${after.code} ${after.name}`,
          oldValue: d.oldValue,
          newValue: d.newValue,
        });
      }
      return after;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`Account code ${data.code} is already in use.`);
    throw e;
  }
}

/** Make an account inactive (QBO "delete") or active again. Never a hard delete. */
export async function setAccountActive(actor: Actor, id: string, isActive: boolean) {
  assertCan(actor, "accounts.manage");
  return withCompany(actor.companyId, async (tx) => {
    const before = await tx.account.findFirst({ where: { id, companyId: actor.companyId } });
    if (!before) throw notFound("Account not found.");
    if (before.isActive === isActive) return before;
    if (!isActive) {
      if (before.systemRole) throw validation("System accounts cannot be made inactive.");
      const activeChildren = await tx.account.count({
        where: { companyId: actor.companyId, parentId: id, isActive: true },
      });
      if (activeChildren > 0) throw validation("Make the sub-accounts inactive first.");
    } else if (before.parentId) {
      const parent = await tx.account.findFirst({ where: { id: before.parentId, companyId: actor.companyId } });
      if (parent && !parent.isActive) throw validation("Make the parent account active first.");
    }
    const after = await tx.account.update({ where: { id }, data: { isActive } });
    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: isActive ? "account.activate" : "account.deactivate",
      entityType: "account",
      entityId: id,
      summary: `${isActive ? "Reactivated" : "Made inactive"} account ${after.code} ${after.name}`,
      oldValue: { isActive: before.isActive },
      newValue: { isActive },
    });
    return after;
  });
}

/**
 * Create accounts from a localisation template (new company, or a feature
 * being switched ON). Accounts whose system role already exists are skipped;
 * if a code is already taken the next free code is used.
 * The transaction must already be scoped to the company.
 */
export async function createAccountsFromTemplate(
  tx: Tx,
  companyId: string,
  currency: string,
  template: TemplateAccount[],
): Promise<{ id: string; code: string; name: string }[]> {
  const existing = await tx.account.findMany({
    where: { companyId },
    select: { code: true, systemRole: true },
  });
  const usedCodes = new Set(existing.map((a) => a.code));
  const usedRoles = new Set(existing.map((a) => a.systemRole).filter(Boolean));
  const created: { id: string; code: string; name: string }[] = [];

  for (const t of template) {
    if (t.systemRole && usedRoles.has(t.systemRole)) continue;
    let code = t.code;
    while (usedCodes.has(code)) {
      const n = Number(code);
      code = Number.isInteger(n) ? String(n + 1) : `${code}-1`;
    }
    const mapping = await resolveMapping(tx, { detailTypeCode: t.detailType });
    const account = await tx.account.create({
      data: { companyId, code, name: t.name, currency, systemRole: t.systemRole ?? null, ...mapping },
      select: { id: true, code: true, name: true },
    });
    usedCodes.add(code);
    if (t.systemRole) usedRoles.add(t.systemRole);
    created.push(account);
  }
  return created;
}

/** Reference data for account forms (global tables, not company data). */
export async function getAccountReferenceData() {
  const accountTypes = await prisma.accountType.findMany({ orderBy: { sortOrder: "asc" } });
  const detailTypes = await prisma.detailType.findMany({ orderBy: { sortOrder: "asc" } });
  const lineItems = await prisma.statementLineItem.findMany({ orderBy: { sortOrder: "asc" } });
  const expenseNatures = await prisma.expenseNature.findMany({ orderBy: { sortOrder: "asc" } });
  return { accountTypes, detailTypes, lineItems, expenseNatures };
}
