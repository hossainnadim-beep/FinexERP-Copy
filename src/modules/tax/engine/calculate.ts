import { Decimal, roundTo, ZERO } from "@/ledger/money";

/**
 * Pure tax calculation for ONE document line (CLAUDE.md L2). No database, no
 * rates lookup: the caller passes the rates in force on the document date.
 *
 *   SD is calculated before VAT, and the VAT base includes SD.
 *
 * Exclusive pricing (the entered amount is the net price):
 *     sd    = net × sd%            (or sd amount × quantity)
 *     vat   = (net + sd) × vat%    (or vat amount × quantity)
 *     gross = net + sd + vat
 * Inclusive pricing (the entered amount is the gross price): net is backed out
 * of the gross, and VAT is the remainder, so net + sd + vat equals the entered
 * amount to the last minor unit and no rounding difference is created.
 *
 * Every figure is rounded to the document currency's minor unit. Percent rates
 * are in percentage points (15 means 15%).
 */

export type RateBasisKind = "PERCENT" | "FIXED_PER_UNIT";

export interface ComponentRate {
  basis: RateBasisKind;
  rate: Decimal;
}

export interface LineTaxInput {
  /** The amount typed on the line (quantity × rate): net if EXCLUSIVE, gross if INCLUSIVE. */
  amount: Decimal;
  quantity: Decimal;
  priceMode: "EXCLUSIVE" | "INCLUSIVE";
  /** Null = the component does not apply (zero-rated, exempt, no code). */
  vat: ComponentRate | null;
  sd: ComponentRate | null;
  /** Minor-unit decimals of the document currency. */
  decimals: number;
}

export interface LineTaxResult {
  net: Decimal;
  sd: Decimal;
  /** Amount VAT was charged on: net + sd. */
  vatBase: Decimal;
  vat: Decimal;
  gross: Decimal;
  /** Rates actually applied, so a posted line can snapshot them. */
  vatRateApplied: Decimal;
  sdRateApplied: Decimal;
}

const HUNDRED = new Decimal(100);

/** Tax for a quantity, from a rate. `base` is only used by percent rates. */
function taxOn(base: Decimal, quantity: Decimal, r: ComponentRate | null): Decimal {
  if (!r) return ZERO;
  return r.basis === "PERCENT" ? base.times(r.rate).div(HUNDRED) : r.rate.times(quantity);
}

export function calculateLineTax(input: LineTaxInput): LineTaxResult {
  const { amount, quantity, priceMode, vat, sd, decimals } = input;
  if (amount.isNegative()) throw new Error("Tax cannot be calculated on a negative amount");
  const round = (d: Decimal) => roundTo(d, decimals);

  let net: Decimal;
  let sdAmount: Decimal;
  let vatAmount: Decimal;

  if (priceMode === "EXCLUSIVE") {
    net = round(amount);
    sdAmount = round(taxOn(net, quantity, sd));
    vatAmount = round(taxOn(net.plus(sdAmount), quantity, vat));
  } else {
    const gross = round(amount);
    // Back VAT out first: gross = (net + sd) × (1 + vat%)  or  (net + sd) + vat per unit.
    let vatBase: Decimal;
    if (!vat) vatBase = gross;
    else if (vat.basis === "PERCENT") vatBase = gross.div(new Decimal(1).plus(vat.rate.div(HUNDRED)));
    else vatBase = gross.minus(vat.rate.times(quantity));
    // Then back SD out of the VAT base: vatBase = net × (1 + sd%)  or  net + sd per unit.
    let rawNet: Decimal;
    if (!sd) rawNet = vatBase;
    else if (sd.basis === "PERCENT") rawNet = vatBase.div(new Decimal(1).plus(sd.rate.div(HUNDRED)));
    else rawNet = vatBase.minus(sd.rate.times(quantity));
    net = round(rawNet);
    sdAmount = round(taxOn(net, quantity, sd));
    // VAT is the remainder, so the three parts add up to exactly the gross.
    vatAmount = gross.minus(net).minus(sdAmount);
    if (net.isNegative() || vatAmount.isNegative()) {
      throw new Error("The tax-inclusive amount is smaller than the fixed tax per unit");
    }
  }

  return {
    net,
    sd: sdAmount,
    vatBase: net.plus(sdAmount),
    vat: vatAmount,
    gross: net.plus(sdAmount).plus(vatAmount),
    vatRateApplied: vat ? vat.rate : ZERO,
    sdRateApplied: sd ? sd.rate : ZERO,
  };
}
