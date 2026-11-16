import { withCompany } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { assertLedgerIntegrity } from "@/ledger/integrity";
import { addDays, type ISODate } from "@/ledger/dates";
import { type Decimal, ZERO } from "@/ledger/money";
import { InterlinkChecks } from "../engine/interlink";
import { accountMovements, loadReportAccounts } from "../engine/ledger-lines";
import { comparativeRange, validateRange, type Compare, type DateRange } from "../engine/periods";
import { EQUITY_COMPONENTS, loadPresentation, type EquityComponent } from "../engine/presentation";
import { equityAsAt, equityComponentOf, isOci } from "./equity";
import { ifrsProfitOrLossTx } from "./profit-or-loss";

/**
 * Statement of Changes in Equity — IAS 1 (CLAUDE.md G4). Accrual basis only.
 *
 *   Opening balance + Profit for the period + Other comprehensive income
 *   + Capital introduced − Dividends and drawings ± Prior-period adjustments
 *   ± Other movements = Closing balance,   per equity component.
 *
 * How a movement on an EQUITY account is classified (from the account, never its name):
 *   - the Retained Earnings system account  → Prior-period adjustments (IAS 8:
 *     corrections adjust opening retained earnings, not current profit);
 *   - an equity account with a debit normal balance (drawings, dividends — B) → Dividends and drawings;
 *   - an account in the share capital component → Capital introduced;
 *   - anything else → Other movements in reserves.
 *
 * Interlink checks (G), per period:
 *   Profit here = profit in the Statement of Profit or Loss
 *   OCI here = OCI in the Statement of Comprehensive Income
 *   Closing balance of each component = that component in the Statement of Financial Position
 */
export type EquityRowKey = "opening" | "profit" | "oci" | "capitalIntroduced" | "dividends" | "priorPeriodAdjustments" | "otherMovements" | "closing";

export interface EquityRow {
  key: EquityRowKey;
  label: string;
  /** One amount per component, in the order of `components`, then the total. Credit-positive. */
  amounts: string[];
}

export interface ChangesInEquity {
  basis: "ACCRUAL";
  components: { key: EquityComponent; label: string }[];
  /** The period asked for first, then the comparative period. */
  periods: { range: DateRange; rows: EquityRow[] }[];
}

type Amounts = Record<EquityComponent, Decimal>;
const blank = (): Amounts => ({ SHARE_CAPITAL: ZERO, RETAINED_EARNINGS: ZERO, OTHER_RESERVES: ZERO });

export async function getChangesInEquity(actor: Actor, params: { from: ISODate; to: ISODate; compare?: Compare }): Promise<ChangesInEquity> {
  assertCan(actor, "reports.view");
  const range = { from: params.from, to: params.to };
  validateRange(range);
  const comparative = comparativeRange(range, params.compare ?? "PRIOR_YEAR");
  const ranges = comparative ? [range, comparative] : [range];

  return withCompany(actor.companyId, async (tx) => {
    await assertLedgerIntegrity(tx, actor.companyId, params.to);
    const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { expenseAnalysis: true, ociPresentation: true } });
    const accounts = await loadReportAccounts(tx, actor.companyId);
    const presentation = await loadPresentation(tx);
    const components = EQUITY_COMPONENTS.map((key) => ({ key, label: presentation.ordered.find((i) => i.equityComponent === key)?.label ?? key }));
    const checks = new InterlinkChecks("The Statement of Changes in Equity");
    const periods: ChangesInEquity["periods"] = [];

    for (const r of ranges) {
      const opening = await equityAsAt(tx, actor.companyId, accounts, presentation, addDays(r.from, -1));
      const movements = await accountMovements(tx, actor.companyId, r, "ACCRUAL");
      const rows: Record<Exclude<EquityRowKey, "opening" | "closing">, Amounts> = {
        profit: blank(), oci: blank(), capitalIntroduced: blank(), dividends: blank(), priorPeriodAdjustments: blank(), otherMovements: blank(),
      };
      for (const a of accounts) {
        const component = equityComponentOf(a, presentation);
        const amount = (movements.get(a.id) ?? ZERO).negated(); // credit-positive
        if (!component || amount.isZero()) continue;
        const key =
          a.accountClass !== "EQUITY" ? (isOci(a, presentation) ? "oci" : "profit")
          : a.systemRole === "RETAINED_EARNINGS" ? "priorPeriodAdjustments"
          : a.normalSide === "DEBIT" ? "dividends"
          : component === "SHARE_CAPITAL" ? "capitalIntroduced"
          : "otherMovements";
        rows[key][component] = rows[key][component].plus(amount);
      }
      const closing = blank();
      for (const c of EQUITY_COMPONENTS) closing[c] = Object.values(rows).reduce((t, row) => t.plus(row[c]), opening[c]);

      const period = `${r.from} to ${r.to}`;
      const pl = await ifrsProfitOrLossTx(tx, actor.companyId, accounts, presentation, [r], { analysis: company.expenseAnalysis, ociPresentation: company.ociPresentation });
      const total = (a: Amounts) => EQUITY_COMPONENTS.reduce((t, c) => t.plus(a[c]), ZERO);
      checks.equal("Profit for the period = profit in the Statement of Profit or Loss", period, total(rows.profit), pl.profit[0]);
      checks.equal("Other comprehensive income = OCI in the Statement of Comprehensive Income", period, total(rows.oci), pl.oci[0]);
      const position = await equityAsAt(tx, actor.companyId, accounts, presentation, r.to);
      for (const c of components) checks.equal(`Closing ${c.label.toLowerCase()} = the Statement of Financial Position`, period, closing[c.key], position[c.key]);

      const out = (key: EquityRowKey, label: string, a: Amounts): EquityRow => ({ key, label, amounts: [...EQUITY_COMPONENTS.map((c) => a[c].toFixed(2)), total(a).toFixed(2)] });
      const used = (a: Amounts) => EQUITY_COMPONENTS.some((c) => !a[c].isZero());
      periods.push({
        range: r,
        rows: [
          out("opening", "Opening balance", opening),
          out("profit", "Profit for the period", rows.profit),
          out("oci", "Other comprehensive income", rows.oci),
          ...(used(rows.capitalIntroduced) ? [out("capitalIntroduced", "Capital introduced", rows.capitalIntroduced)] : []),
          ...(used(rows.dividends) ? [out("dividends", "Dividends and drawings", rows.dividends)] : []),
          ...(used(rows.priorPeriodAdjustments) ? [out("priorPeriodAdjustments", "Prior-period adjustments", rows.priorPeriodAdjustments)] : []),
          ...(used(rows.otherMovements) ? [out("otherMovements", "Other movements in reserves", rows.otherMovements)] : []),
          out("closing", "Closing balance", closing),
        ],
      });
    }
    checks.assert();
    return { basis: "ACCRUAL", components, periods };
  });
}
