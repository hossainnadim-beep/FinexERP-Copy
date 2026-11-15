import type { BankRuleAction, RuleDirection, RuleField, RuleOp } from "@/generated/prisma/client";
import { Decimal, ZERO } from "@/ledger/money";

/** Pure rule evaluation: no database, easy to test. */

export interface RuleCondition { field: RuleField; op: RuleOp; value: string; value2?: string | null }

export interface RuleShape {
  id: string;
  name: string;
  priority: number;
  isActive: boolean;
  direction: RuleDirection;
  accountId: string | null;
  matchAll: boolean;
  action: BankRuleAction;
  conditions: RuleCondition[];
}

export interface TxnShape {
  accountId: string;
  description: string;
  reference: string | null;
  /** Debit-positive: money in = +, out = −. */
  amount: Decimal;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

function tryDecimal(s: string | null | undefined): Decimal | null {
  if (s === null || s === undefined) return null;
  const c = s.replace(/,/g, "").trim();
  return /^\d+(\.\d+)?$/.test(c) ? new Decimal(c) : null;
}

export function conditionMatches(c: RuleCondition, t: TxnShape): boolean {
  if (c.field === "AMOUNT") {
    const a = t.amount.abs();
    const v = tryDecimal(c.value);
    if (!v) return false;
    switch (c.op) {
      case "EQUALS": return a.equals(v);
      case "GT": return a.greaterThan(v);
      case "LT": return a.lessThan(v);
      case "BETWEEN": { const v2 = tryDecimal(c.value2); return !!v2 && a.greaterThanOrEqualTo(Decimal.min(v, v2)) && a.lessThanOrEqualTo(Decimal.max(v, v2)); }
      default: return false;
    }
  }
  const text = norm(c.field === "REFERENCE" ? (t.reference ?? "") : t.description);
  const needle = norm(c.value);
  if (!needle) return false;
  switch (c.op) {
    case "CONTAINS": return text.includes(needle);
    case "NOT_CONTAINS": return !text.includes(needle);
    case "EQUALS": return text === needle;
    case "STARTS_WITH": return text.startsWith(needle);
    case "ENDS_WITH": return text.endsWith(needle);
    default: return false;
  }
}

export function ruleMatches(rule: RuleShape, t: TxnShape): boolean {
  if (!rule.isActive || rule.conditions.length === 0) return false;
  if (rule.accountId && rule.accountId !== t.accountId) return false;
  if (rule.direction === "MONEY_IN" && !t.amount.isPositive()) return false;
  if (rule.direction === "MONEY_OUT" && !t.amount.isNegative()) return false;
  return rule.matchAll ? rule.conditions.every((c) => conditionMatches(c, t)) : rule.conditions.some((c) => conditionMatches(c, t));
}

/** First matching rule by priority (lowest first), then name. */
export function findRule<R extends RuleShape>(rules: R[], t: TxnShape): R | null {
  const sorted = [...rules].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  return sorted.find((r) => ruleMatches(r, t)) ?? null;
}

/**
 * Split an amount by percentages. Each share is rounded to the minor unit and the LAST line takes
 * the remainder, so the lines always add up to the bank amount exactly.
 */
export function allocateSplit(total: Decimal, percents: Decimal[], decimals = 2): Decimal[] {
  const out: Decimal[] = [];
  let used = ZERO;
  percents.forEach((p, i) => {
    if (i === percents.length - 1) out.push(total.minus(used));
    else {
      const share = total.times(p).dividedBy(100).toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);
      out.push(share);
      used = used.plus(share);
    }
  });
  return out;
}
