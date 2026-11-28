import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { firstIssue } from "@/modules/auth/service";
import { diff, writeAudit } from "@/modules/audit/service";

const optionalText = (max: number) =>
  z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

const customerSchema = z.object({
  name: z.string().trim().min(1, "Customer name is required").max(160),
  email: optionalText(200),
  phone: optionalText(50),
  billingAddress: optionalText(500),
  notes: optionalText(1000),
  termsId: z.uuid().nullish().transform((v) => v ?? null),
  currency: optionalText(3).transform((v) => (v ? v.toUpperCase() : null)),
  // Registration details: optional at all times (L0.3, L1)
  bin: optionalText(50),
  tin: optionalText(50),
  isVatRegistered: z.boolean().nullish().transform((v) => v ?? null),
});
export type CustomerInput = z.input<typeof customerSchema>;

const DEFAULT_TERMS: [string, number][] = [["Due on receipt", 0], ["Net 15", 15], ["Net 30", 30], ["Net 60", 60]];

/** Payment terms of the company; the standard set is created the first time they are needed. */
export async function listPaymentTerms(actor: Actor) {
  assertCan(actor, "sales.view");
  return withCompany(actor.companyId, (tx) => ensurePaymentTerms(tx, actor.companyId));
}

export async function ensurePaymentTerms(tx: Tx, companyId: string) {
  const existing = await tx.paymentTerm.findMany({ where: { companyId, isActive: true }, orderBy: { dueDays: "asc" } });
  if (existing.length > 0) return existing;
  await tx.paymentTerm.createMany({ data: DEFAULT_TERMS.map(([name, dueDays]) => ({ companyId, name, dueDays })), skipDuplicates: true });
  return tx.paymentTerm.findMany({ where: { companyId, isActive: true }, orderBy: { dueDays: "asc" } });
}

export async function listCustomers(actor: Actor, opts: { includeInactive?: boolean } = {}) {
  assertCan(actor, "sales.view");
  return withCompany(actor.companyId, (tx) =>
    tx.customer.findMany({
      where: { companyId: actor.companyId, ...(opts.includeInactive ? {} : { isActive: true }) },
      orderBy: { name: "asc" },
    }),
  );
}

export async function getCustomer(actor: Actor, id: string) {
  assertCan(actor, "sales.view");
  if (!z.uuid().safeParse(id).success) throw notFound("Customer not found.");
  const customer = await withCompany(actor.companyId, (tx) =>
    tx.customer.findFirst({ where: { id, companyId: actor.companyId } }),
  );
  if (!customer) throw notFound("Customer not found.");
  return customer;
}

async function assertTerms(tx: Tx, companyId: string, termsId: string | null) {
  if (termsId && !(await tx.paymentTerm.findFirst({ where: { id: termsId, companyId } }))) {
    throw validation("Payment terms not found.");
  }
}

export async function createCustomer(actor: Actor, input: CustomerInput) {
  assertCan(actor, "sales.manage");
  const parsed = customerSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  try {
    return await withCompany(actor.companyId, async (tx) => {
      await assertTerms(tx, actor.companyId, parsed.data.termsId);
      const customer = await tx.customer.create({ data: { companyId: actor.companyId, ...parsed.data } });
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "customer.create", entityType: "customer",
        entityId: customer.id, summary: `Created customer ${customer.name}`, newValue: customer,
      });
      return customer;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A customer named "${parsed.data.name}" already exists.`);
    throw e;
  }
}

export async function updateCustomer(actor: Actor, id: string, input: CustomerInput) {
  assertCan(actor, "sales.manage");
  const parsed = customerSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  try {
    return await withCompany(actor.companyId, async (tx) => {
      const before = await tx.customer.findFirst({ where: { id, companyId: actor.companyId } });
      if (!before) throw notFound("Customer not found.");
      await assertTerms(tx, actor.companyId, parsed.data.termsId);
      const after = await tx.customer.update({ where: { id }, data: parsed.data });
      const d = diff(before, after);
      delete d.oldValue.updatedAt;
      delete d.newValue.updatedAt;
      if (Object.keys(d.newValue).length > 0) {
        await writeAudit(tx, {
          companyId: actor.companyId, userId: actor.userId, action: "customer.update", entityType: "customer",
          entityId: id, summary: `Edited customer ${after.name}`, oldValue: d.oldValue, newValue: d.newValue,
        });
      }
      return after;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A customer named "${parsed.data.name}" already exists.`);
    throw e;
  }
}

/** Customers with transactions are never deleted, only made inactive. */
export async function setCustomerActive(actor: Actor, id: string, isActive: boolean) {
  assertCan(actor, "sales.manage");
  return withCompany(actor.companyId, async (tx) => {
    const before = await tx.customer.findFirst({ where: { id, companyId: actor.companyId } });
    if (!before) throw notFound("Customer not found.");
    if (before.isActive === isActive) return before;
    const after = await tx.customer.update({ where: { id }, data: { isActive } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: isActive ? "customer.activate" : "customer.deactivate",
      entityType: "customer", entityId: id, summary: `${isActive ? "Reactivated" : "Made inactive"} customer ${after.name}`,
      oldValue: { isActive: before.isActive }, newValue: { isActive },
    });
    return after;
  });
}

/** Current balance of every customer from the AR control account (for lists; reports use the as-at versions). */
export async function customerBalances(actor: Actor): Promise<Map<string, string>> {
  assertCan(actor, "sales.view");
  const { customerLedgerBalances } = await import("@/ledger/subledger");
  return withCompany(actor.companyId, async (tx) => {
    const m = await customerLedgerBalances(tx, actor.companyId, "9999-12-31");
    return new Map([...m.entries()].map(([k, v]) => [k, v.toFixed(2)]));
  });
}
