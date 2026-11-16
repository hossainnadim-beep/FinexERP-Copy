import { withCompany } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { assertLedgerIntegrity } from "@/ledger/integrity";
import { fiscalYearStart, parseISODate, type ISODate } from "@/ledger/dates";
import { type Decimal, ZERO } from "@/ledger/money";
import { InterlinkChecks } from "../engine/interlink";
import { accountMovements, isProfitOrLoss, loadReportAccounts, type ReportAccount } from "../engine/ledger-lines";
import { comparativeDate, type Compare } from "../engine/periods";
import { heading, line, loadPresentation, subtotal, type StatementRow } from "../engine/presentation";
import { equityAsAt, isOci, ociReserveItem } from "./equity";
import { ifrsProfitOrLossTx } from "./profit-or-loss";

/**
 * Statement of Financial Position — IAS 1 (CLAUDE.md G1). Accrual basis only.
 *
 * Assets and liabilities are split into non-current and current from each
 * account's own classification, and grouped by statement line item
 * (configuration, J3). Equity shows share capital, retained earnings (earlier
 * fiscal years), profit for the current fiscal year to date (until it
 * closes), and other reserves including accumulated OCI (decision Q10).
 *
 * An abnormal balance (a bank overdraft, a debtor in credit) is flagged and
 * left in its mapped line; nothing is reclassified automatically (Q16).
 *
 * Interlink checks (G), per column, before anything is returned:
 *   Total assets = Total equity and liabilities
 *   Profit for the period here = profit in the Statement of Profit or Loss
 *   Equity here = equity components calculated independently
 */
export interface FinancialPosition {
  basis: "ACCRUAL";
  columns: ISODate[];
  fiscalYearStarts: ISODate[];
  rows: StatementRow[];
  totalAssets: string[];
  totalEquity: string[];
  totalLiabilities: string[];
  totalEquityAndLiabilities: string[];
}

const add = (a: Decimal[], b: Decimal[]) => a.map((v, i) => v.plus(b[i]));

export async function getFinancialPosition(actor: Actor, params: { asOf: ISODate; compare?: Compare }): Promise<FinancialPosition> {
  assertCan(actor, "reports.view");
  parseISODate(params.asOf, "report date");
  const comparative = comparativeDate(params.asOf, params.compare ?? "PRIOR_YEAR");
  const columns = comparative ? [params.asOf, comparative] : [params.asOf];

  return withCompany(actor.companyId, async (tx) => {
    await assertLedgerIntegrity(tx, actor.companyId, params.asOf);
    const company = await tx.company.findUniqueOrThrow({
      where: { id: actor.companyId },
      select: { fiscalYearStartMonth: true, expenseAnalysis: true, ociPresentation: true },
    });
    const accounts = await loadReportAccounts(tx, actor.companyId);
    const presentation = await loadPresentation(tx);
    const fyStarts = columns.map((d) => fiscalYearStart(d, company.fiscalYearStartMonth));
    const balances: Map<string, Decimal>[] = [];
    const thisYear: Map<string, Decimal>[] = [];
    for (const [i, d] of columns.entries()) {
      balances.push(await accountMovements(tx, actor.companyId, { from: null, to: d }, "ACCRUAL"));
      thisYear.push(await accountMovements(tx, actor.companyId, { from: fyStarts[i], to: d }, "ACCRUAL"));
    }
    const zero = columns.map(() => ZERO);
    const sfpItems = presentation.ordered.filter((i) => i.statement === "SFP");

    /** Lines of one section: every SFP line item that has accounts of the class and current flag. */
    const section = (prefix: string, cls: "ASSET" | "LIABILITY", current: boolean, sign: 1 | -1) => {
      const rows: StatementRow[] = [];
      let totals = zero;
      for (const item of sfpItems) {
        // An account with no classification is treated as current.
        const l = line(`${prefix}:${item.code}`, item.label, accounts, balances, sign,
          (a) => a.accountClass === cls && a.lineItemCode === item.code && (a.isCurrent ?? true) === current, true);
        if (l.row.accounts.length === 0) continue;
        rows.push(l.row);
        totals = add(totals, l.totals);
      }
      return { rows, totals };
    };
    const nca = section("nca", "ASSET", false, 1);
    const ca = section("ca", "ASSET", true, 1);
    const ncl = section("ncl", "LIABILITY", false, -1);
    const cl = section("cl", "LIABILITY", true, -1);
    const totalAssets = add(nca.totals, ca.totals);
    const totalLiabilities = add(ncl.totals, cl.totals);

    // ── Equity ──
    // Posted equity accounts by line item; profit or loss and OCI are added to the component they accumulate in.
    const profitAccounts = (a: ReportAccount) => isProfitOrLoss(a) && !isOci(a, presentation);
    // Earlier fiscal years' profit: everything to date less the current year.
    const earlier = balances.map((b, i) => {
      const m = new Map<string, Decimal>();
      for (const a of accounts) if (profitAccounts(a)) m.set(a.id, (b.get(a.id) ?? ZERO).minus(thisYear[i].get(a.id) ?? ZERO));
      return m;
    });
    const sumOf = (maps: Map<string, Decimal>[], pick: (a: ReportAccount) => boolean) =>
      maps.map((m) => accounts.reduce((t, a) => (pick(a) ? t.minus(m.get(a.id) ?? ZERO) : t), ZERO));
    const earlierProfit = sumOf(earlier, profitAccounts);
    const currentProfit = sumOf(thisYear, profitAccounts);

    const equityRows: StatementRow[] = [];
    let totalEquity = zero;
    for (const item of sfpItems) {
      const posted = line(`eq:${item.code}`, item.label, accounts, balances, -1, (a) => a.accountClass === "EQUITY" && a.lineItemCode === item.code, true);
      // OCI accumulated in this line item (all years: a reserve does not close to retained earnings).
      const reserve = sumOf(balances, (a) => isOci(a, presentation) && ociReserveItem(a, presentation)?.code === item.code);
      let amounts = add(posted.totals, reserve);
      const isRetained = item.equityComponent === "RETAINED_EARNINGS";
      if (isRetained) {
        // OCI with no reserve mapping falls back to retained earnings.
        const unmapped = sumOf(balances, (a) => isOci(a, presentation) && ociReserveItem(a, presentation) === null);
        amounts = add(add(amounts, earlierProfit), unmapped);
      }
      // Calculated parts are listed beside the posted accounts so the note adds up to the line.
      const calculated = (name: string, v: Decimal[]) =>
        v.some((x) => !x.isZero()) ? [{ accountId: "", code: "", name, amounts: v.map((x) => x.toFixed(2)), abnormal: false }] : [];
      const parts = [
        ...posted.row.accounts,
        ...(isRetained ? calculated("Profit or loss of earlier fiscal years", earlierProfit) : []),
        ...calculated("Accumulated other comprehensive income", isRetained ? add(reserve, sumOf(balances, (a) => isOci(a, presentation) && ociReserveItem(a, presentation) === null)) : reserve),
      ];
      const used = posted.row.accounts.length > 0 || amounts.some((v) => !v.isZero());
      if (used) {
        equityRows.push({ ...posted.row, accounts: parts, amounts: amounts.map((v) => v.toFixed(2)) });
        totalEquity = add(totalEquity, amounts);
      }
      if (isRetained && currentProfit.some((v) => !v.isZero())) {
        equityRows.push(subtotal("eq:PROFIT", "Profit for the period", currentProfit));
        equityRows[equityRows.length - 1].kind = "line";
        totalEquity = add(totalEquity, currentProfit);
      }
    }
    const totalEquityAndLiabilities = add(totalEquity, totalLiabilities);

    // ── Interlink checks ──
    const checks = new InterlinkChecks("The Statement of Financial Position");
    for (const [i, d] of columns.entries()) {
      const at = `as at ${d}`;
      checks.equal("Total assets = Total equity and liabilities (an account may be mapped to a line item of the wrong statement)", at, totalAssets[i], totalEquityAndLiabilities[i]);
      const pl = await ifrsProfitOrLossTx(tx, actor.companyId, accounts, presentation, [{ from: fyStarts[i], to: d }], {
        analysis: company.expenseAnalysis, ociPresentation: company.ociPresentation,
      });
      checks.equal("Profit for the period = profit in the Statement of Profit or Loss", at, currentProfit[i], pl.profit[0]);
      const components = await equityAsAt(tx, actor.companyId, accounts, presentation, d);
      checks.equal("Total equity = share capital + retained earnings + other reserves", at, totalEquity[i],
        components.SHARE_CAPITAL.plus(components.RETAINED_EARNINGS).plus(components.OTHER_RESERVES));
    }
    checks.assert();

    const rows: StatementRow[] = [
      heading("assets", "Assets"),
      heading("nonCurrentAssets", "Non-current assets"), ...nca.rows, subtotal("totalNonCurrentAssets", "Total non-current assets", nca.totals),
      heading("currentAssets", "Current assets"), ...ca.rows, subtotal("totalCurrentAssets", "Total current assets", ca.totals),
      subtotal("totalAssets", "Total assets", totalAssets, "total"),
      heading("equityAndLiabilities", "Equity and liabilities"),
      heading("equity", "Equity"), ...equityRows, subtotal("totalEquity", "Total equity", totalEquity),
      heading("nonCurrentLiabilities", "Non-current liabilities"), ...ncl.rows, subtotal("totalNonCurrentLiabilities", "Total non-current liabilities", ncl.totals),
      heading("currentLiabilities", "Current liabilities"), ...cl.rows, subtotal("totalCurrentLiabilities", "Total current liabilities", cl.totals),
      subtotal("totalLiabilities", "Total liabilities", totalLiabilities),
      subtotal("totalEquityAndLiabilities", "Total equity and liabilities", totalEquityAndLiabilities, "total"),
    ];
    const f = (v: Decimal[]) => v.map((x) => x.toFixed(2));
    return {
      basis: "ACCRUAL", columns, fiscalYearStarts: fyStarts, rows,
      totalAssets: f(totalAssets), totalEquity: f(totalEquity), totalLiabilities: f(totalLiabilities), totalEquityAndLiabilities: f(totalEquityAndLiabilities),
    };
  });
}
