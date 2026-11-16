import { withCompany } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { assertLedgerIntegrity } from "@/ledger/integrity";
import { parseISODate, type ISODate } from "@/ledger/dates";
import { type Decimal, ZERO } from "@/ledger/money";
import { InterlinkChecks } from "../engine/interlink";
import { balancesAsAt, loadReportAccounts, type BalancesAsAt, type Basis } from "../engine/ledger-lines";
import { comparativeDate, type Compare } from "../engine/periods";
import { addAll, BS_LAYOUT, buildGroup, fixed, zeros, type LayoutGroup, type ReportGroup } from "./layout";
import { profitAndLossTx } from "./profit-and-loss";

/**
 * Balance Sheet — management report in QuickBooks Online layout.
 *
 * Equity shows Retained Earnings (posted balance plus the profit of all
 * earlier fiscal years, which close automatically — I1) and Net Income (the
 * current fiscal year to date). Neither is a posted closing entry.
 *
 * Interlink checks (G), per column, before anything is returned:
 *   Total Assets = Total Liabilities + Total Equity
 *   Net Income here = Net Income on the Profit and Loss for the fiscal year to date
 */
export interface BalanceSheet {
  basis: Basis;
  /** "As at" date of each column; the first is the date asked for. */
  columns: ISODate[];
  /** Fiscal year start for each column (the Net Income row covers from here to the column date). */
  fiscalYearStarts: ISODate[];
  currentAssets: ReportGroup[];
  totalCurrentAssets: string[];
  fixedAssets: ReportGroup;
  otherAssets: ReportGroup;
  totalAssets: string[];
  currentLiabilities: ReportGroup[];
  totalCurrentLiabilities: string[];
  longTermLiabilities: ReportGroup;
  totalLiabilities: string[];
  equity: ReportGroup;
  totalEquity: string[];
  totalLiabilitiesAndEquity: string[];
}

export async function getBalanceSheet(
  actor: Actor,
  params: { asOf: ISODate; compare?: Compare; basis?: Basis },
): Promise<BalanceSheet> {
  assertCan(actor, "reports.view");
  parseISODate(params.asOf, "report date");
  const basis = params.basis ?? "ACCRUAL";
  const comparative = comparativeDate(params.asOf, params.compare ?? "NONE");
  const columns = comparative ? [params.asOf, comparative] : [params.asOf];

  return withCompany(actor.companyId, async (tx) => {
    await assertLedgerIntegrity(tx, actor.companyId, params.asOf);
    const company = await tx.company.findUniqueOrThrow({
      where: { id: actor.companyId },
      select: { fiscalYearStartMonth: true },
    });
    const accounts = await loadReportAccounts(tx, actor.companyId, basis);
    const asAt: BalancesAsAt[] = [];
    for (const date of columns) {
      asAt.push(await balancesAsAt(tx, actor.companyId, accounts, date, company.fiscalYearStartMonth, basis));
    }
    const balances = asAt.map((b) => b.balances);
    const n = columns.length;

    const groups = (layout: LayoutGroup[], positive: "DEBIT" | "CREDIT") => {
      const built = layout.map((g) => buildGroup(g, accounts, balances, positive));
      return { groups: built.map((b) => b.group), totals: built.reduce((t, b) => addAll(t, b.totals), zeros(n)) };
    };
    const currentAssets = groups(BS_LAYOUT.currentAssets, "DEBIT");
    const fixedAssets = buildGroup(BS_LAYOUT.fixedAssets, accounts, balances, "DEBIT");
    const otherAssets = buildGroup(BS_LAYOUT.otherAssets, accounts, balances, "DEBIT");
    const totalAssets = addAll(addAll(currentAssets.totals, fixedAssets.totals), otherAssets.totals);

    const currentLiabilities = groups(BS_LAYOUT.currentLiabilities, "CREDIT");
    const longTerm = buildGroup(BS_LAYOUT.longTermLiabilities, accounts, balances, "CREDIT");
    const totalLiabilities = addAll(currentLiabilities.totals, longTerm.totals);

    // Earlier years' profit is added to the Retained Earnings system account (debit-positive, so negated).
    const equity = buildGroup(BS_LAYOUT.equity, accounts, balances, "CREDIT", (a, i) =>
      a.systemRole === "RETAINED_EARNINGS" ? asAt[i].priorYearEarnings.negated() : ZERO,
    );
    const netIncome = asAt.map((b) => b.currentYearEarnings);
    if (netIncome.some((v) => !v.isZero())) {
      equity.group.rows.push({ accountId: null, code: "", name: "Net Income", depth: 0, amounts: fixed(netIncome), abnormal: false });
    }
    const totalEquity = addAll(equity.totals, netIncome);
    equity.group.totals = fixed(totalEquity);
    const totalLiabilitiesAndEquity = addAll(totalLiabilities, totalEquity);

    const checks = new InterlinkChecks("The Balance Sheet");
    const profit: Decimal[] = [];
    for (const [i, date] of columns.entries()) {
      const pl = await profitAndLossTx(tx, actor.companyId, accounts, [{ from: asAt[i].fiscalYearStart, to: date }], basis);
      profit.push(pl.netIncome[0]);
      checks.equal("Total Assets = Total Liabilities + Total Equity", `as at ${date}`, totalAssets[i], totalLiabilitiesAndEquity[i]);
      checks.equal("Net Income on the Balance Sheet = Net Income on the Profit and Loss", `as at ${date}`, netIncome[i], profit[i]);
    }
    checks.assert();

    return {
      basis,
      columns,
      fiscalYearStarts: asAt.map((b) => b.fiscalYearStart),
      currentAssets: currentAssets.groups,
      totalCurrentAssets: fixed(currentAssets.totals),
      fixedAssets: fixedAssets.group,
      otherAssets: otherAssets.group,
      totalAssets: fixed(totalAssets),
      currentLiabilities: currentLiabilities.groups,
      totalCurrentLiabilities: fixed(currentLiabilities.totals),
      longTermLiabilities: longTerm.group,
      totalLiabilities: fixed(totalLiabilities),
      equity: equity.group,
      totalEquity: fixed(totalEquity),
      totalLiabilitiesAndEquity: fixed(totalLiabilitiesAndEquity),
    };
  });
}
