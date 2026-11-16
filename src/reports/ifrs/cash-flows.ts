import { Prisma, withCompany, type Tx } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { assertLedgerIntegrity } from "@/ledger/integrity";
import { addDays, type ISODate } from "@/ledger/dates";
import { Decimal, ZERO } from "@/ledger/money";
import { InterlinkChecks } from "../engine/interlink";
import { accountMovements, isProfitOrLoss, loadReportAccounts, type ReportAccount } from "../engine/ledger-lines";
import { comparativeRange, validateRange, type Compare, type DateRange } from "../engine/periods";
import { heading, loadPresentation, subtotal, type StatementRow } from "../engine/presentation";
import { isOci } from "./equity";
import { ifrsProfitOrLossTx } from "./profit-or-loss";

/**
 * Statement of Cash Flows — IAS 7 (CLAUDE.md G5). Derived from the ledger only.
 *
 * HOW A CASH FLOW IS FOUND
 * A journal entry moves cash when its lines to cash and cash equivalent
 * accounts do not net to nil. In such an entry every other line explains
 * part of the cash movement, and is classified by ITS account:
 *   - the account's cash flow classification (operating / investing / financing — D2);
 *   - interest paid, interest received, dividends received and dividends
 *     paid follow the company's policy setting, applied the same way every period;
 *   - income taxes are always operating.
 * An entry that does not move cash (an invoice, depreciation, a revaluation)
 * is not a cash flow. The three classes therefore add up to the change in
 * cash exactly, and both methods give the same totals.
 *
 * INDIRECT METHOD (default): profit before tax, adjusted for non-cash items
 * and for items shown elsewhere, then changes in working capital, then
 * interest, dividends and income taxes paid. It is a reconciliation of the
 * same operating total, and it is checked against it.
 *
 * DIRECT METHOD: receipts from customers and payments to suppliers and
 * employees, from the same entries.
 *
 * Known limit: an asset bought on a bill and paid later shows as an operating
 * payment, because the cash line is explained by Accounts Payable.
 */
export type CashFlowMethod = "INDIRECT" | "DIRECT";
type FlowClass = "OPERATING" | "INVESTING" | "FINANCING";

export interface CashFlows {
  basis: "ACCRUAL";
  method: CashFlowMethod;
  columns: DateRange[];
  rows: StatementRow[];
  netOperating: string[];
  netInvesting: string[];
  netFinancing: string[];
  netChange: string[];
  openingCash: string[];
  closingCash: string[];
}

interface Policy {
  interestPaidClass: string;
  interestReceivedClass: string;
  dividendsReceivedClass: string;
  dividendsPaidClass: string;
}

const isCash = (a: ReportAccount) => a.cashflowClass === "CASH_EQUIVALENT";
const add = (a: Decimal[], b: Decimal[]) => a.map((v, i) => v.plus(b[i]));
const SEPARATE_LABEL: Record<string, string> = {
  INTEREST_PAID: "Interest paid",
  INTEREST_RECEIVED: "Interest received",
  DIVIDENDS_RECEIVED: "Dividends received",
  DIVIDENDS_PAID: "Dividends paid",
  INCOME_TAX: "Income taxes paid",
};
const CLASS_LABEL: Record<FlowClass, string> = { OPERATING: "operating", INVESTING: "investing", FINANCING: "financing" };

/** Net movement per account (debit-positive) of the lines that sit in entries which moved cash. */
async function cashEntryMovements(tx: Tx, companyId: string, range: DateRange): Promise<Map<string, Decimal>> {
  const rows = await tx.$queryRaw<{ account_id: string; m: string }[]>(Prisma.sql`
    WITH moved AS (
      SELECT l.journal_entry_id AS id
        FROM journal_lines l
        JOIN accounts a ON a.id = l.account_id
       WHERE l.company_id = ${companyId}::uuid
         AND l.entry_date >= ${range.from}::date AND l.entry_date <= ${range.to}::date
       GROUP BY l.journal_entry_id
      HAVING sum(CASE WHEN a.cashflow_class::text = 'CASH_EQUIVALENT' THEN l.home_debit - l.home_credit ELSE 0 END) <> 0
    )
    SELECT l.account_id, sum(l.home_debit - l.home_credit)::text AS m
      FROM journal_lines l
      JOIN moved ON moved.id = l.journal_entry_id
     WHERE l.company_id = ${companyId}::uuid
     GROUP BY l.account_id`);
  return new Map(rows.map((r) => [r.account_id, new Decimal(r.m)]));
}

export async function getCashFlows(
  actor: Actor,
  params: { from: ISODate; to: ISODate; compare?: Compare; method?: CashFlowMethod },
): Promise<CashFlows> {
  assertCan(actor, "reports.view");
  const range = { from: params.from, to: params.to };
  validateRange(range);
  const method = params.method ?? "INDIRECT";
  const comparative = comparativeRange(range, params.compare ?? "PRIOR_YEAR");
  const columns = comparative ? [range, comparative] : [range];

  return withCompany(actor.companyId, async (tx) => {
    await assertLedgerIntegrity(tx, actor.companyId, params.to);
    const company = await tx.company.findUniqueOrThrow({
      where: { id: actor.companyId },
      select: { interestPaidClass: true, interestReceivedClass: true, dividendsReceivedClass: true, dividendsPaidClass: true, expenseAnalysis: true, ociPresentation: true },
    });
    const accounts = await loadReportAccounts(tx, actor.companyId);
    const presentation = await loadPresentation(tx);
    const zero = columns.map(() => ZERO);

    // Per account and column, signed as a cash flow (positive = cash in):
    //   total = − movement;  cash = the part in entries that moved cash;  non = the rest.
    const total = new Map<string, Decimal[]>();
    const cash = new Map<string, Decimal[]>();
    const cashChange: Decimal[] = [];
    const opening: Decimal[] = [];
    const closing: Decimal[] = [];
    for (const [i, c] of columns.entries()) {
      const all = await accountMovements(tx, actor.companyId, c, "ACCRUAL");
      const moved = await cashEntryMovements(tx, actor.companyId, c);
      const before = await accountMovements(tx, actor.companyId, { from: null, to: addDays(c.from, -1) }, "ACCRUAL");
      let change = ZERO;
      let open = ZERO;
      for (const a of accounts) {
        if (isCash(a)) {
          change = change.plus(all.get(a.id) ?? ZERO);
          open = open.plus(before.get(a.id) ?? ZERO);
          continue;
        }
        const set = (m: Map<string, Decimal[]>, v: Decimal | undefined) => {
          if (!v || v.isZero()) return;
          const arr = m.get(a.id) ?? columns.map(() => ZERO);
          arr[i] = v.negated();
          m.set(a.id, arr);
        };
        set(total, all.get(a.id));
        set(cash, moved.get(a.id));
      }
      cashChange.push(change);
      opening.push(open);
      closing.push(open.plus(change));
    }
    const T = (a: ReportAccount) => total.get(a.id) ?? zero;
    const C = (a: ReportAccount) => cash.get(a.id) ?? zero;
    const N = (a: ReportAccount) => T(a).map((v, i) => v.minus(C(a)[i])); // non-cash part

    // ── Classification ──
    const item = (a: ReportAccount) => presentation.lineItems.get(a.lineItemCode);
    const isTax = (a: ReportAccount) => (isProfitOrLoss(a) ? item(a)?.plGroup === "INCOME_TAX_EXPENSE" : a.cashflowTag === "INCOME_TAX");
    const inPbt = (a: ReportAccount) => isProfitOrLoss(a) && !isOci(a, presentation) && !isTax(a);
    const policy: Policy = company;
    const flowClass = (a: ReportAccount): FlowClass => {
      if (isTax(a)) return "OPERATING"; // G5
      const byPolicy =
        a.cashflowTag === "INTEREST_PAID" ? policy.interestPaidClass
        : a.cashflowTag === "INTEREST_RECEIVED" ? policy.interestReceivedClass
        : a.cashflowTag === "DIVIDENDS_RECEIVED" ? policy.dividendsReceivedClass
        : a.cashflowTag === "DIVIDENDS_PAID" ? policy.dividendsPaidClass
        : a.cashflowClass;
      return byPolicy === "INVESTING" || byPolicy === "FINANCING" ? byPolicy : "OPERATING";
    };
    /** Shown on its own line: interest, dividends, income taxes. Returns the line key, or null. */
    const separate = (a: ReportAccount): string | null => (isTax(a) ? "INCOME_TAX" : a.cashflowTag in SEPARATE_LABEL ? a.cashflowTag : null);
    const flows = accounts.filter((a) => !isCash(a) && (total.has(a.id) || cash.has(a.id)));

    /** A statement line from accounts and the amounts each contributes. */
    const build = (key: string, label: string, picked: ReportAccount[], amountsOf: (a: ReportAccount) => Decimal[]) => {
      let totals = zero;
      const list: StatementRow["accounts"] = [];
      for (const a of picked) {
        const v = amountsOf(a);
        if (v.every((x) => x.isZero())) continue;
        totals = add(totals, v);
        list.push({ accountId: a.id, code: a.code, name: a.name, amounts: v.map((x) => x.toFixed(2)), abnormal: false });
      }
      const row: StatementRow = { kind: "line", key, label, amounts: totals.map((t) => t.toFixed(2)), accounts: list, abnormal: false };
      return { row, totals, used: list.length > 0 };
    };
    /** Lines grouped by a key (keeping first-seen order). */
    const grouped = (picked: ReportAccount[], keyOf: (a: ReportAccount) => { key: string; label: string }, amountsOf: (a: ReportAccount) => Decimal[]) => {
      const groups = new Map<string, { label: string; accounts: ReportAccount[] }>();
      for (const a of picked) {
        const k = keyOf(a);
        const g = groups.get(k.key) ?? { label: k.label, accounts: [] };
        g.accounts.push(a);
        groups.set(k.key, g);
      }
      // A group whose accounts cancel out (e.g. tax expense accrued to tax payable) is not a line.
      return [...groups.entries()].map(([key, g]) => build(key, g.label, g.accounts, amountsOf)).filter((l) => l.used && l.totals.some((t) => !t.isZero()));
    };
    const sum = (lines: { totals: Decimal[] }[]) => lines.reduce((t, l) => add(t, l.totals), zero);
    const itemLabel = (a: ReportAccount) => item(a)?.label ?? a.name;
    const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

    // ── Operating activities ──
    const operating = flows.filter((a) => flowClass(a) === "OPERATING");
    const separateOperating = grouped(operating.filter((a) => separate(a)), (a) => ({ key: `op:${separate(a)}`, label: SEPARATE_LABEL[separate(a)!] }), C);
    const trueOperating = operating.reduce((t, a) => add(t, C(a)), zero);
    const rows: StatementRow[] = [heading("operating", "Cash flows from operating activities")];
    let netOperating: Decimal[];

    if (method === "INDIRECT") {
      const pbt = build("profitBeforeTax", "Profit before tax", flows.filter(inPbt), T);
      // Profit or loss items whose cash is shown on its own line or in another class: take the cash part out.
      const shownElsewhere = grouped(
        flows.filter((a) => inPbt(a) && (flowClass(a) !== "OPERATING" || separate(a))),
        (a) => (separate(a)
          ? { key: `adj:${separate(a)}`, label: `${itemLabel(a)}: cash shown as ${lower(SEPARATE_LABEL[separate(a)!])}` }
          : { key: `adj:pl:${a.lineItemCode}:${flowClass(a)}`, label: `${itemLabel(a)}: cash shown under ${CLASS_LABEL[flowClass(a)]} activities` }),
        (a) => C(a).map((v) => v.negated()),
      );
      // Non-cash movements in accounts that are not operating (depreciation, revaluation, an asset bought on credit).
      const nonCash = grouped(
        flows.filter((a) => !inPbt(a) && flowClass(a) !== "OPERATING"),
        (a) => (a.cashflowTag === "DEPRECIATION_AMORTISATION"
          ? { key: "adj:depreciation", label: "Depreciation and amortisation" }
          : { key: `adj:noncash:${a.lineItemCode}`, label: `Non-cash movements in ${lower(itemLabel(a))}` }),
        N,
      );
      const oci = build("adj:oci", "Items recognised in other comprehensive income", operating.filter((a) => isOci(a, presentation)), T);
      // Interest, dividend and tax balances: the part that did not move cash (an accrual against another account).
      const separateNonCash = grouped(
        operating.filter((a) => !inPbt(a) && separate(a)),
        (a) => ({ key: `adj:noncash:${separate(a)}`, label: `Non-cash movements in ${lower(SEPARATE_LABEL[separate(a)!]).replace(" paid", "").replace(" received", "")} balances` }),
        N,
      );
      const adjustments = [...nonCash, ...shownElsewhere, ...(oci.used ? [oci] : []), ...separateNonCash];
      const workingCapital = grouped(
        operating.filter((a) => !isProfitOrLoss(a) && !separate(a)),
        (a) => ({ key: `wc:${a.lineItemCode}`, label: `Change in ${lower(itemLabel(a))}` }),
        T,
      );
      const generated = add(add(pbt.totals, sum(adjustments)), sum(workingCapital));
      netOperating = add(generated, sum(separateOperating));
      rows.push(pbt.row);
      if (adjustments.length > 0) rows.push(heading("adjustments", "Adjustments for:"), ...adjustments.map((l) => l.row));
      if (workingCapital.length > 0) rows.push(heading("workingCapital", "Changes in working capital:"), ...workingCapital.map((l) => l.row));
      rows.push(subtotal("cashGeneratedFromOperations", "Cash generated from operations", generated));
    } else {
      const plain = operating.filter((a) => !separate(a));
      const fromCustomers = (a: ReportAccount) => a.accountClass === "INCOME" || a.typeCode === "ACCOUNTS_RECEIVABLE";
      const receipts = build("receiptsFromCustomers", "Cash receipts from customers", plain.filter(fromCustomers), C);
      const payments = build("paymentsToSuppliersAndEmployees", "Cash paid to suppliers and employees", plain.filter((a) => !fromCustomers(a)), C);
      const generated = add(receipts.totals, payments.totals);
      netOperating = add(generated, sum(separateOperating));
      rows.push(receipts.row, payments.row, subtotal("cashGeneratedFromOperations", "Cash generated from operations", generated));
    }
    rows.push(...separateOperating.map((l) => l.row), subtotal("netOperating", "Net cash from operating activities", netOperating));

    // ── Investing and financing activities ──
    const section = (cls: "INVESTING" | "FINANCING") => {
      const lines = grouped(
        flows.filter((a) => flowClass(a) === cls),
        (a) => {
          if (separate(a)) return { key: `${cls}:${separate(a)}`, label: SEPARATE_LABEL[separate(a)!] };
          const inflow = (C(a).find((v) => !v.isZero()) ?? ZERO).isPositive();
          const name = lower(itemLabel(a));
          const label =
            a.accountClass === "ASSET" ? (inflow ? `Proceeds from disposal of ${name}` : `Purchase of ${name}`)
            : a.accountClass === "LIABILITY" ? (inflow ? `Proceeds from ${name}` : `Repayment of ${name}`)
            : a.accountClass === "EQUITY" ? (inflow ? `Proceeds from issue of ${name}` : `Payments to owners: ${name}`)
            : `${itemLabel(a)} (cash)`;
          return { key: `${cls}:${a.lineItemCode}:${inflow ? "in" : "out"}`, label };
        },
        C,
      );
      return { rows: lines.map((l) => l.row), totals: sum(lines) };
    };
    const investing = section("INVESTING");
    const financing = section("FINANCING");
    const netChange = add(add(netOperating, investing.totals), financing.totals);
    rows.push(
      heading("investing", "Cash flows from investing activities"), ...investing.rows, subtotal("netInvesting", "Net cash from investing activities", investing.totals),
      heading("financing", "Cash flows from financing activities"), ...financing.rows, subtotal("netFinancing", "Net cash from financing activities", financing.totals),
      subtotal("netChange", "Net increase / (decrease) in cash and cash equivalents", netChange, "total"),
      subtotal("openingCash", "Cash and cash equivalents at the beginning of the period", opening),
      subtotal("closingCash", "Cash and cash equivalents at the end of the period", closing, "total"),
    );

    // ── Interlink checks (G) ──
    const checks = new InterlinkChecks("The Statement of Cash Flows");
    for (const [i, c] of columns.entries()) {
      const period = `${c.from} to ${c.to}`;
      checks.equal("Operating activities = operating cash movements in the ledger", period, netOperating[i], trueOperating[i]);
      checks.equal("Operating + investing + financing = change in cash and cash equivalents", period, netChange[i], cashChange[i]);
      checks.equal("Opening cash + net change = closing cash", period, opening[i].plus(netChange[i]), closing[i]);
      const balance = await accountMovements(tx, actor.companyId, { from: null, to: c.to }, "ACCRUAL");
      checks.equal("Closing cash = cash and cash equivalents in the ledger at the period end", period, closing[i],
        accounts.reduce((t, a) => (isCash(a) ? t.plus(balance.get(a.id) ?? ZERO) : t), ZERO));
      if (method === "INDIRECT") {
        const pl = await ifrsProfitOrLossTx(tx, actor.companyId, accounts, presentation, [c], { analysis: company.expenseAnalysis, ociPresentation: company.ociPresentation });
        const pbt = flows.filter(inPbt).reduce((t, a) => t.plus(T(a)[i]), ZERO);
        const tax = flows.filter((a) => isProfitOrLoss(a) && isTax(a)).reduce((t, a) => t.plus(T(a)[i]), ZERO);
        checks.equal("Profit before tax less income tax = profit in the Statement of Profit or Loss", period, pbt.plus(tax), pl.profit[0]);
      }
    }
    checks.assert();

    const f = (v: Decimal[]) => v.map((x) => x.toFixed(2));
    return {
      basis: "ACCRUAL", method, columns, rows,
      netOperating: f(netOperating), netInvesting: f(investing.totals), netFinancing: f(financing.totals),
      netChange: f(netChange), openingCash: f(opening), closingCash: f(closing),
    };
  });
}
