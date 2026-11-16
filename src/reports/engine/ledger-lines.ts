import { Prisma, type Tx } from "@/lib/db";
import { fiscalYearStart, type ISODate } from "@/ledger/dates";
import { Decimal, ZERO } from "@/ledger/money";
import { cashAdjustments, VIRTUAL_ACCOUNTS } from "./cash-basis";

/**
 * The one place reports read the ledger (Phase 7 plan, 2.1).
 *
 * The ledger is always accrual (CLAUDE.md A9). The cash basis is a view
 * calculated from the same lines plus the adjustment lines of cash-basis.ts
 * (H1), so every report built on this module gets the Cash/Accrual toggle.
 */
export type Basis = "ACCRUAL" | "CASH";

export function parseBasis(value: string | undefined | null, fallback: Basis): Basis {
  return value === "CASH" || value === "ACCRUAL" ? value : fallback;
}

export const BASIS_LABEL: Record<Basis, string> = { ACCRUAL: "Accrual basis", CASH: "Cash basis" };

export interface ReportAccount {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  typeCode: string;
  typeName: string;
  accountClass: "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";
  /** Side on which this account normally carries its balance (contra accounts are the opposite of their type — B). */
  normalSide: "DEBIT" | "CREDIT";
  /** Exchange gain/loss and rounding swing both ways by nature and are never flagged as abnormal. */
  twoWay: boolean;
  systemRole: string | null;
  // Presentation mapping (D2), used by the IFRS statements.
  lineItemCode: string;
  /** Current vs non-current; null for equity, income and expense accounts. */
  isCurrent: boolean | null;
  expenseNatureCode: string | null;
  // Statement of Cash Flows (IAS 7)
  cashflowClass: "OPERATING" | "INVESTING" | "FINANCING" | "CASH_EQUIVALENT";
  /** From the account's detail type. */
  cashflowTag: "NONE" | "INTEREST_PAID" | "INTEREST_RECEIVED" | "DIVIDENDS_RECEIVED" | "DIVIDENDS_PAID" | "INCOME_TAX" | "DEPRECIATION_AMORTISATION";
}

/** The company's accounts; on the cash basis, plus the two report-only "Unapplied" accounts. */
export async function loadReportAccounts(tx: Tx, companyId: string, basis: Basis = "ACCRUAL"): Promise<ReportAccount[]> {
  const accounts = await tx.account.findMany({
    where: { companyId },
    include: { accountType: true, detailType: { select: { cashflowTag: true } } },
    orderBy: { code: "asc" },
  });
  const virtual: ReportAccount[] =
    basis === "CASH"
      ? VIRTUAL_ACCOUNTS.map((v) => ({ ...v, code: "", parentId: null, twoWay: false, systemRole: null, lineItemCode: "", isCurrent: null, expenseNatureCode: null, cashflowClass: "OPERATING" as const, cashflowTag: "NONE" as const }))
      : [];
  return [...accounts.map((a): ReportAccount => ({
    id: a.id,
    code: a.code,
    name: a.name,
    parentId: a.parentId,
    typeCode: a.accountTypeCode,
    typeName: a.accountType.name,
    accountClass: a.accountType.class,
    normalSide: (a.accountType.normalBalance === "DEBIT") !== a.isContra ? "DEBIT" : "CREDIT",
    twoWay: a.systemRole === "FX_GAIN_LOSS" || a.systemRole === "ROUNDING",
    systemRole: a.systemRole,
    lineItemCode: a.lineItemCode,
    isCurrent: a.isCurrent,
    expenseNatureCode: a.expenseNatureCode,
    cashflowClass: a.cashflowClass,
    cashflowTag: a.detailType.cashflowTag,
  })), ...virtual];
}

export const isProfitOrLoss = (a: Pick<ReportAccount, "accountClass">) =>
  a.accountClass === "INCOME" || a.accountClass === "EXPENSE";

/**
 * Net movement per account in home currency, DEBIT-POSITIVE, for entries dated
 * from `from` (inclusive; null = the beginning of the books) to `to` (inclusive).
 */
export async function accountMovements(
  tx: Tx,
  companyId: string,
  range: { from: ISODate | null; to: ISODate },
  basis: Basis,
): Promise<Map<string, Decimal>> {
  const rows = await tx.$queryRaw<{ account_id: string; d: string; c: string }[]>(Prisma.sql`
    SELECT account_id, sum(home_debit)::text AS d, sum(home_credit)::text AS c
      FROM journal_lines
     WHERE company_id = ${companyId}::uuid
       AND entry_date <= ${range.to}::date
       ${range.from ? Prisma.sql`AND entry_date >= ${range.from}::date` : Prisma.empty}
     GROUP BY account_id`);
  const out = new Map<string, Decimal>();
  for (const r of rows) {
    const net = new Decimal(r.d).minus(r.c);
    if (!net.isZero()) out.set(r.account_id, net);
  }
  if (basis === "CASH") {
    for (const adj of await cashAdjustments(tx, companyId)) {
      if (adj.date > range.to || (range.from && adj.date < range.from)) continue;
      const net = (out.get(adj.accountId) ?? ZERO).plus(adj.amount);
      if (net.isZero()) out.delete(adj.accountId);
      else out.set(adj.accountId, net);
    }
  }
  return out;
}

export interface BalancesAsAt {
  asOf: ISODate;
  fiscalYearStart: ISODate;
  /**
   * Debit-positive balance per account. Balance Sheet accounts: everything up
   * to the date. Income and expense accounts: the current fiscal year only,
   * because earlier years close automatically (I1).
   */
  balances: Map<string, Decimal>;
  /** Profit of all earlier fiscal years, CREDIT-POSITIVE. Belongs to Retained Earnings; no closing entry exists. */
  priorYearEarnings: Decimal;
  /** Profit of the current fiscal year to date, CREDIT-POSITIVE. */
  currentYearEarnings: Decimal;
}

/** Balances as at a date with the automatic year-end roll-forward applied (I1). */
export async function balancesAsAt(
  tx: Tx,
  companyId: string,
  accounts: ReportAccount[],
  asOf: ISODate,
  fiscalYearStartMonth: number,
  basis: Basis,
): Promise<BalancesAsAt> {
  const fyStart = fiscalYearStart(asOf, fiscalYearStartMonth);
  const [toDate, thisYear] = [
    await accountMovements(tx, companyId, { from: null, to: asOf }, basis),
    await accountMovements(tx, companyId, { from: fyStart, to: asOf }, basis),
  ];
  const balances = new Map<string, Decimal>();
  let priorYearDebit = ZERO;
  let currentYearDebit = ZERO;
  for (const a of accounts) {
    const all = toDate.get(a.id) ?? ZERO;
    if (!isProfitOrLoss(a)) {
      if (!all.isZero()) balances.set(a.id, all);
      continue;
    }
    const current = thisYear.get(a.id) ?? ZERO;
    priorYearDebit = priorYearDebit.plus(all.minus(current));
    currentYearDebit = currentYearDebit.plus(current);
    if (!current.isZero()) balances.set(a.id, current);
  }
  return {
    asOf,
    fiscalYearStart: fyStart,
    balances,
    priorYearEarnings: priorYearDebit.negated(),
    currentYearEarnings: currentYearDebit.negated(),
  };
}
