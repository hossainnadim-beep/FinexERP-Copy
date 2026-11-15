import { addDays, type ISODate } from "@/ledger/dates";
import { Decimal } from "@/ledger/money";
import type { Tx } from "@/lib/db";
import { netItemsForAccount, type NetItem } from "./common";

/** How far (days) a ledger transaction may be from the bank line and still be suggested. */
export const MATCH_WINDOW_DAYS = 14;

export interface BankLine {
  id: string;
  date: ISODate;
  description: string;
  reference: string | null;
  /** Debit-positive. */
  amount: Decimal;
}

export interface Candidate {
  documentId: string;
  type: string;
  docNo: string;
  date: ISODate;
  party: string | null;
  referenceNo: string | null;
  amount: string;
  score: number;
  /** Why it was suggested, for the user. */
  reasons: string[];
}

const dayDiff = (a: ISODate, b: ISODate) => Math.abs((Date.parse(a) - Date.parse(b)) / 86_400_000);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Score one ledger item against a bank line. The amount must be EXACTLY equal (same sign);
 * everything else only ranks. Returns null when it is not a candidate.
 */
export function scoreCandidate(line: BankLine, item: NetItem, windowDays = MATCH_WINDOW_DAYS): Candidate | null {
  if (!item.amount.equals(line.amount)) return null;
  const days = dayDiff(line.date, item.date);
  if (days > windowDays) return null;
  const reasons = ["Same amount"];
  let score = 100 - days * 3;
  reasons.push(days === 0 ? "same date" : `${days} day${days === 1 ? "" : "s"} apart`);

  const text = norm(`${line.description} ${line.reference ?? ""}`);
  const refs = [item.referenceNo, item.docNo].filter((x): x is string => !!x && norm(x).length >= 3);
  if (refs.some((r) => text.includes(norm(r)))) { score += 25; reasons.push("reference found in the description"); }
  if (line.reference && item.referenceNo && norm(line.reference) === norm(item.referenceNo)) { score += 25; reasons.push("same cheque / reference no."); }
  if (item.party) {
    const words = norm(item.party).split(" ").filter((w) => w.length >= 3);
    if (words.length && words.some((w) => text.includes(w))) { score += 10; reasons.push("name found in the description"); }
  }
  return {
    documentId: item.documentId, type: item.type, docNo: item.docNo, date: item.date, party: item.party,
    referenceNo: item.referenceNo, amount: item.amount.toFixed(2), score, reasons,
  };
}

/** Best candidates for several bank lines of one account at once (one ledger query). */
export async function suggestForLines(
  tx: Tx, companyId: string, accountId: string, lines: BankLine[], opts: { limit?: number; windowDays?: number } = {},
): Promise<Map<string, Candidate[]>> {
  const out = new Map<string, Candidate[]>();
  if (lines.length === 0) return out;
  const windowDays = opts.windowDays ?? MATCH_WINDOW_DAYS;
  const dates = lines.map((l) => l.date).sort();
  const items = await netItemsForAccount(tx, companyId, accountId, { from: addDays(dates[0], -windowDays), upTo: addDays(dates.at(-1)!, windowDays) });
  const taken = new Set(
    (await tx.bankTransaction.findMany({
      where: { companyId, accountId, matchedDocumentId: { not: null } }, select: { matchedDocumentId: true },
    })).map((t) => t.matchedDocumentId!),
  );
  const free = items.filter((i) => !taken.has(i.documentId));
  // A document can be suggested for several lines, but never twice for the same list entry order.
  for (const line of lines) {
    const found = free.map((i) => scoreCandidate(line, i, windowDays)).filter((c): c is Candidate => !!c);
    found.sort((a, b) => b.score - a.score || a.date.localeCompare(b.date));
    out.set(line.id, found.slice(0, opts.limit ?? 3));
  }
  return out;
}
