import { z } from "zod";
import { withCompany } from "@/lib/db";
import { validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import { taxFeatureIsOn } from "./common";

/** Company tax settings. Needs the VAT feature to be ON to change (L0). */

const settingsSchema = z.object({
  /** Tax reporting basis is separate from the accounting method (H8). */
  taxReportingBasis: z.enum(["ACCRUAL"], { error: "Only the accrual (invoice) basis is available for tax reporting for now." }),
  defaultPriceMode: z.enum(["EXCLUSIVE", "INCLUSIVE"]),
});
export type TaxSettingsInput = z.input<typeof settingsSchema>;

export async function getTaxSettings(actor: Actor) {
  assertCan(actor, "tax.view");
  return withCompany(actor.companyId, async (tx) => {
    const row = await tx.taxSettings.findUnique({ where: { companyId: actor.companyId } });
    return row ?? { companyId: actor.companyId, taxReportingBasis: "ACCRUAL" as const, defaultPriceMode: "EXCLUSIVE" as const };
  });
}

export async function updateTaxSettings(actor: Actor, input: TaxSettingsInput) {
  assertCan(actor, "tax.manage");
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  return withCompany(actor.companyId, async (tx) => {
    if (!(await taxFeatureIsOn(tx, actor.companyId, "VAT"))) throw validation("Switch on VAT in Tax features first.");
    const before = await tx.taxSettings.findUnique({ where: { companyId: actor.companyId } });
    const after = await tx.taxSettings.upsert({
      where: { companyId: actor.companyId },
      create: { companyId: actor.companyId, ...parsed.data },
      update: parsed.data,
    });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "tax.settings.update", entityType: "tax_settings",
      entityId: actor.companyId, summary: "Changed tax settings",
      oldValue: before ? { taxReportingBasis: before.taxReportingBasis, defaultPriceMode: before.defaultPriceMode } : null,
      newValue: parsed.data,
    });
    return after;
  });
}
