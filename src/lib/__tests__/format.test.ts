import { describe, expect, it } from "vitest";
import { fiscalYearLabel, formatAmount, formatDate } from "@/lib/format";

describe("number and date formatting", () => {
  it("groups in lakh / crore for the South Asian format", () => {
    expect(formatAmount("100000", "SOUTH_ASIAN")).toBe("1,00,000.00");
    expect(formatAmount("10000000", "SOUTH_ASIAN")).toBe("1,00,00,000.00");
    expect(formatAmount("123456789.5", "SOUTH_ASIAN")).toBe("12,34,56,789.50");
    expect(formatAmount("999", "SOUTH_ASIAN")).toBe("999.00");
    expect(formatAmount("1000", "SOUTH_ASIAN")).toBe("1,000.00");
  });

  it("groups in thousands for the international format", () => {
    expect(formatAmount("100000", "INTERNATIONAL")).toBe("100,000.00");
    expect(formatAmount("10000000", "INTERNATIONAL")).toBe("10,000,000.00");
  });

  it("rounds half away from zero without using floating point", () => {
    expect(formatAmount("1.005", "INTERNATIONAL")).toBe("1.01"); // 1.005 is 1.00499… as a float
    expect(formatAmount("2.675", "INTERNATIONAL")).toBe("2.68");
    expect(formatAmount("0.994", "INTERNATIONAL")).toBe("0.99");
    expect(formatAmount("0.995", "INTERNATIONAL")).toBe("1.00");
    expect(formatAmount("-1234.5678", "SOUTH_ASIAN")).toBe("-1,234.57");
    expect(formatAmount("-0.001", "INTERNATIONAL")).toBe("0.00");
    expect(formatAmount("99999999999999.9999", "INTERNATIONAL")).toBe("100,000,000,000,000.00");
  });

  it("formats dates and fiscal years", () => {
    const d = new Date(Date.UTC(2026, 6, 1));
    expect(formatDate(d, "DD/MM/YYYY")).toBe("01/07/2026");
    expect(formatDate(d, "YYYY-MM-DD")).toBe("2026-07-01");
    expect(fiscalYearLabel(7)).toBe("1 July – 30 June");
    expect(fiscalYearLabel(1)).toBe("1 January – 31 December");
  });
});
