import { Decimal, roundTo, ZERO } from "@/ledger/money";

/**
 * Pure withholding calculation for ONE payment line (CLAUDE.md L3, L4).
 * Nothing here is a rate: the caller passes the rate in force on the payment date.
 *
 * A partial payment withholds in proportion (H4): `applied / billTotal` of the bill.
 *   VAT_AMOUNT     base = VAT charged on the bill × share paid
 *   NET_VALUE      base = (bill total − VAT) × share paid
 *   GROSS_PAYMENT  base = the amount applied
 * Nothing is withheld when the base is below the threshold. Without proof of return
 * submission the higher rate applies, when the category has one.
 */

export type WithholdingBaseKind = "VAT_AMOUNT" | "NET_VALUE" | "GROSS_PAYMENT";

export interface WithholdingRateRow {
  rate: Decimal;
  rateNoReturn: Decimal | null;
  threshold: Decimal | null;
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

export function pickWithholdingRate<T extends Pick<WithholdingRateRow, "effectiveFrom" | "effectiveTo">>(rows: T[], date: Date): T | null {
  const t = date.getTime();
  return rows.find((r) => r.effectiveFrom.getTime() <= t && (r.effectiveTo === null || r.effectiveTo.getTime() >= t)) ?? null;
}

export interface WithholdingInput {
  base: WithholdingBaseKind;
  /** Gross amount of the bill settled by this payment line. */
  applied: Decimal;
  billTotal: Decimal;
  billVat: Decimal;
  rate: WithholdingRateRow;
  hasReturnProof: boolean;
  decimals: number;
}

export interface WithholdingResult {
  baseAmount: Decimal;
  rateApplied: Decimal;
  amount: Decimal;
  belowThreshold: boolean;
}

export function calculateWithholding(i: WithholdingInput): WithholdingResult {
  const share = i.billTotal.isZero() ? ZERO : i.applied.div(i.billTotal);
  let base: Decimal;
  if (i.base === "VAT_AMOUNT") base = i.billVat.times(share);
  else if (i.base === "NET_VALUE") base = i.billTotal.minus(i.billVat).times(share);
  else base = i.applied;
  const baseAmount = roundTo(base, i.decimals);
  const rateApplied = !i.hasReturnProof && i.rate.rateNoReturn !== null ? i.rate.rateNoReturn : i.rate.rate;
  const belowThreshold = i.rate.threshold !== null && baseAmount.lessThan(i.rate.threshold);
  let amount = belowThreshold ? ZERO : roundTo(baseAmount.times(rateApplied).div(100), i.decimals);
  if (amount.greaterThan(i.applied)) amount = i.applied;
  return { baseAmount, rateApplied, amount, belowThreshold };
}
