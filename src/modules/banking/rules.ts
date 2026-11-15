import { z } from "zod";
import type { BankRuleAction } from "@/generated/prisma/client";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { Decimal, parseAmount, sum } from "@/ledger/money";
import { writeAudit } from "@/modules/audit/service";
import { firstIssue } from "@/modules/auth/service";
import { loadStatementAccount } from "./common";
import { toISODate } from "@/ledger/dates";
import { allocateSplit, findRule, type RuleCondition, type RuleShape } from "./rule-engine";
import { addDepositFromTxnTx, addExpenseFromTxnTx, addTransferFromTxnTx } from "./transactions";

const conditionSchema = z.object({
  field: z.enum(["DESCRIPTION", "REFERENCE", "AMOUNT"]),
  op: z.enum(["CONTAINS", "NOT_CONTAINS", "EQUALS", "STARTS_WITH", "ENDS_WITH", "GT", "LT", "BETWEEN"]),
  value: z.string().trim().min(1, "Enter a value for every condition").max(200),
  value2: z.string().trim().max(200).nullish(),
}).superRefine((c, ctx) => {
  const text = c.field !== "AMOUNT";
  const textOps = ["CONTAINS", "NOT_CONTAINS", "EQUALS", "STARTS_WITH", "ENDS_WITH"];
  if (text && !textOps.includes(c.op)) ctx.addIssue({ code: "custom", message: "Text conditions use contains, equals, starts with or ends with" });
  if (!text && !["EQUALS", "GT", "LT", "BETWEEN"].includes(c.op)) ctx.addIssue({ code: "custom", message: "Amount conditions use equals, greater than, less than or between" });
  if (!text) {
    if (!/^\d+(\.\d+)?$/.test(c.value.replace(/,/g, ""))) ctx.addIssue({ code: "custom", message: "Enter the amount as a number" });
    if (c.op === "BETWEEN" && !/^\d+(\.\d+)?$/.test((c.value2 ?? "").replace(/,/g, ""))) ctx.addIssue({ code: "custom", message: "Enter both amounts for “between”" });
  }
});

const ruleSchema = z.object({
  name: z.string().trim().min(1, "Enter a rule name").max(100),
  priority: z.number().int().min(1).max(100000).optional(),
  isActive: z.boolean().default(true),
  direction: z.enum(["MONEY_IN", "MONEY_OUT", "ANY"]),
  accountId: z.uuid().nullish(),
  matchAll: z.boolean().default(true),
  conditions: z.array(conditionSchema).min(1, "Add at least one condition").max(10),
  action: z.enum(["EXPENSE", "DEPOSIT", "TRANSFER"]),
  autoAdd: z.boolean().default(false),
  vendorId: z.uuid().nullish(),
  transferAccountId: z.uuid().nullish(),
  memo: z.string().trim().max(1000).nullish(),
  lines: z.array(z.object({ accountId: z.uuid("Choose an account on every line"), percent: z.string().trim(), description: z.string().trim().max(1000).nullish() })).max(50).default([]),
});
export type RuleInput = z.input<typeof ruleSchema>;

function parse(input: RuleInput) {
  const p = ruleSchema.safeParse(input);
  if (!p.success) throw validation(firstIssue(p.error));
  return p.data;
}

async function validateRule(tx: Tx, actor: Actor, d: ReturnType<typeof parse>) {
  if (d.action === "EXPENSE" && d.direction !== "MONEY_OUT") throw validation("An expense rule applies to money going out.");
  if (d.action === "DEPOSIT" && d.direction !== "MONEY_IN") throw validation("A deposit rule applies to money coming in.");
  if (d.accountId) await loadStatementAccount(tx, actor.companyId, d.accountId);

  if (d.action === "TRANSFER") {
    if (!d.transferAccountId) throw validation("Choose the other account of the transfer.");
    await loadStatementAccount(tx, actor.companyId, d.transferAccountId);
    if (d.transferAccountId === d.accountId) throw validation("The transfer account must differ from the bank account the rule applies to.");
    return { percents: [] as Decimal[] };
  }
  if (d.lines.length === 0) throw validation("Add at least one category line.");
  const percents = d.lines.map((l, i) => {
    const p = parseAmount(l.percent, { maxDecimals: 4, label: `Line ${i + 1} percentage` });
    if (p.isZero() || p.greaterThan(100)) throw validation(`Line ${i + 1}: the percentage must be between 0 and 100.`);
    return p;
  });
  if (!sum(percents).equals(100)) throw validation(`The percentages add up to ${sum(percents).toFixed()}, not 100.`);
  const accounts = await tx.account.findMany({ where: { companyId: actor.companyId, id: { in: d.lines.map((l) => l.accountId) } } });
  d.lines.forEach((l, i) => {
    const a = accounts.find((x) => x.id === l.accountId);
    if (!a) throw validation(`Line ${i + 1}: account not found.`);
    if (!a.isActive) throw validation(`Line ${i + 1}: account ${a.code} ${a.name} is inactive.`);
    if (a.accountTypeCode === "ACCOUNTS_RECEIVABLE" || a.accountTypeCode === "ACCOUNTS_PAYABLE") throw validation(`Line ${i + 1}: rules cannot post to Accounts Receivable or Payable.`);
    if (a.systemRole === "UNDEPOSITED_FUNDS") throw validation(`Line ${i + 1}: rules cannot post to Undeposited Funds.`);
  });
  if (d.vendorId && d.action === "EXPENSE") {
    const v = await tx.vendor.findFirst({ where: { id: d.vendorId, companyId: actor.companyId } });
    if (!v) throw validation("Vendor not found.");
  }
  return { percents };
}

const rulePayload = (d: ReturnType<typeof parse>) => ({
  name: d.name, isActive: d.isActive, direction: d.direction, accountId: d.accountId ?? null, matchAll: d.matchAll,
  action: d.action as BankRuleAction, autoAdd: d.autoAdd, vendorId: d.action === "EXPENSE" ? (d.vendorId ?? null) : null,
  transferAccountId: d.action === "TRANSFER" ? d.transferAccountId! : null, memo: d.memo ?? null,
});

async function writeChildren(tx: Tx, companyId: string, ruleId: string, d: ReturnType<typeof parse>) {
  await tx.bankRuleCondition.deleteMany({ where: { companyId, ruleId } });
  await tx.bankRuleLine.deleteMany({ where: { companyId, ruleId } });
  await tx.bankRuleCondition.createMany({ data: d.conditions.map((c) => ({ companyId, ruleId, field: c.field, op: c.op, value: c.value, value2: c.value2 ?? null })) });
  if (d.action !== "TRANSFER") {
    await tx.bankRuleLine.createMany({ data: d.lines.map((l, i) => ({ companyId, ruleId, lineNo: i + 1, accountId: l.accountId, percent: new Decimal(l.percent.replace(/,/g, "")), description: l.description ?? null })) });
  }
}

export async function createRule(actor: Actor, input: RuleInput) {
  assertCan(actor, "banking.rules");
  const d = parse(input);
  try {
    return await withCompany(actor.companyId, async (tx) => {
      await validateRule(tx, actor, d);
      const max = await tx.bankRule.aggregate({ where: { companyId: actor.companyId }, _max: { priority: true } });
      const rule = await tx.bankRule.create({ data: { companyId: actor.companyId, priority: d.priority ?? (max._max.priority ?? 0) + 1, ...rulePayload(d) } });
      await writeChildren(tx, actor.companyId, rule.id, d);
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "bank_rule.create", entityType: "bank_rule", entityId: rule.id,
        summary: `Created bank rule “${rule.name}”${d.autoAdd ? " (auto-add)" : ""}`, newValue: { ...rulePayload(d), conditions: d.conditions, lines: d.lines },
      });
      return { id: rule.id };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A rule named “${d.name}” already exists.`);
    throw e;
  }
}

export async function updateRule(actor: Actor, id: string, input: RuleInput) {
  assertCan(actor, "banking.rules");
  const d = parse(input);
  try {
    return await withCompany(actor.companyId, async (tx) => {
      const old = await tx.bankRule.findFirst({ where: { id, companyId: actor.companyId } });
      if (!old) throw notFound("Rule not found.");
      await validateRule(tx, actor, d);
      await tx.bankRule.update({ where: { id }, data: { ...(d.priority ? { priority: d.priority } : {}), ...rulePayload(d) } });
      await writeChildren(tx, actor.companyId, id, d);
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "bank_rule.update", entityType: "bank_rule", entityId: id,
        summary: `Changed bank rule “${d.name}”${d.autoAdd !== old.autoAdd ? (d.autoAdd ? ": auto-add switched ON" : ": auto-add switched OFF") : ""}`,
        oldValue: { name: old.name, autoAdd: old.autoAdd, isActive: old.isActive }, newValue: { ...rulePayload(d), conditions: d.conditions, lines: d.lines },
      });
      return { id };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A rule named “${d.name}” already exists.`);
    throw e;
  }
}

/** A rule that has been used stays (it explains past entries): it can only be switched off. */
export async function deleteRule(actor: Actor, id: string) {
  assertCan(actor, "banking.rules");
  return withCompany(actor.companyId, async (tx) => {
    const rule = await tx.bankRule.findFirst({ where: { id, companyId: actor.companyId } });
    if (!rule) throw notFound("Rule not found.");
    const used = await tx.bankTransaction.count({ where: { companyId: actor.companyId, OR: [{ appliedRuleId: id }, { suggestedRuleId: id }] } });
    if (used > 0) {
      await tx.bankRule.update({ where: { id }, data: { isActive: false } });
      await writeAudit(tx, { companyId: actor.companyId, userId: actor.userId, action: "bank_rule.deactivate", entityType: "bank_rule", entityId: id, summary: `Switched off bank rule “${rule.name}” (it has been used, so it is kept)` });
      return { deleted: false };
    }
    await tx.bankRule.delete({ where: { id } });
    await writeAudit(tx, { companyId: actor.companyId, userId: actor.userId, action: "bank_rule.delete", entityType: "bank_rule", entityId: id, summary: `Deleted bank rule “${rule.name}”` });
    return { deleted: true };
  });
}

export async function listRules(actor: Actor) {
  assertCan(actor, "banking.rules");
  return withCompany(actor.companyId, async (tx) => {
    const rules = await tx.bankRule.findMany({
      where: { companyId: actor.companyId }, orderBy: [{ priority: "asc" }, { name: "asc" }],
      include: { conditions: true, account: { select: { code: true, name: true } }, transferAccount: { select: { code: true, name: true } }, _count: { select: { appliedTo: true } } },
    });
    return rules.map((r) => ({
      id: r.id, name: r.name, priority: r.priority, isActive: r.isActive, direction: r.direction, action: r.action, autoAdd: r.autoAdd,
      account: r.account ? `${r.account.code} ${r.account.name}` : "All bank accounts", conditions: r.conditions.length, used: r._count.appliedTo,
    }));
  });
}

export async function getRule(actor: Actor, id: string) {
  assertCan(actor, "banking.rules");
  if (!z.uuid().safeParse(id).success) throw notFound("Rule not found.");
  return withCompany(actor.companyId, async (tx) => {
    const r = await tx.bankRule.findFirst({ where: { id, companyId: actor.companyId }, include: { conditions: true, lines: { orderBy: { lineNo: "asc" } } } });
    if (!r) throw notFound("Rule not found.");
    return {
      id: r.id, name: r.name, priority: r.priority, isActive: r.isActive, direction: r.direction, accountId: r.accountId, matchAll: r.matchAll,
      action: r.action, autoAdd: r.autoAdd, vendorId: r.vendorId, transferAccountId: r.transferAccountId, memo: r.memo,
      conditions: r.conditions.map((c) => ({ field: c.field, op: c.op, value: c.value, value2: c.value2 ?? "" })),
      lines: r.lines.map((l) => ({ accountId: l.accountId, percent: l.percent.toFixed(), description: l.description ?? "" })),
    };
  });
}

// ───────────────────────── Applying rules to the feed ─────────────────────────

type Loaded = Awaited<ReturnType<typeof loadActiveRules>>[number];

async function loadActiveRules(tx: Tx, companyId: string) {
  const rules = await tx.bankRule.findMany({ where: { companyId, isActive: true }, include: { conditions: true, lines: { orderBy: { lineNo: "asc" } } } });
  return rules.map((r) => ({ ...r, conditions: r.conditions as RuleCondition[] }));
}

/** What a rule would do with one bank line: the lines of the document, ready for the add services. */
export function buildRuleAddition(rule: Loaded, amount: Decimal) {
  const abs = amount.abs();
  const shares = allocateSplit(abs, rule.lines.map((l) => l.percent));
  return {
    lines: rule.lines.map((l, i) => ({ accountId: l.accountId, description: l.description ?? undefined, amount: shares[i].toFixed(2) })),
  };
}

export interface RuleRunResult { suggested: number; added: number; failed: { description: string; reason: string }[] }

/**
 * Run the active rules over bank lines still in review. A matching rule becomes a suggestion; a rule with
 * "auto-add" also creates the document — inside a savepoint, so a line that cannot be added (closed period,
 * inactive account, …) stays in review with the reason, and nothing else is affected.
 */
export async function applyRulesTx(tx: Tx, actor: Actor, where: { accountId?: string; batchId?: string }): Promise<RuleRunResult> {
  const result: RuleRunResult = { suggested: 0, added: 0, failed: [] };
  const rules = await loadActiveRules(tx, actor.companyId);
  if (rules.length === 0) return result;
  const pending = await tx.bankTransaction.findMany({
    where: { companyId: actor.companyId, status: "PENDING", ...(where.accountId ? { accountId: where.accountId } : {}), ...(where.batchId ? { batchId: where.batchId } : {}) },
    orderBy: [{ txnDate: "asc" }, { externalId: "asc" }],
  });
  for (const t of pending) {
    const rule = findRule(rules, t);
    if (!rule) {
      if (t.suggestedRuleId) await tx.bankTransaction.update({ where: { id: t.id }, data: { suggestedRuleId: null } });
      continue;
    }
    await tx.bankTransaction.update({ where: { id: t.id }, data: { suggestedRuleId: rule.id } });
    result.suggested++;
    if (!rule.autoAdd) continue;
    const sp = `rule_${t.id.replace(/-/g, "")}`;
    await tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
    try {
      if (rule.action === "EXPENSE") {
        assertCan(actor, "purchases.manage");
        await addExpenseFromTxnTx(tx, actor, { bankTransactionId: t.id, vendorId: rule.vendorId, memo: rule.memo ?? undefined, ...buildRuleAddition(rule, t.amount) }, rule.id);
      } else if (rule.action === "DEPOSIT") {
        await addDepositFromTxnTx(tx, actor, { bankTransactionId: t.id, memo: rule.memo ?? undefined, otherLines: buildRuleAddition(rule, t.amount).lines }, rule.id);
      } else {
        await addTransferFromTxnTx(tx, actor, { bankTransactionId: t.id, otherAccountId: rule.transferAccountId!, memo: rule.memo ?? undefined }, rule.id);
      }
      await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
      result.added++;
    } catch (e) {
      await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
      await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
      const reason = e instanceof Error ? e.message : String(e);
      if (!(e instanceof Error)) throw e;
      result.failed.push({ description: `${toISODate(t.txnDate)} ${t.description}`, reason });
    }
  }
  return result;
}

/** On demand: run the rules over everything in review (all accounts, or one). */
export async function applyRules(actor: Actor, accountId?: string) {
  assertCan(actor, "banking.manage");
  return withCompany(actor.companyId, async (tx) => {
    if (accountId) await loadStatementAccount(tx, actor.companyId, accountId, { allowInactive: true });
    const r = await applyRulesTx(tx, actor, { accountId });
    if (r.added || r.suggested) {
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "bank_rule.apply", entityType: "bank_rule", entityId: accountId ?? actor.companyId,
        summary: `Ran bank rules: ${r.suggested} line(s) matched, ${r.added} added automatically, ${r.failed.length} could not be added`,
      });
    }
    return r;
  });
}

export type { RuleShape };
