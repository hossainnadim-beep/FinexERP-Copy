import "server-only";
import { withCompany } from "@/lib/db";
import type { Actor } from "@/lib/rbac";
import { listTaxCodes } from "./codes";
import { getTaxSettings } from "./settings";

/**
 * What a sales or purchase form needs to offer tax (CLAUDE.md L0): nothing at all
 * (`show: false`) while VAT is off, so a company without tax sees no tax column,
 * field or prompt. A document that already carries tax keeps showing it.
 */
export interface TaxFormData {
  /** VAT is ON now: tax can be chosen on new lines. */
  enabled: boolean;
  /** Show the tax column: VAT is on, or the document already has tax codes. */
  show: boolean;
  defaultPriceMode: "EXCLUSIVE" | "INCLUSIVE";
  codes: { id: string; label: string; rebatable: boolean }[];
}

export async function loadTaxFormData(actor: Actor, side: "SALES" | "PURCHASES", keepCodeIds: string[] = []): Promise<TaxFormData> {
  const row = await withCompany(actor.companyId, (tx) =>
    tx.companyFeature.findUnique({ where: { companyId_feature: { companyId: actor.companyId, feature: "VAT" } } }),
  );
  const enabled = row?.enabled ?? false;
  const keep = new Set(keepCodeIds.filter(Boolean));
  if (!enabled && keep.size === 0) return { enabled: false, show: false, defaultPriceMode: "EXCLUSIVE", codes: [] };
  const [codes, settings] = await Promise.all([listTaxCodes(actor, { includeInactive: true }), getTaxSettings(actor)]);
  return {
    enabled,
    show: true,
    defaultPriceMode: settings.defaultPriceMode,
    codes: codes
      .filter((c) => (c.isActive || keep.has(c.id)) && (c.scope === "BOTH" || c.scope === side))
      .map((c) => ({ id: c.id, label: `${c.code} — ${c.name}`, rebatable: c.isRebatableDefault })),
  };
}
