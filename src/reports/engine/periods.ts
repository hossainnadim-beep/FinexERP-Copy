import { validation } from "@/lib/errors";
import { addDays, parseISODate, toISODate, type ISODate } from "@/ledger/dates";

/**
 * Report periods and comparatives (CLAUDE.md I3: every statement supports a
 * comparative period).
 */
export type Compare = "NONE" | "PRIOR_PERIOD" | "PRIOR_YEAR";
export const COMPARE_OPTIONS: { value: Compare; label: string }[] = [
  { value: "NONE", label: "No comparison" },
  { value: "PRIOR_PERIOD", label: "Previous period" },
  { value: "PRIOR_YEAR", label: "Previous year" },
];

export function parseCompare(value: string | undefined | null): Compare {
  return value === "PRIOR_PERIOD" || value === "PRIOR_YEAR" ? value : "NONE";
}

export interface DateRange {
  from: ISODate;
  to: ISODate;
}

const lastDayOfMonth = (year: number, month0: number) => new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();

const isMonthEnd = (iso: ISODate) => {
  const d = parseISODate(iso);
  return d.getUTCDate() === lastDayOfMonth(d.getUTCFullYear(), d.getUTCMonth());
};

/**
 * Move a date by whole months. A month-end stays a month-end (31 Jan → 28 Feb,
 * 28 Feb → 31 Mar); any other day keeps its day number, capped at the month's length.
 */
export function shiftMonths(iso: ISODate, months: number): ISODate {
  const d = parseISODate(iso);
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + months;
  const year = Math.floor(total / 12);
  const month0 = total - year * 12;
  const last = lastDayOfMonth(year, month0);
  const day = isMonthEnd(iso) ? last : Math.min(d.getUTCDate(), last);
  return toISODate(new Date(Date.UTC(year, month0, day)));
}

export const shiftYears = (iso: ISODate, years: number): ISODate => shiftMonths(iso, years * 12);

/** Whole calendar months covered, or null when the range is not month-aligned. */
function wholeMonths(range: DateRange): number | null {
  if (!range.from.endsWith("-01") || !isMonthEnd(range.to)) return null;
  const f = parseISODate(range.from);
  const t = parseISODate(range.to);
  return (t.getUTCFullYear() - f.getUTCFullYear()) * 12 + (t.getUTCMonth() - f.getUTCMonth()) + 1;
}

export function validateRange(range: DateRange): void {
  parseISODate(range.from, "start date");
  parseISODate(range.to, "end date");
  if (range.from > range.to) throw validation("The start date must be on or before the end date.");
}

/**
 * The comparative range for a period report.
 * Previous year: the same dates one year earlier.
 * Previous period: the period of the same length that ends the day before
 * this one starts (whole months stay whole months: March → February).
 */
export function comparativeRange(range: DateRange, compare: Compare): DateRange | null {
  if (compare === "NONE") return null;
  if (compare === "PRIOR_YEAR") return { from: shiftYears(range.from, -1), to: shiftYears(range.to, -1) };
  const months = wholeMonths(range);
  if (months !== null) return { from: shiftMonths(range.from, -months), to: addDays(range.from, -1) };
  const days = Math.round((parseISODate(range.to).getTime() - parseISODate(range.from).getTime()) / 86_400_000) + 1;
  return { from: addDays(range.from, -days), to: addDays(range.from, -1) };
}

/** The comparative date for an "as at" report: one year or one month earlier. */
export function comparativeDate(asOf: ISODate, compare: Compare): ISODate | null {
  if (compare === "NONE") return null;
  return compare === "PRIOR_YEAR" ? shiftYears(asOf, -1) : shiftMonths(asOf, -1);
}
