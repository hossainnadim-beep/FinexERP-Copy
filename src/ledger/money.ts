import { Prisma } from "@/generated/prisma/client";
import { validation } from "@/lib/errors";

/**
 * Money is never floating point (CLAUDE.md J1). Amounts are arbitrary-precision
 * decimals in code and DECIMAL(19,4) in the database; rates are DECIMAL(18,8).
 */
export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;
export type AmountInput = string | Decimal;

export const ZERO = new Decimal(0);

/** Minor-unit decimals per currency (ISO 4217). Unlisted currencies use 2. */
const CURRENCY_DECIMALS: Record<string, number> = { JPY: 0, KRW: 0, VND: 0, BHD: 3, KWD: 3, OMR: 3, JOD: 3, TND: 3 };
export const currencyDecimals = (currency: string): number => CURRENCY_DECIMALS[currency] ?? 2;

/** Parse a user- or code-supplied amount. Rejects anything that is not a plain non-negative decimal. */
export function parseAmount(value: AmountInput | null | undefined, opts: { maxDecimals: number; label?: string }): Decimal {
  const label = opts.label ?? "Amount";
  if (value === null || value === undefined || value === "") return ZERO;
  let d: Decimal;
  if (typeof value === "string") {
    const cleaned = value.replace(/,/g, "").trim();
    if (!/^\d+(\.\d+)?$/.test(cleaned)) throw validation(`${label} must be a positive number.`);
    d = new Decimal(cleaned);
  } else if (typeof value === "number") {
    d = new Decimal(value);
  } else {
    d = value;
  }
  if (!d.isFinite() || d.isNegative()) throw validation(`${label} must be a positive number.`);
  if (d.decimalPlaces() > opts.maxDecimals) {
    throw validation(`${label} can have at most ${opts.maxDecimals} decimal places.`);
  }
  if (d.greaterThanOrEqualTo("1000000000000000")) throw validation(`${label} is too large.`);
  return d;
}

/** Round half away from zero to the currency's minor unit. */
export const roundTo = (d: Decimal, decimals: number): Decimal => d.toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);

export const sum = (values: Decimal[]): Decimal => values.reduce((a, b) => a.plus(b), ZERO);
