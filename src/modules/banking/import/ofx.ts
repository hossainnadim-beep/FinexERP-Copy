import { createHash } from "node:crypto";
import type { ISODate } from "@/ledger/dates";
import { Decimal } from "@/ledger/money";
import type { ParsedRow, ParsedStatement, ParseIssue } from "./types";
import { MAX_ROWS } from "./types";

/** Is this file OFX / QFX (1.x SGML or 2.x XML)? */
export function looksLikeOfx(text: string): boolean {
  const head = text.slice(0, 4096);
  return /^\s*OFXHEADER/i.test(head) || /<OFX[\s>]/i.test(head);
}

/** Text encoding named in an OFX 1.x header (CHARSET:1252), default UTF-8. */
export function ofxEncoding(bytes: Uint8Array): "utf-8" | "windows-1252" {
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 600));
  return /CHARSET:\s*(1252|ISO-8859-1|ISO8859-1)/i.test(head) ? "windows-1252" : "utf-8";
}

function tag(block: string, name: string): string | null {
  const m = new RegExp(`<${name}>([^<\\r\\n]*)`, "i").exec(block);
  return m ? m[1].trim() : null;
}

const unescapeXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

function ofxDate(raw: string | null): ISODate {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(raw ?? "");
  if (!m) throw new Error(`"${raw}" is not an OFX date`);
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) throw new Error(`"${raw}" is not a real date`);
  return iso as ISODate;
}

/** OFX amounts use "." (some banks use ","). Positive = money into the account. */
function ofxAmount(raw: string | null): Decimal {
  if (!raw) throw new Error("the amount is missing");
  let s = raw.trim().replace(/\s/g, "");
  if (/^-?\d+,\d{1,4}$/.test(s)) s = s.replace(",", ".");
  else s = s.replace(/,/g, "");
  if (!/^[+-]?\d+(\.\d+)?$/.test(s)) throw new Error(`"${raw}" is not an amount`);
  return new Decimal(s.replace(/^\+/, ""));
}

/**
 * Parse an OFX / QFX statement. Amounts keep the file's sign: for bank AND credit-card
 * statements a positive TRNAMT is a credit to the account, which is exactly how the
 * ledger (debit-positive for assets) sees a deposit — and for a card, a charge is negative.
 */
export function parseOfx(text: string): ParsedStatement {
  const issues: ParseIssue[] = [];
  const rows: ParsedRow[] = [];
  let skipped = 0;
  const blocks = text.split(/<STMTTRN>/i).slice(1).map((b) => b.split(/<\/STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTRS>|<\/STMTRS>/i)[0]);
  if (blocks.length > MAX_ROWS) issues.push({ row: 0, message: `The file has more than ${MAX_ROWS} transactions. Split it by month and import each part.` });

  blocks.forEach((block, i) => {
    const n = i + 1;
    try {
      const txnDate = ofxDate(tag(block, "DTPOSTED"));
      const amount = ofxAmount(tag(block, "TRNAMT"));
      if (amount.isZero()) { skipped++; return; }
      const name = unescapeXml(tag(block, "NAME") ?? "");
      const memo = unescapeXml(tag(block, "MEMO") ?? "");
      const description = [name, memo && memo !== name ? memo : ""].filter(Boolean).join(" – ") || (tag(block, "TRNTYPE") ?? "(no description)");
      const reference = tag(block, "CHECKNUM") || tag(block, "REFNUM") || null;
      const fitid = tag(block, "FITID");
      const externalId = fitid
        ? `ofx:${fitid}`
        : "ofx#" + createHash("sha256").update([txnDate, amount.toFixed(4), description, reference ?? "", i].join("|")).digest("hex").slice(0, 40);
      rows.push({ txnDate, description, reference, amount, runningBalance: null, externalId });
    } catch (e) {
      issues.push({ row: n, message: e instanceof Error ? e.message : String(e) });
    }
  });

  // Two different transactions must never share an id inside one file.
  const ids = new Set<string>();
  for (const r of rows) {
    if (ids.has(r.externalId)) issues.push({ row: 0, message: `The file repeats the transaction id ${r.externalId.slice(4)}.` });
    ids.add(r.externalId);
  }

  const bal = /<LEDGERBAL>[\s\S]*?<BALAMT>([^<\r\n]*)/i.exec(text);
  const acct = tag(text, "ACCTID");
  const dates = rows.map((r) => r.txnDate).sort();
  return {
    source: "OFX", rows, issues, skipped,
    periodFrom: dates[0] ?? null, periodTo: dates.at(-1) ?? null,
    statementBalance: bal ? safeAmount(bal[1]) : null,
    accountHint: acct,
  };
}

function safeAmount(raw: string): Decimal | null {
  try { return ofxAmount(raw); } catch { return null; }
}
