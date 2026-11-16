import type { Tx } from "@/lib/db";
import { type Decimal, ZERO } from "@/ledger/money";
import type { ReportAccount } from "./ledger-lines";

/**
 * Presentation configuration for the IFRS statements (CLAUDE.md D2, J3).
 * Everything the statements need to know about layout comes from the
 * statement line items and the account mapping — never from an account
 * code or name — so a new presentation standard is new data, not new logic.
 */
export type PlGroup =
  | "REVENUE" | "COST_OF_SALES" | "OTHER_INCOME" | "DISTRIBUTION_COSTS" | "ADMINISTRATIVE_EXPENSES" | "OTHER_EXPENSES"
  | "FINANCE_INCOME" | "FINANCE_COSTS" | "SHARE_OF_ASSOCIATES" | "INCOME_TAX_EXPENSE" | "DISCONTINUED_OPERATIONS";
export type EquityComponent = "SHARE_CAPITAL" | "RETAINED_EARNINGS" | "OTHER_RESERVES";
export const EQUITY_COMPONENTS: EquityComponent[] = ["SHARE_CAPITAL", "RETAINED_EARNINGS", "OTHER_RESERVES"];

export interface LineItem {
  code: string;
  statement: "SFP" | "PL" | "OCI";
  label: string;
  sortOrder: number;
  plGroup: PlGroup | null;
  ociReclassifiable: boolean | null;
  equityComponent: EquityComponent | null;
  closesToLineItemCode: string | null;
}

export interface Presentation {
  lineItems: Map<string, LineItem>;
  /** Line items in presentation order. */
  ordered: LineItem[];
  natures: { code: string; label: string }[];
}

export async function loadPresentation(tx: Tx): Promise<Presentation> {
  const [items, natures] = [
    await tx.statementLineItem.findMany({ orderBy: { sortOrder: "asc" } }),
    await tx.expenseNature.findMany({ orderBy: { sortOrder: "asc" } }),
  ];
  const ordered: LineItem[] = items.map((i) => ({
    code: i.code, statement: i.statement, label: i.label, sortOrder: i.sortOrder, plGroup: i.plGroup,
    ociReclassifiable: i.ociReclassifiable, equityComponent: i.equityComponent, closesToLineItemCode: i.closesToLineItemCode,
  }));
  return { lineItems: new Map(ordered.map((i) => [i.code, i])), ordered, natures: natures.map((n) => ({ code: n.code, label: n.label })) };
}

/** A row of an IFRS statement. Lines carry the accounts behind them for drill-down and the notes (J4, G6). */
export interface StatementRow {
  kind: "heading" | "line" | "subtotal" | "total";
  key: string;
  label: string;
  /** One amount per column; empty for headings. */
  amounts: string[];
  /** `accountId` is empty for a calculated part of an equity line (earlier years' profit, accumulated OCI). */
  accounts: { accountId: string; code: string; name: string; amounts: string[]; abnormal: boolean }[];
  /** True when an account behind the line carries an abnormal balance: flagged, never hidden or reclassified (B). */
  abnormal: boolean;
}

export const heading = (key: string, label: string): StatementRow => ({ kind: "heading", key, label, amounts: [], accounts: [], abnormal: false });
export const subtotal = (key: string, label: string, amounts: Decimal[], kind: "subtotal" | "total" = "subtotal"): StatementRow => ({
  kind, key, label, amounts: amounts.map((a) => a.toFixed(2)), accounts: [], abnormal: false,
});

/**
 * A statement line: the accounts picked by `pick`, summed per column.
 * `sign` is +1 to show debit balances as positive (assets, expenses) and −1
 * to show credit balances as positive (income, equity, liabilities).
 */
export function line(
  key: string,
  label: string,
  accounts: ReportAccount[],
  columns: Map<string, Decimal>[],
  sign: 1 | -1,
  pick: (a: ReportAccount) => boolean,
  flagAbnormal = false,
): { row: StatementRow; totals: Decimal[] } {
  let totals: Decimal[] = columns.map(() => ZERO);
  const rows: StatementRow["accounts"] = [];
  for (const a of accounts) {
    if (!pick(a)) continue;
    const raw = columns.map((c) => c.get(a.id) ?? ZERO);
    if (raw.every((v) => v.isZero())) continue;
    const signed = raw.map((v) => (sign === 1 ? v : v.negated()));
    totals = totals.map((t, i) => t.plus(signed[i]));
    const first = raw[0];
    rows.push({
      accountId: a.id, code: a.code, name: a.name, amounts: signed.map((v) => v.toFixed(2)),
      abnormal: flagAbnormal && !a.twoWay && !first.isZero() && (first.isPositive() ? "DEBIT" : "CREDIT") !== a.normalSide,
    });
  }
  return {
    totals,
    row: { kind: "line", key, label, amounts: totals.map((t) => t.toFixed(2)), accounts: rows, abnormal: rows.some((r) => r.abnormal) },
  };
}
