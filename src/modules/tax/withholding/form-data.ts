import "server-only";
import { withCompany } from "@/lib/db";
import type { Actor } from "@/lib/rbac";
import { listWithholdingCategories } from "./categories";

/**
 * What a payment form needs to offer VDS / TDS (CLAUDE.md L0): nothing at all
 * (`show: false`) while both switches are off. A payment that already carries
 * deductions keeps showing them.
 */
export interface WithholdingFormData {
  vds: boolean;
  tds: boolean;
  show: boolean;
  vdsCategories: { id: string; name: string }[];
  tdsCategories: { id: string; name: string }[];
}

export async function loadWithholdingFormData(actor: Actor, keepDeductions = false, usedCategoryIds: string[] = []): Promise<WithholdingFormData> {
  const rows = await withCompany(actor.companyId, (tx) =>
    tx.companyFeature.findMany({ where: { companyId: actor.companyId, feature: { in: ["VDS", "WITHHOLDING"] } } }),
  );
  const vds = rows.find((r) => r.feature === "VDS")?.enabled ?? false;
  const tds = rows.find((r) => r.feature === "WITHHOLDING")?.enabled ?? false;
  if (!vds && !tds && !keepDeductions) return { vds, tds, show: false, vdsCategories: [], tdsCategories: [] };
  const cats = await listWithholdingCategories(actor, { includeInactive: true });
  const keep = new Set(usedCategoryIds);
  const pick = (kind: "VDS" | "TDS") => cats.filter((c) => c.kind === kind && (c.isActive || keep.has(c.id))).map((c) => ({ id: c.id, name: c.name }));
  return { vds, tds, show: true, vdsCategories: pick("VDS"), tdsCategories: pick("TDS") };
}
