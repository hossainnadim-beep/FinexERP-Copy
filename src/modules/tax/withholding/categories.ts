import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseAmount } from "@/ledger/money";
import { parseISODate } from "@/ledger/dates";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import { taxFeatureIsOn } from "../common";

/**
 * Withholding categories and their effective-dated rates (CLAUDE.md L3, L4).
 * No category or rate is built in: the admin enters them. Categories are never
 * deleted, only deactivated.
 */

const FEATURE = { VDS: "VDS", TDS: "WITHHOLDING" } as const;
const FEATURE_NAME = { VDS: "VAT Deducted at Source (VDS)", TDS: "Income tax withholding (TDS / AIT)" } as const;

const categorySchema = z.object({
  kind: z.enum(["VDS", "TDS"]),
  name: z.string().trim().min(1, "Name is required").max(120),
  base: z.enum(["VAT_AMOUNT", "NET_VALUE", "GROSS_PAYMENT"]),
  legalRef: z.string().trim().max(200).nullish().transform((v) => (v ? v : null)),
});
export type WithholdingCategoryInput = z.input<typeof categorySchema>;

const rateSchema = z.object({
  /** Percentage points of the base (15 = 15%). */
  rate: z.string().trim().min(1, "Enter a rate"),
  rateNoReturn: z.string().trim().optional(),
  threshold: z.string().trim().optional(),
  effectiveFrom: z.string(),
  effectiveTo: z.string().trim().optional(),
  legalRef: z.string().trim().max(200).nullish().transform((v) => (v ? v : null)),
});
export type WithholdingRateInput = z.input<typeof rateSchema>;

async function requireFeature(tx: Tx, companyId: string, kind: "VDS" | "TDS") {
  if (!(await taxFeatureIsOn(tx, companyId, FEATURE[kind]))) throw validation(`Switch on ${FEATURE_NAME[kind]} in Tax features first.`);
}

export async function listWithholdingCategories(actor: Actor, opts: { includeInactive?: boolean; kind?: "VDS" | "TDS" } = {}) {
  assertCan(actor, "tax.view");
  return withCompany(actor.companyId, (tx) =>
    tx.withholdingCategory.findMany({
      where: { companyId: actor.companyId, ...(opts.includeInactive ? {} : { isActive: true }), ...(opts.kind ? { kind: opts.kind } : {}) },
      include: { rates: { orderBy: { effectiveFrom: "desc" } } },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
    }),
  );
}

export async function getWithholdingCategory(actor: Actor, id: string) {
  assertCan(actor, "tax.view");
  if (!z.uuid().safeParse(id).success) throw notFound("Category not found.");
  const row = await withCompany(actor.companyId, (tx) =>
    tx.withholdingCategory.findFirst({ where: { id, companyId: actor.companyId }, include: { rates: { orderBy: { effectiveFrom: "desc" } } } }),
  );
  if (!row) throw notFound("Category not found.");
  return row;
}

export async function createWithholdingCategory(actor: Actor, input: WithholdingCategoryInput) {
  assertCan(actor, "tax.manage");
  const parsed = categorySchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  try {
    return await withCompany(actor.companyId, async (tx) => {
      await requireFeature(tx, actor.companyId, parsed.data.kind);
      const row = await tx.withholdingCategory.create({ data: { companyId: actor.companyId, ...parsed.data } });
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "withholding_category.create", entityType: "withholding_category",
        entityId: row.id, summary: `Created ${row.kind} category ${row.name}`, newValue: row,
      });
      return row;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A ${parsed.data.kind} category "${parsed.data.name}" already exists.`);
    throw e;
  }
}

export async function updateWithholdingCategory(actor: Actor, id: string, input: Omit<WithholdingCategoryInput, "kind">) {
  assertCan(actor, "tax.manage");
  const parsed = categorySchema.omit({ kind: true }).safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  try {
    return await withCompany(actor.companyId, async (tx) => {
      const before = await tx.withholdingCategory.findFirst({ where: { id, companyId: actor.companyId } });
      if (!before) throw notFound("Category not found.");
      await requireFeature(tx, actor.companyId, before.kind);
      const used = await tx.withholding.count({ where: { companyId: actor.companyId, categoryId: id } });
      if (used > 0 && parsed.data.base !== before.base) {
        throw validation("This category has already been used on payments, so what its rate applies to cannot be changed. Create a new category instead.");
      }
      const after = await tx.withholdingCategory.update({ where: { id }, data: parsed.data });
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "withholding_category.update", entityType: "withholding_category",
        entityId: id, summary: `Edited ${after.kind} category ${after.name}`,
        oldValue: { name: before.name, base: before.base, legalRef: before.legalRef }, newValue: parsed.data,
      });
      return after;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A category "${parsed.data.name}" already exists.`);
    throw e;
  }
}

export async function setWithholdingCategoryActive(actor: Actor, id: string, isActive: boolean) {
  assertCan(actor, "tax.manage");
  return withCompany(actor.companyId, async (tx) => {
    const before = await tx.withholdingCategory.findFirst({ where: { id, companyId: actor.companyId } });
    if (!before) throw notFound("Category not found.");
    if (before.isActive === isActive) return before;
    const after = await tx.withholdingCategory.update({ where: { id }, data: { isActive } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: isActive ? "withholding_category.activate" : "withholding_category.deactivate",
      entityType: "withholding_category", entityId: id, summary: `${isActive ? "Activated" : "Deactivated"} ${before.kind} category ${before.name}`,
      oldValue: { isActive: before.isActive }, newValue: { isActive },
    });
    return after;
  });
}

function parseRate(input: z.output<typeof rateSchema>) {
  const pct = (v: string, label: string) => {
    const d = parseAmount(v, { maxDecimals: 8, label });
    if (d.greaterThan(100)) throw validation(`${label} cannot be more than 100.`);
    return d;
  };
  const rate = pct(input.rate, "Rate");
  const rateNoReturn = input.rateNoReturn ? pct(input.rateNoReturn, "Rate without proof of return") : null;
  const threshold = input.threshold ? parseAmount(input.threshold, { maxDecimals: 4, label: "Threshold" }) : null;
  const from = parseISODate(input.effectiveFrom, "start date");
  const to = input.effectiveTo ? parseISODate(input.effectiveTo, "end date") : null;
  if (to && to.getTime() < from.getTime()) throw validation("The end date cannot be before the start date.");
  return { rate, rateNoReturn, threshold, effectiveFrom: from, effectiveTo: to, legalRef: input.legalRef };
}

async function assertNoOverlap(tx: Tx, companyId: string, categoryId: string, data: ReturnType<typeof parseRate>, exceptId?: string) {
  const others = await tx.withholdingRate.findMany({ where: { companyId, categoryId, ...(exceptId ? { id: { not: exceptId } } : {}) } });
  const start = data.effectiveFrom.getTime();
  const end = data.effectiveTo ? data.effectiveTo.getTime() : Infinity;
  for (const o of others) {
    const os = o.effectiveFrom.getTime();
    const oe = o.effectiveTo ? o.effectiveTo.getTime() : Infinity;
    if (start <= oe && os <= end) {
      throw validation(`The dates overlap an existing rate (from ${o.effectiveFrom.toISOString().slice(0, 10)}). End that rate first.`);
    }
  }
}

export async function addWithholdingRate(actor: Actor, categoryId: string, input: WithholdingRateInput) {
  assertCan(actor, "tax.manage");
  const parsed = rateSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parseRate(parsed.data);
  return withCompany(actor.companyId, async (tx) => {
    const cat = await tx.withholdingCategory.findFirst({ where: { id: categoryId, companyId: actor.companyId } });
    if (!cat) throw notFound("Category not found.");
    await requireFeature(tx, actor.companyId, cat.kind);
    await assertNoOverlap(tx, actor.companyId, categoryId, data);
    const row = await tx.withholdingRate.create({ data: { companyId: actor.companyId, categoryId, ...data } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "withholding_rate.create", entityType: "withholding_rate", entityId: row.id,
      summary: `Added rate ${row.rate.toFixed()}% to ${cat.kind} category ${cat.name} from ${data.effectiveFrom.toISOString().slice(0, 10)}`,
      newValue: { category: cat.name, ...parsed.data },
    });
    return row;
  });
}

export async function updateWithholdingRate(actor: Actor, rateId: string, input: WithholdingRateInput) {
  assertCan(actor, "tax.manage");
  const parsed = rateSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parseRate(parsed.data);
  return withCompany(actor.companyId, async (tx) => {
    const before = await tx.withholdingRate.findFirst({ where: { id: rateId, companyId: actor.companyId }, include: { category: true } });
    if (!before) throw notFound("Rate not found.");
    await requireFeature(tx, actor.companyId, before.category.kind);
    await assertNoOverlap(tx, actor.companyId, before.categoryId, data, rateId);
    const after = await tx.withholdingRate.update({ where: { id: rateId }, data });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "withholding_rate.update", entityType: "withholding_rate", entityId: rateId,
      summary: `Edited rate of ${before.category.kind} category ${before.category.name}`,
      oldValue: { rate: before.rate.toFixed(), effectiveFrom: before.effectiveFrom, effectiveTo: before.effectiveTo }, newValue: parsed.data,
    });
    return after;
  });
}

/** Posted deductions keep their own snapshot of the rate, so removing a rate never changes history. */
export async function deleteWithholdingRate(actor: Actor, rateId: string) {
  assertCan(actor, "tax.manage");
  return withCompany(actor.companyId, async (tx) => {
    const before = await tx.withholdingRate.findFirst({ where: { id: rateId, companyId: actor.companyId }, include: { category: true } });
    if (!before) throw notFound("Rate not found.");
    await requireFeature(tx, actor.companyId, before.category.kind);
    await tx.withholdingRate.delete({ where: { id: rateId } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "withholding_rate.delete", entityType: "withholding_rate", entityId: rateId,
      summary: `Removed rate ${before.rate.toFixed()}% of ${before.category.kind} category ${before.category.name}`,
      oldValue: { rate: before.rate.toFixed(), effectiveFrom: before.effectiveFrom, effectiveTo: before.effectiveTo },
    });
  });
}
