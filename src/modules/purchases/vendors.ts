import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { vendorLedgerBalances } from "@/ledger/payables";
import { firstIssue } from "@/modules/auth/service";
import { diff, writeAudit } from "@/modules/audit/service";
import { ensurePaymentTerms } from "@/modules/sales/customers";

const optionalText = (max: number) =>
  z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

const vendorSchema = z.object({
  name: z.string().trim().min(1, "Vendor name is required").max(160),
  email: optionalText(200),
  phone: optionalText(50),
  address: optionalText(500),
  notes: optionalText(1000),
  termsId: z.uuid().nullish().transform((v) => v ?? null),
  currency: optionalText(3).transform((v) => (v ? v.toUpperCase() : null)),
  // Registration details: optional at all times (L0.3, L1)
  bin: optionalText(50),
  tin: optionalText(50),
  isVatRegistered: z.boolean().nullish().transform((v) => v ?? null),
  // Withholding set-up (L1, L3, L4): optional; undefined = leave as it is, null = clear.
  tdsCategoryId: z.uuid().nullish(),
  vdsCategoryId: z.uuid().nullish(),
  hasReturnProof: z.boolean().optional(),
});
export type VendorInput = z.input<typeof vendorSchema>;

export async function listVendorPaymentTerms(actor: Actor) {
  assertCan(actor, "purchases.view");
  return withCompany(actor.companyId, (tx) => ensurePaymentTerms(tx, actor.companyId));
}

export async function listVendors(actor: Actor, opts: { includeInactive?: boolean } = {}) {
  assertCan(actor, "purchases.view");
  return withCompany(actor.companyId, (tx) =>
    tx.vendor.findMany({
      where: { companyId: actor.companyId, ...(opts.includeInactive ? {} : { isActive: true }) },
      orderBy: { name: "asc" },
    }),
  );
}

export async function getVendor(actor: Actor, id: string) {
  assertCan(actor, "purchases.view");
  if (!z.uuid().safeParse(id).success) throw notFound("Vendor not found.");
  const vendor = await withCompany(actor.companyId, (tx) => tx.vendor.findFirst({ where: { id, companyId: actor.companyId } }));
  if (!vendor) throw notFound("Vendor not found.");
  return vendor;
}

async function assertTerms(tx: Tx, companyId: string, termsId: string | null) {
  if (termsId && !(await tx.paymentTerm.findFirst({ where: { id: termsId, companyId } }))) {
    throw validation("Payment terms not found.");
  }
}

async function assertCategories(tx: Tx, companyId: string, d: { tdsCategoryId?: string | null; vdsCategoryId?: string | null }) {
  for (const [id, kind] of [[d.tdsCategoryId, "TDS"], [d.vdsCategoryId, "VDS"]] as const) {
    if (id && !(await tx.withholdingCategory.findFirst({ where: { id, companyId, kind } }))) throw validation(`${kind} category not found.`);
  }
}

export async function createVendor(actor: Actor, input: VendorInput) {
  assertCan(actor, "purchases.manage");
  const parsed = vendorSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  try {
    return await withCompany(actor.companyId, async (tx) => {
      await assertTerms(tx, actor.companyId, parsed.data.termsId);
      await assertCategories(tx, actor.companyId, parsed.data);
      const vendor = await tx.vendor.create({ data: { companyId: actor.companyId, ...parsed.data } });
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "vendor.create", entityType: "vendor",
        entityId: vendor.id, summary: `Created vendor ${vendor.name}`, newValue: vendor,
      });
      return vendor;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A vendor named "${parsed.data.name}" already exists.`);
    throw e;
  }
}

export async function updateVendor(actor: Actor, id: string, input: VendorInput) {
  assertCan(actor, "purchases.manage");
  const parsed = vendorSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  try {
    return await withCompany(actor.companyId, async (tx) => {
      const before = await tx.vendor.findFirst({ where: { id, companyId: actor.companyId } });
      if (!before) throw notFound("Vendor not found.");
      await assertTerms(tx, actor.companyId, parsed.data.termsId);
      await assertCategories(tx, actor.companyId, parsed.data);
      const after = await tx.vendor.update({ where: { id }, data: parsed.data });
      const d = diff(before, after);
      delete d.oldValue.updatedAt;
      delete d.newValue.updatedAt;
      if (Object.keys(d.newValue).length > 0) {
        await writeAudit(tx, {
          companyId: actor.companyId, userId: actor.userId, action: "vendor.update", entityType: "vendor",
          entityId: id, summary: `Edited vendor ${after.name}`, oldValue: d.oldValue, newValue: d.newValue,
        });
      }
      return after;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A vendor named "${parsed.data.name}" already exists.`);
    throw e;
  }
}

/** Vendors with transactions are never deleted, only made inactive. */
export async function setVendorActive(actor: Actor, id: string, isActive: boolean) {
  assertCan(actor, "purchases.manage");
  return withCompany(actor.companyId, async (tx) => {
    const before = await tx.vendor.findFirst({ where: { id, companyId: actor.companyId } });
    if (!before) throw notFound("Vendor not found.");
    if (before.isActive === isActive) return before;
    const after = await tx.vendor.update({ where: { id }, data: { isActive } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: isActive ? "vendor.activate" : "vendor.deactivate",
      entityType: "vendor", entityId: id, summary: `${isActive ? "Reactivated" : "Made inactive"} vendor ${after.name}`,
      oldValue: { isActive: before.isActive }, newValue: { isActive },
    });
    return after;
  });
}

/** Current amount owed to every vendor, from the AP control account. */
export async function vendorBalances(actor: Actor): Promise<Map<string, string>> {
  assertCan(actor, "purchases.view");
  return withCompany(actor.companyId, async (tx) => {
    const m = await vendorLedgerBalances(tx, actor.companyId, "9999-12-31");
    return new Map([...m.entries()].map(([k, v]) => [k, v.toFixed(2)]));
  });
}
