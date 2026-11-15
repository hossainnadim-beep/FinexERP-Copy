/**
 * Display formatting only. Amounts are passed as decimal STRINGS (never
 * floating point — CLAUDE.md J1) and are grouped without converting to Number.
 */
export type NumberFormat = "INTERNATIONAL" | "SOUTH_ASIAN";

/** Group the integer part: 1,234,567 (international) or 12,34,567 (lakh/crore). */
function groupInteger(digits: string, format: NumberFormat): string {
  if (digits.length <= 3) return digits;
  if (format === "INTERNATIONAL") return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

/**
 * Format a decimal string such as "1234567.5" to a fixed number of decimals.
 * Rounds half away from zero using integer arithmetic on the digits.
 */
export function formatAmount(value: string, format: NumberFormat, decimals = 2): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!m) throw new Error(`Not a decimal number: ${value}`);
  const [, sign, intPart, fracRaw = ""] = m;
  const padded = (fracRaw + "0".repeat(decimals + 1)).slice(0, decimals + 1);
  let scaled = BigInt(intPart + padded.slice(0, decimals));
  if (padded[decimals] >= "5") scaled += BigInt(1);
  const s = scaled.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = decimals > 0 ? "." + s.slice(-decimals) : "";
  const negative = sign === "-" && scaled !== BigInt(0);
  return `${negative ? "-" : ""}${groupInteger(whole, format)}${frac}`;
}

/** Format a calendar date (UTC) as DD/MM/YYYY, MM/DD/YYYY or YYYY-MM-DD. */
export function formatDate(date: Date, pattern: string): string {
  const d = String(date.getUTCDate()).padStart(2, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const y = String(date.getUTCFullYear());
  return pattern.replace("DD", d).replace("MM", m).replace("YYYY", y);
}

export const DATE_FORMATS = ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"] as const;

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** e.g. start month 7 → "1 July – 30 June". */
export function fiscalYearLabel(startMonth: number): string {
  const endMonth = ((startMonth + 10) % 12) + 1;
  const lastDay = new Date(Date.UTC(2001, endMonth, 0)).getUTCDate(); // non-leap year
  return `1 ${MONTH_NAMES[startMonth - 1]} – ${lastDay} ${MONTH_NAMES[endMonth - 1]}`;
}

/** Today's date on this machine as YYYY-MM-DD. */
export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Format an ISO date string (YYYY-MM-DD) with the company's date pattern. */
export function formatISODate(iso: string, pattern: string): string {
  const [y, m, d] = iso.split("-");
  return pattern.replace("DD", d).replace("MM", m).replace("YYYY", y);
}

/**
 * Exact arithmetic for on-screen totals: "1,234.50" → 123450n (2 decimals).
 * Returns null if the text is not a valid amount. Never uses floating point.
 */
export function toMinorUnits(text: string): bigint | null {
  const cleaned = text.replace(/,/g, "").trim();
  if (cleaned === "") return BigInt(0);
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!m) return null;
  return BigInt(m[1]) * BigInt(100) + BigInt((m[2] ?? "").padEnd(2, "0") || "0");
}

export function fromMinorUnits(value: bigint): string {
  const negative = value < BigInt(0);
  const abs = (negative ? -value : value).toString().padStart(3, "0");
  return `${negative ? "-" : ""}${abs.slice(0, -2)}.${abs.slice(-2)}`;
}

/** Parse decimal text to a bigint scaled to exactly `dp` decimals; null if invalid or too many decimals. */
export function toScaled(text: string, dp: number): bigint | null {
  const cleaned = text.replace(/,/g, "").trim();
  if (cleaned === "") return BigInt(0);
  const m = /^(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!m) return null;
  const frac = m[2] ?? "";
  if (frac.length > dp) return null;
  return BigInt(m[1] + frac.padEnd(dp, "0"));
}

/** quantity (≤4 dp) × rate (≤4 dp) → amount in minor units, rounded half up: the same rule as the server. */
export function lineAmountMinor(quantity: string, rate: string): bigint | null {
  const q = toScaled(quantity, 4);
  const r = toScaled(rate, 4);
  if (q === null || r === null) return null;
  return (q * r + BigInt(500000)) / BigInt(1000000);
}

/** YYYY-MM-DD plus a number of days (calendar arithmetic in UTC). */
export function addDaysISO(iso: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
