import type { ReportAccount } from "../engine/ledger-lines";
import { Decimal, ZERO } from "@/ledger/money";

/**
 * QuickBooks Online layout of the management Profit and Loss and Balance
 * Sheet. The layout is data: it is keyed by ACCOUNT TYPE (global reference
 * data that mirrors QBO — CLAUDE.md D1), never by an account code or name.
 * The IFRS statements (Phase 7 step 3) use the statement line items instead.
 */
export interface LayoutGroup {
  key: string;
  label: string;
  /** Account type codes whose accounts are listed in this group. */
  types: string[];
}

export const PL_LAYOUT = {
  income: { key: "income", label: "Income", types: ["INCOME"] },
  costOfSales: { key: "cogs", label: "Cost of Goods Sold", types: ["COST_OF_GOODS_SOLD"] },
  expenses: { key: "expenses", label: "Expenses", types: ["EXPENSE"] },
  otherIncome: { key: "otherIncome", label: "Other Income", types: ["OTHER_INCOME"] },
  otherExpenses: { key: "otherExpenses", label: "Other Expenses", types: ["OTHER_EXPENSE"] },
} satisfies Record<string, LayoutGroup>;

export const BS_LAYOUT = {
  currentAssets: [
    { key: "bank", label: "Bank Accounts", types: ["BANK"] },
    { key: "ar", label: "Accounts Receivable", types: ["ACCOUNTS_RECEIVABLE"] },
    { key: "otherCurrentAssets", label: "Other Current Assets", types: ["OTHER_CURRENT_ASSET"] },
  ],
  fixedAssets: { key: "fixedAssets", label: "Fixed Assets", types: ["FIXED_ASSET"] },
  otherAssets: { key: "otherAssets", label: "Other Assets", types: ["OTHER_ASSET"] },
  currentLiabilities: [
    { key: "ap", label: "Accounts Payable", types: ["ACCOUNTS_PAYABLE"] },
    { key: "creditCards", label: "Credit Cards", types: ["CREDIT_CARD"] },
    { key: "otherCurrentLiabilities", label: "Other Current Liabilities", types: ["OTHER_CURRENT_LIABILITY"] },
  ],
  longTermLiabilities: { key: "longTermLiabilities", label: "Long-Term Liabilities", types: ["LONG_TERM_LIABILITY"] },
  equity: { key: "equity", label: "Equity", types: ["EQUITY"] },
} satisfies Record<string, LayoutGroup | LayoutGroup[]>;

export interface ReportRow {
  /** Null for calculated rows (e.g. Net Income on the Balance Sheet). */
  accountId: string | null;
  code: string;
  name: string;
  /** 0 for a top-level account, 1 for its sub-account, and so on. */
  depth: number;
  /** One amount per column, signed so that the group's normal side is positive. */
  amounts: string[];
  /** Balance on the opposite side to the account's normal balance in the first column: flagged, never hidden (B). */
  abnormal: boolean;
  note?: string;
}

export interface ReportGroup {
  key: string;
  label: string;
  rows: ReportRow[];
  totals: string[];
}

export const fixed = (values: Decimal[]) => values.map((v) => v.toFixed(2));
export const addAll = (a: Decimal[], b: Decimal[]) => a.map((v, i) => v.plus(b[i]));
export const subAll = (a: Decimal[], b: Decimal[]) => a.map((v, i) => v.minus(b[i]));
export const zeros = (n: number): Decimal[] => Array.from({ length: n }, () => ZERO);

/**
 * List the accounts of a group, parents before their sub-accounts, with one
 * amount per column. `positive` is the side shown as a positive figure.
 * Accounts with no amount in any column are left out.
 */
export function buildGroup(
  group: LayoutGroup,
  accounts: ReportAccount[],
  columns: Map<string, Decimal>[],
  positive: "DEBIT" | "CREDIT",
  extra?: (account: ReportAccount, column: number) => Decimal,
): { group: ReportGroup; totals: Decimal[] } {
  const members = accounts.filter((a) => group.types.includes(a.typeCode));
  const ids = new Set(members.map((a) => a.id));
  const children = new Map<string | null, ReportAccount[]>();
  for (const a of members) {
    const parent = a.parentId && ids.has(a.parentId) ? a.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), a]);
  }
  const rows: ReportRow[] = [];
  let totals = zeros(columns.length);
  const walk = (parent: string | null, depth: number) => {
    for (const a of children.get(parent) ?? []) {
      const debit = columns.map((c, i) => (c.get(a.id) ?? ZERO).plus(extra ? extra(a, i) : ZERO));
      const signed = positive === "DEBIT" ? debit : debit.map((v) => v.negated());
      if (signed.some((v) => !v.isZero())) {
        const first = debit[0];
        rows.push({
          accountId: a.id,
          code: a.code,
          name: a.name,
          depth,
          amounts: fixed(signed),
          abnormal: !a.twoWay && !first.isZero() && (first.isPositive() ? "DEBIT" : "CREDIT") !== a.normalSide,
        });
        totals = addAll(totals, signed);
      }
      walk(a.id, depth + 1);
    }
  };
  walk(null, 0);
  return { group: { key: group.key, label: group.label, rows, totals: fixed(totals) }, totals };
}
