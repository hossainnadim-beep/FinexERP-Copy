import { describe, expect, it } from "vitest";
import { Decimal } from "@/ledger/money";
import { calculateLineTax, type ComponentRate } from "../engine/calculate";
import { pickRate, type RateRow } from "../engine/rates";

const pct = (r: string): ComponentRate => ({ basis: "PERCENT", rate: new Decimal(r) });
const perUnit = (r: string): ComponentRate => ({ basis: "FIXED_PER_UNIT", rate: new Decimal(r) });
const d = (s: string) => new Decimal(s);

// The rates below are TEST INPUTS only. The app ships with no rates (admin enters them).
describe("tax engine — exclusive pricing", () => {
  it("VAT only", () => {
    const r = calculateLineTax({ amount: d("1000"), quantity: d("1"), priceMode: "EXCLUSIVE", vat: pct("15"), sd: null, decimals: 2 });
    expect([r.net, r.sd, r.vat, r.gross].map((x) => x.toFixed(2))).toEqual(["1000.00", "0.00", "150.00", "1150.00"]);
  });

  it("SD is calculated before VAT, and the VAT base includes SD (L2)", () => {
    const r = calculateLineTax({ amount: d("1000"), quantity: d("1"), priceMode: "EXCLUSIVE", vat: pct("15"), sd: pct("10"), decimals: 2 });
    expect(r.sd.toFixed(2)).toBe("100.00");
    expect(r.vatBase.toFixed(2)).toBe("1100.00");
    expect(r.vat.toFixed(2)).toBe("165.00");
    expect(r.gross.toFixed(2)).toBe("1265.00");
  });

  it("a fixed amount per unit multiplies by quantity", () => {
    const r = calculateLineTax({ amount: d("500"), quantity: d("5"), priceMode: "EXCLUSIVE", vat: pct("10"), sd: perUnit("3"), decimals: 2 });
    expect(r.sd.toFixed(2)).toBe("15.00");
    expect(r.vat.toFixed(2)).toBe("51.50");
  });

  it("no rate (zero-rated, exempt, no code) adds no tax", () => {
    const r = calculateLineTax({ amount: d("250.50"), quantity: d("1"), priceMode: "EXCLUSIVE", vat: null, sd: null, decimals: 2 });
    expect([r.vat, r.sd].map((x) => x.toFixed(2))).toEqual(["0.00", "0.00"]);
    expect(r.gross.toFixed(2)).toBe("250.50");
  });

  it("rounds each figure to the currency's minor unit", () => {
    const r = calculateLineTax({ amount: d("33.33"), quantity: d("1"), priceMode: "EXCLUSIVE", vat: pct("15"), sd: null, decimals: 2 });
    expect(r.vat.toFixed(2)).toBe("5.00"); // 4.9995 → 5.00
    const jpy = calculateLineTax({ amount: d("333"), quantity: d("1"), priceMode: "EXCLUSIVE", vat: pct("15"), sd: null, decimals: 0 });
    expect(jpy.vat.toFixed(0)).toBe("50"); // 49.95
  });
});

describe("tax engine — inclusive pricing", () => {
  it("backs VAT out of the gross price", () => {
    const r = calculateLineTax({ amount: d("1150"), quantity: d("1"), priceMode: "INCLUSIVE", vat: pct("15"), sd: null, decimals: 2 });
    expect([r.net, r.vat, r.gross].map((x) => x.toFixed(2))).toEqual(["1000.00", "150.00", "1150.00"]);
  });

  it("backs out VAT then SD (the reverse of exclusive)", () => {
    const r = calculateLineTax({ amount: d("1265"), quantity: d("1"), priceMode: "INCLUSIVE", vat: pct("15"), sd: pct("10"), decimals: 2 });
    expect([r.net, r.sd, r.vat].map((x) => x.toFixed(2))).toEqual(["1000.00", "100.00", "165.00"]);
  });

  it("the parts always add up to exactly the entered amount (no rounding difference)", () => {
    for (const amount of ["99.99", "0.07", "1234567.89", "10.01", "3.33"]) {
      const r = calculateLineTax({ amount: d(amount), quantity: d("1"), priceMode: "INCLUSIVE", vat: pct("15"), sd: pct("7.5"), decimals: 2 });
      expect(r.net.plus(r.sd).plus(r.vat).toFixed(2)).toBe(d(amount).toFixed(2));
      expect(r.vat.isNegative()).toBe(false);
    }
  });

  it("handles a fixed amount per unit when inclusive", () => {
    const r = calculateLineTax({ amount: d("1130"), quantity: d("10"), priceMode: "INCLUSIVE", vat: pct("10"), sd: perUnit("2"), decimals: 2 });
    // (net + 20) × 1.10 = 1130 → net = 1007.27…, rounded; vat is the remainder
    expect(r.sd.toFixed(2)).toBe("20.00");
    expect(r.net.plus(r.sd).plus(r.vat).toFixed(2)).toBe("1130.00");
  });

  it("rejects an inclusive price below the fixed tax per unit", () => {
    expect(() => calculateLineTax({ amount: d("5"), quantity: d("10"), priceMode: "INCLUSIVE", vat: null, sd: perUnit("2"), decimals: 2 })).toThrow();
  });
});

describe("effective-dated rate lookup", () => {
  const date = (s: string) => new Date(`${s}T00:00:00Z`);
  const rows: RateRow[] = [
    { component: "VAT", basis: "PERCENT", rate: d("10"), effectiveFrom: date("2025-07-01"), effectiveTo: date("2026-06-30") },
    { component: "VAT", basis: "PERCENT", rate: d("15"), effectiveFrom: date("2026-07-01"), effectiveTo: null },
    { component: "SD", basis: "PERCENT", rate: d("5"), effectiveFrom: date("2026-01-01"), effectiveTo: date("2026-12-31") },
  ];
  it("picks the rate in force on the date, ends inclusive", () => {
    expect(pickRate(rows, "VAT", date("2026-06-30"))?.rate.toFixed()).toBe("10");
    expect(pickRate(rows, "VAT", date("2026-07-01"))?.rate.toFixed()).toBe("15");
    expect(pickRate(rows, "SD", date("2026-12-31"))?.rate.toFixed()).toBe("5");
  });
  it("returns null before the first rate, after an ended one, or for a missing component", () => {
    expect(pickRate(rows, "VAT", date("2025-06-30"))).toBeNull();
    expect(pickRate(rows, "SD", date("2027-01-01"))).toBeNull();
  });
});
