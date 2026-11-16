import type { Tx } from "@/lib/db";

/**
 * Is a tax feature in force on a date? (CLAUDE.md L0.4, L0.5)
 *  - Switched ON applies from `enabledFrom` forward only.
 *  - Switched OFF applies to future transactions only: documents dated before
 *    `disabledFrom` are still treated as if the feature were on.
 * Core code asks this before applying any tax; with the feature off it posts
 * exactly as it did before Phase 6.
 */
export async function taxFeatureActiveOn(tx: Tx, companyId: string, feature: string, date: Date): Promise<boolean> {
  const row = await tx.companyFeature.findUnique({ where: { companyId_feature: { companyId, feature } } });
  if (!row || !row.enabledFrom) return false;
  if (date.getTime() < row.enabledFrom.getTime()) return false;
  if (row.enabled) return true;
  return row.disabledFrom !== null && date.getTime() < row.disabledFrom.getTime();
}

/** True when the feature is ON right now (used to allow changing tax set-up). */
export async function taxFeatureIsOn(tx: Tx, companyId: string, feature: string): Promise<boolean> {
  const row = await tx.companyFeature.findUnique({ where: { companyId_feature: { companyId, feature } } });
  return row?.enabled ?? false;
}
