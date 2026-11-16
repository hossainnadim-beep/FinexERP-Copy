import type { Tx } from "@/lib/db";
import { validation } from "@/lib/errors";
import type { ComponentRate } from "./calculate";

/**
 * Effective-dated rate lookup. Rates are configuration data (CLAUDE.md L, J3):
 * the rate for a document is the one in force on the document date, so a later
 * rate change never alters an earlier document.
 */

export interface RateRow {
  component: "VAT" | "SD";
  basis: "PERCENT" | "FIXED_PER_UNIT";
  rate: ComponentRate["rate"];
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

export interface ResolvedRates {
  vat: ComponentRate | null;
  sd: ComponentRate | null;
}

/** The rate of one component in force on `date` (ranges never overlap, so at most one). */
export function pickRate(rows: RateRow[], component: "VAT" | "SD", date: Date): ComponentRate | null {
  const t = date.getTime();
  const hit = rows.find(
    (r) => r.component === component && r.effectiveFrom.getTime() <= t && (r.effectiveTo === null || r.effectiveTo.getTime() >= t),
  );
  return hit ? { basis: hit.basis, rate: hit.rate } : null;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Rates of a tax code on a date. A zero-rated or exempt code has none and
 * yields no tax. Any other code must have a VAT rate in force, otherwise the
 * document is rejected with a clear message (never a silent 0%).
 */
export async function resolveRates(tx: Tx, companyId: string, taxCodeId: string, date: Date): Promise<ResolvedRates> {
  const code = await tx.taxCode.findFirst({ where: { companyId, id: taxCodeId }, include: { rates: true } });
  if (!code) throw validation("Tax code not found.");
  if (code.kind === "ZERO_RATED" || code.kind === "EXEMPT") return { vat: null, sd: null };
  const vat = pickRate(code.rates, "VAT", date);
  if (!vat) throw validation(`Tax code ${code.code} has no VAT rate in force on ${isoDay(date)}.`);
  return { vat, sd: pickRate(code.rates, "SD", date) };
}
