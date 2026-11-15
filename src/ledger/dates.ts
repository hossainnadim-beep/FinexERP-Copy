import { validation } from "@/lib/errors";

/**
 * Accounting dates are calendar dates with no time or time zone. They travel
 * as "YYYY-MM-DD" strings and are stored in DATE columns; a JS Date is only
 * ever used at UTC midnight.
 */
export type ISODate = string;

export function parseISODate(iso: string, label = "date"): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw validation(`Enter a valid ${label}.`);
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) throw validation(`Enter a valid ${label}.`);
  return d;
}

export const toISODate = (d: Date): ISODate => d.toISOString().slice(0, 10);

export function addDays(iso: ISODate, days: number): ISODate {
  const d = parseISODate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toISODate(d);
}

/** First day of the fiscal year that contains `iso` (e.g. start month 7: 2026-03-10 → 2025-07-01). */
export function fiscalYearStart(iso: ISODate, startMonth: number): ISODate {
  const d = parseISODate(iso);
  const year = d.getUTCMonth() + 1 >= startMonth ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${String(year).padStart(4, "0")}-${String(startMonth).padStart(2, "0")}-01`;
}

/** First day of the NEXT fiscal year after the one starting at `fyStart`. */
export function nextFiscalYearStart(fyStart: ISODate): ISODate {
  const y = Number(fyStart.slice(0, 4)) + 1;
  return `${String(y).padStart(4, "0")}${fyStart.slice(4)}`;
}
