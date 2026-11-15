import { describe, expect, it } from "vitest";
import { addDays, fiscalYearStart, nextFiscalYearStart, parseISODate } from "@/ledger/dates";
import { parseAmount, roundTo, Decimal } from "@/ledger/money";

describe("accounting dates and amounts", () => {
  it("finds the fiscal year start (July–June and January–December)", () => {
    expect(fiscalYearStart("2026-07-01", 7)).toBe("2026-07-01");
    expect(fiscalYearStart("2026-06-30", 7)).toBe("2025-07-01");
    expect(fiscalYearStart("2026-12-31", 7)).toBe("2026-07-01");
    expect(fiscalYearStart("2026-03-10", 1)).toBe("2026-01-01");
    expect(nextFiscalYearStart("2025-07-01")).toBe("2026-07-01");
    expect(addDays("2026-07-01", -1)).toBe("2026-06-30");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
  });

  it("rejects impossible dates", () => {
    expect(() => parseISODate("2026-02-30")).toThrow();
    expect(() => parseISODate("30/06/2026")).toThrow();
    expect(parseISODate("2024-02-29").toISOString()).toBe("2024-02-29T00:00:00.000Z");
  });

  it("parses amounts exactly and rounds half away from zero", () => {
    expect(parseAmount("1,00,000.50", { maxDecimals: 2 }).toFixed(2)).toBe("100000.50");
    expect(parseAmount("", { maxDecimals: 2 }).isZero()).toBe(true);
    expect(() => parseAmount("12.345", { maxDecimals: 2 })).toThrow(/at most 2/);
    expect(() => parseAmount("abc", { maxDecimals: 2 })).toThrow();
    expect(() => parseAmount("-5", { maxDecimals: 2 })).toThrow();
    expect(new Decimal("0.1").plus("0.2").toFixed()).toBe("0.3"); // not 0.30000000000000004
    expect(roundTo(new Decimal("4051.42815"), 2).toFixed(2)).toBe("4051.43");
    expect(roundTo(new Decimal("2.675"), 2).toFixed(2)).toBe("2.68");
    expect(roundTo(new Decimal("2.665"), 2).toFixed(2)).toBe("2.67");
  });
});
