import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseAmount } from "@/ledger/money";
import { parseISODate } from "@/ledger/dates";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import { taxFeatureIsOn } from "./common";

/**
 * Tax codes and their effective-dated rates (CLAUDE.md L2).
 * No rate is hard-coded anywhere: an admin enters every rate with the date it
 * starts to apply. A tax code is never deleted, only deactivated.
 */

const CODE_KINDS = ["STANDARD", "REDUCED", "SPECIFIC", "ZERO_RATED", "EXEMPT", "IMPORT"] as const;

const codeSchema = z.object({
  code: z.string().trim().min(1, "Code is required").max(20),
  name: z.string().trim().min(1, "Name is required").max(120),
  kind: z.enum(CODE_KINDS),
  scope: z.enum(["SALES", "PURCHASES", "BOTH"]),
  isRebatableDefault: z.boolean().default(true),
});
export type TaxCodeInput = z.input<typeof codeSchema>;

const rateSchema = z.object({
  component: z.enum(["VAT", "SD"]),
  basis: z.enum(["PERCENT", "FIXED_PER_UNIT"]),
  /** Percentage points (15 = 15%) or an amount per unit. */
  rate: z.string().trim().min(1, "Enter a rate"),
  effectiveFrom: z.string(),
  effectiveTo: z.string().trim().optional(),
  legalRef: z.string().trim().max(200).nullish().transform((v) => (v ? v : null)),
});
export type TaxRateInput = z.input<typeof rateSchema>;

async function requireVatOn(tx: Tx, companyId: string) {
  if (!(await taxFeatureIsOn(tx, companyId, "VAT"))) throw validation("Switch on VAT in Tax features first.");
}

const day = (v: string, label: string) => parseISODate(v, label);

export async function listTaxCodes(actor: Actor, opts: { includeInactive?: boolean } = {}) {
  assertCan(actor, "tax.view");
  return withCompany(actor.companyId, (tx) =>
    tx.taxCode.findMany({
      where: { companyId: actor.companyId, ...(opts.includeInactive ? {} : { isActive: true }) },
      include: { rates: { orderBy: [{ component: "asc" }, { effectiveFrom: "desc" }] } },
      orderBy: { code: "asc" },
    }),
  );
}

export async function getTaxCode(actor: Actor, id: string) {
  assertCan(actor, "tax.view");
  if (!z.uuid().safeParse(id).success) throw notFound("Tax code not found.");
  const row = await withCompany(actor.companyId, (tx) =>
    tx.taxCode.findFirst({
      where: { id, companyId: actor.companyId },
      include: { rates: { orderBy: [{ component: "asc" }, { effectiveFrom: "desc" }] } },
    }),
  );
  if (!row) throw notFound("Tax code not found.");
  return row;
}

export async function createTaxCode(actor: Actor, input: TaxCodeInput) {
  assertCan(actor, "tax.manage");
  const parsed = codeSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  try {
    return await withCompany(actor.companyId, async (tx) => {
      await requireVatOn(tx, actor.companyId);
      const row = await tx.taxCode.create({ data: { companyId: actor.companyId, ...parsed.data } });
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "tax_code.create", entityType: "tax_code",
        entityId: row.id, summary: `Created tax code ${row.code} ${row.name}`, newValue: row,
      });
      return row;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A tax code "${parsed.data.code}" already exists.`);
    throw e;
  }
}

export async function updateTaxCode(actor: Actor, id: string, input: TaxCodeInput) {
  assertCan(actor, "tax.manage");
  const parsed = codeSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  try {
    return await withCompany(actor.companyId, async (tx) => {
      await requireVatOn(tx, actor.companyId);
      const before = await tx.taxCode.findFirst({ where: { id, companyId: actor.companyId }, include: { _count: { select: { rates: true } } } });
      if (!before) throw notFound("Tax code not found.");
      if ((parsed.data.kind === "ZERO_RATED" || parsed.data.kind === "EXEMPT") && before._count.rates > 0) {
        throw validation("Remove the rates of this tax code before making it zero-rated or exempt.");
      }
      const after = await tx.taxCode.update({ where: { id }, data: parsed.data });
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "tax_code.update", entityType: "tax_code",
        entityId: id, summary: `Edited tax code ${after.code}`,
        oldValue: { code: before.code, name: before.name, kind: before.kind, scope: before.scope, isRebatableDefault: before.isRebatableDefault },
        newValue: parsed.data,
      });
      return after;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A tax code "${parsed.data.code}" already exists.`);
    throw e;
  }
}

export async function setTaxCodeActive(actor: Actor, id: string, isActive: boolean) {
  assertCan(actor, "tax.manage");
  return withCompany(actor.companyId, async (tx) => {
    const before = await tx.taxCode.findFirst({ where: { id, companyId: actor.companyId } });
    if (!before) throw notFound("Tax code not found.");
    if (before.isActive === isActive) return before;
    const after = await tx.taxCode.update({ where: { id }, data: { isActive } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: isActive ? "tax_code.activate" : "tax_code.deactivate",
      entityType: "tax_code", entityId: id, summary: `${isActive ? "Activated" : "Deactivated"} tax code ${after.code}`,
      oldValue: { isActive: before.isActive }, newValue: { isActive },
    });
    return after;
  });
}

function parseRate(input: z.output<typeof rateSchema>) {
  const rate = parseAmount(input.rate, { maxDecimals: 8, label: "Rate" });
  if (input.basis === "PERCENT" && rate.greaterThan(100)) throw validation("A percentage rate cannot be more than 100.");
  const from = day(input.effectiveFrom, "start date");
  const to = input.effectiveTo ? day(input.effectiveTo, "end date") : null;
  if (to && to.getTime() < from.getTime()) throw validation("The end date cannot be before the start date.");
  return { component: input.component, basis: input.basis, rate, effectiveFrom: from, effectiveTo: to, legalRef: input.legalRef };
}

/** Friendly overlap message first; the database trigger remains the backstop (A3 style). */
async function assertNoOverlap(tx: Tx, companyId: string, taxCodeId: string, data: ReturnType<typeof parseRate>, exceptId?: string) {
  const others = await tx.taxRate.findMany({ where: { companyId, taxCodeId, component: data.component, ...(exceptId ? { id: { not: exceptId } } : {}) } });
  const start = data.effectiveFrom.getTime();
  const end = data.effectiveTo ? data.effectiveTo.getTime() : Infinity;
  for (const o of others) {
    const os = o.effectiveFrom.getTime();
    const oe = o.effectiveTo ? o.effectiveTo.getTime() : Infinity;
    if (start <= oe && os <= end) {
      throw validation(`The dates overlap an existing ${data.component} rate (from ${o.effectiveFrom.toISOString().slice(0, 10)}). End that rate first.`);
    }
  }
}

export async function addTaxRate(actor: Actor, taxCodeId: string, input: TaxRateInput) {
  assertCan(actor, "tax.manage");
  const parsed = rateSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parseRate(parsed.data);
  return withCompany(actor.companyId, async (tx) => {
    await requireVatOn(tx, actor.companyId);
    const code = await tx.taxCode.findFirst({ where: { id: taxCodeId, companyId: actor.companyId } });
    if (!code) throw notFound("Tax code not found.");
    if (code.kind === "ZERO_RATED" || code.kind === "EXEMPT") throw validation("A zero-rated or exempt tax code carries no rate.");
    await assertNoOverlap(tx, actor.companyId, taxCodeId, data);
    const row = await tx.taxRate.create({ data: { companyId: actor.companyId, taxCodeId, ...data } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "tax_rate.create", entityType: "tax_rate",
      entityId: row.id, summary: `Added ${row.component} rate ${row.rate.toFixed()} to ${code.code} from ${data.effectiveFrom.toISOString().slice(0, 10)}`,
      newValue: { taxCode: code.code, ...parsed.data },
    });
    return row;
  });
}

export async function updateTaxRate(actor: Actor, rateId: string, input: TaxRateInput) {
  assertCan(actor, "tax.manage");
  const parsed = rateSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parseRate(parsed.data);
  return withCompany(actor.companyId, async (tx) => {
    await requireVatOn(tx, actor.companyId);
    const before = await tx.taxRate.findFirst({ where: { id: rateId, companyId: actor.companyId }, include: { taxCode: true } });
    if (!before) throw notFound("Rate not found.");
    await assertNoOverlap(tx, actor.companyId, before.taxCodeId, data, rateId);
    const after = await tx.taxRate.update({ where: { id: rateId }, data });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "tax_rate.update", entityType: "tax_rate",
      entityId: rateId, summary: `Edited ${after.component} rate of ${before.taxCode.code}`,
      oldValue: { rate: before.rate.toFixed(), basis: before.basis, effectiveFrom: before.effectiveFrom, effectiveTo: before.effectiveTo, legalRef: before.legalRef },
      newValue: parsed.data,
    });
    return after;
  });
}

/** Rates are configuration. Posted documents keep their own snapshot, so removing one never changes history. */
export async function deleteTaxRate(actor: Actor, rateId: string) {
  assertCan(actor, "tax.manage");
  return withCompany(actor.companyId, async (tx) => {
    await requireVatOn(tx, actor.companyId);
    const before = await tx.taxRate.findFirst({ where: { id: rateId, companyId: actor.companyId }, include: { taxCode: true } });
    if (!before) throw notFound("Rate not found.");
    await tx.taxRate.delete({ where: { id: rateId } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "tax_rate.delete", entityType: "tax_rate",
      entityId: rateId, summary: `Removed ${before.component} rate ${before.rate.toFixed()} of ${before.taxCode.code}`,
      oldValue: { rate: before.rate.toFixed(), component: before.component, effectiveFrom: before.effectiveFrom, effectiveTo: before.effectiveTo },
    });
  });
}
