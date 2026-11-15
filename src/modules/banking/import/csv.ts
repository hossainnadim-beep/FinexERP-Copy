import { createHash } from "node:crypto";
import { parseISODate, toISODate, type ISODate } from "@/ledger/dates";
import { Decimal } from "@/ledger/money";
import { MAX_ROWS, type CsvMapping, type DateFormat, type ParsedRow, type ParsedStatement, type ParseIssue } from "./types";

/** Split CSV text into rows of cells (RFC 4180: quotes, doubled quotes, CRLF/LF, optional BOM). */
export function parseCsv(input: string, delimiter?: string): string[][] {
  const text = input.replace(/^﻿/, "");
  const d = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") {
      quoted = true;
    } else if (ch === d) {
      row.push(cell); cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function detectDelimiter(text: string): string {
  const firstLines = text.replace(/^﻿/, "").split(/\r?\n/).slice(0, 5).join("\n");
  const counts = [",", ";", "\t", "|"].map((d) => [d, firstLines.split(d).length - 1] as const);
  return counts.sort((a, b) => b[1] - a[1])[0][1] > 0 ? counts.sort((a, b) => b[1] - a[1])[0][0] : ",";
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Parse a date cell in the chosen format. Throws a readable Error for anything that is not a real date. */
export function parseCsvDate(raw: string, format: DateFormat): ISODate {
  const s = raw.trim();
  const parts = s.split(/[\s/\-.]+/).filter(Boolean);
  if (parts.length < 3) throw new Error(`"${raw}" is not a date`);
  let y: string, m: string, d: string;
  if (format === "YYYY-MM-DD") [y, m, d] = parts;
  else if (format === "MM/DD/YYYY") [m, d, y] = parts;
  else [d, m, y] = parts;
  if (format === "DD-MMM-YYYY" || /^[A-Za-z]/.test(m)) {
    const idx = MONTHS.indexOf(m.slice(0, 3).toLowerCase());
    if (idx < 0) throw new Error(`"${raw}" is not a date`);
    m = String(idx + 1);
  }
  if (!/^\d{4}$/.test(y) || !/^\d{1,2}$/.test(m) || !/^\d{1,2}$/.test(d.slice(0, 2))) throw new Error(`"${raw}" is not a date in the format ${format}`);
  const iso = `${y}-${m.padStart(2, "0")}-${d.slice(0, 2).padStart(2, "0")}`;
  try {
    return toISODate(parseISODate(iso as ISODate));
  } catch {
    throw new Error(`"${raw}" is not a real date`);
  }
}

/** Parse an amount cell: 1,00,000.50 · (123.45) · -12 · 12 CR · 12 DR · ৳1,200. Blank = null. */
export function parseCsvAmount(raw: string | undefined): Decimal | null {
  if (raw === undefined) return null;
  let s = raw.trim();
  if (s === "" || s === "-") return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  const suffix = /\s*(CR|DR)\.?$/i.exec(s);
  if (suffix) { if (suffix[1].toUpperCase() === "DR") negative = !negative; s = s.slice(0, suffix.index); }
  s = s.replace(/[\s,]/g, "").replace(/^[^\d+\-.]+/, "").replace(/[^\d.]+$/, "");
  if (s.startsWith("-")) { negative = !negative; s = s.slice(1); } else if (s.startsWith("+")) s = s.slice(1);
  if (!/^\d*\.?\d+$|^\d+\.$/.test(s)) throw new Error(`"${raw}" is not an amount`);
  const d = new Decimal(s);
  if (d.decimalPlaces() > 4) throw new Error(`"${raw}" has too many decimal places`);
  return negative ? d.negated() : d;
}

const normalise = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Apply a column mapping to CSV rows. Rows that cannot be read are reported, never guessed. */
export function applyCsvMapping(rows: string[][], m: CsvMapping): ParsedStatement {
  const issues: ParseIssue[] = [];
  const parsed: Omit<ParsedRow, "externalId">[] = [];
  let skipped = 0;
  const start = m.skipRows + (m.hasHeader ? 1 : 0);
  const cell = (r: string[], c: number | null) => (c === null ? undefined : r[c]);

  for (let i = start; i < rows.length; i++) {
    const r = rows[i];
    if (r.every((x) => x.trim() === "")) continue;
    const n = i + 1;
    try {
      const dateRaw = cell(r, m.dateCol);
      if (!dateRaw || !dateRaw.trim()) throw new Error("the date is empty");
      const txnDate = parseCsvDate(dateRaw, m.dateFormat);
      const description = m.descriptionCols.map((c) => (r[c] ?? "").trim()).filter(Boolean).join(" ").replace(/\s+/g, " ");
      let amount: Decimal;
      if (m.amountMode === "SIGNED") {
        const a = parseCsvAmount(cell(r, m.amountCol));
        if (a === null) throw new Error("the amount is empty");
        amount = a;
      } else {
        const inn = parseCsvAmount(cell(r, m.moneyInCol)) ?? new Decimal(0);
        const out = parseCsvAmount(cell(r, m.moneyOutCol)) ?? new Decimal(0);
        // Both columns hold positive figures; tolerate a sign on either.
        amount = inn.abs().minus(out.abs());
        if (inn.abs().gt(0) && out.abs().gt(0)) throw new Error("both money in and money out are filled");
      }
      if (m.invertSign) amount = amount.negated();
      if (amount.isZero()) { skipped++; continue; }
      parsed.push({
        txnDate,
        description: description || "(no description)",
        reference: (cell(r, m.referenceCol) ?? "").trim() || null,
        amount,
        runningBalance: parseCsvAmount(cell(r, m.balanceCol)),
      });
    } catch (e) {
      issues.push({ row: n, message: e instanceof Error ? e.message : String(e) });
    }
  }
  if (parsed.length > MAX_ROWS) issues.push({ row: 0, message: `The file has more than ${MAX_ROWS} transactions. Split it by month and import each part.` });

  // Identical rows in one file are all kept: the occurrence number keeps their ids apart.
  const seen = new Map<string, number>();
  const out: ParsedRow[] = parsed.map((p) => {
    const key = [p.txnDate, p.amount.toFixed(4), normalise(p.description), p.reference ?? "", p.runningBalance?.toFixed(4) ?? ""].join("|");
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    return { ...p, externalId: "csv:" + createHash("sha256").update(`${key}|${nth}`).digest("hex").slice(0, 40) };
  });
  const dates = out.map((r) => r.txnDate).sort();
  return {
    source: "CSV", rows: out, issues, skipped,
    periodFrom: dates[0] ?? null, periodTo: dates.at(-1) ?? null, statementBalance: null, accountHint: null,
  };
}

/** Guess a mapping from the header row so the user only has to confirm it. */
export function suggestCsvMapping(rows: string[][]): { mapping: CsvMapping; headers: string[] } {
  // The header is the first row with at least three non-empty cells.
  let h = rows.findIndex((r) => r.filter((c) => c.trim()).length >= 3);
  if (h < 0) h = 0;
  const headers = (rows[h] ?? []).map((c) => c.trim());
  const find = (re: RegExp) => { const i = headers.findIndex((x) => re.test(x)); return i >= 0 ? i : null; };
  const dateCol = find(/date/i) ?? 0;
  const moneyIn = find(/^(credit|deposit|paid in|money in|cr\.?)\b|credit amount|deposits?/i);
  const moneyOut = find(/^(debit|withdraw|paid out|money out|dr\.?)\b|debit amount|withdrawals?/i);
  const amountCol = find(/^amount$/i) ?? find(/amount/i);
  const useInOut = moneyIn !== null && moneyOut !== null;
  const desc = headers.map((x, i) => (/desc|narrat|particular|detail|memo|payee|transaction/i.test(x) && i !== dateCol ? i : -1)).filter((i) => i >= 0);
  const sample = rows.slice(h + 1, h + 40).map((r) => r[dateCol] ?? "").filter(Boolean);
  return {
    headers,
    mapping: {
      hasHeader: true,
      skipRows: h,
      dateCol,
      dateFormat: guessDateFormat(sample),
      descriptionCols: desc.length ? desc.slice(0, 2) : [dateCol === 1 ? 2 : 1],
      referenceCol: find(/ref|cheque|chq|check|instrument/i),
      amountMode: useInOut ? "IN_OUT" : "SIGNED",
      amountCol: useInOut ? null : amountCol,
      moneyInCol: useInOut ? moneyIn : null,
      moneyOutCol: useInOut ? moneyOut : null,
      balanceCol: find(/balance/i),
      invertSign: false,
    },
  };
}

export function guessDateFormat(samples: string[]): DateFormat {
  if (samples.some((s) => /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(s.trim()))) return "YYYY-MM-DD";
  if (samples.some((s) => /[A-Za-z]{3}/.test(s))) return "DD-MMM-YYYY";
  const firstOver12 = samples.some((s) => Number(s.split(/[/\-.]/)[0]) > 12);
  const secondOver12 = samples.some((s) => Number(s.split(/[/\-.]/)[1]) > 12);
  if (secondOver12 && !firstOver12) return "MM/DD/YYYY";
  return "DD/MM/YYYY"; // Bangladesh default
}
