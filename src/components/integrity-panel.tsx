import Link from "next/link";
import type { IntegrityResult } from "@/ledger/integrity";
import { formatAmount, formatISODate, type NumberFormat } from "@/lib/format";

/**
 * Result of the ledger integrity check. When it fails, this replaces the
 * report: figures that do not tie are never shown, and no difference is plugged (C3).
 */
export function IntegrityPanel({
  result,
  companyId,
  numberFormat,
  dateFormat,
  blockedReport,
}: {
  result: IntegrityResult;
  companyId: string;
  numberFormat: NumberFormat;
  dateFormat: string;
  /** Set when shown in place of a report. */
  blockedReport?: string;
}) {
  const money = (v: string) => formatAmount(v, numberFormat);
  const PURCHASE_TYPES = ["BILL", "BILL_PAYMENT", "EXPENSE", "CHEQUE", "VENDOR_CREDIT"];
  const docHref = (type: string, id: string) =>
    type === "BANK_DEPOSIT" ? `/c/${companyId}/banking/deposits/${id}` : type === "TRANSFER" ? `/c/${companyId}/banking/transfers/${id}` : type === "JOURNAL" ? `/c/${companyId}/journals/${id}` : `/c/${companyId}/${PURCHASE_TYPES.includes(type) ? "purchases" : "sales"}/${id}`;
  const rows: [string, string][] = [
    ["Assets", result.assets],
    ["Liabilities", result.liabilities],
    ["Equity (as posted)", result.equity],
    ["Profit or loss not yet closed (income − expenses)", result.netIncome],
    ["Difference: Assets − (Liabilities + Equity + Profit)", result.equationDifference],
  ];
  return (
    <div className="grid max-w-4xl gap-4" data-testid="integrity-panel">
      <div
        role={result.ok ? "status" : "alert"}
        className={
          result.ok
            ? "rounded-lg border border-emerald-600/30 bg-emerald-50 p-4 text-sm text-emerald-900"
            : "rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
        }
      >
        {result.ok ? (
          <b>All checks passed. Assets = Liabilities + Equity, and total debits = total credits.</b>
        ) : (
          <>
            <b>{blockedReport ? `${blockedReport} cannot be produced: the ledger failed its integrity check.` : "The ledger failed its integrity check."}</b>
            <p className="mt-1">Reports are blocked until this is resolved. The difference is shown below and is never adjusted automatically.</p>
          </>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border bg-card p-4 text-sm">
          <h3 className="mb-2 font-medium">Accounting equation</h3>
          <table className="w-full">
            <tbody>
              {rows.map(([label, value], i) => (
                <tr key={label} className={i === rows.length - 1 ? "border-t font-medium" : ""}>
                  <td className="py-1 pr-2">{label}</td>
                  <td className="py-1 text-right tabular-nums">{money(value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="rounded-lg border bg-card p-4 text-sm">
          <h3 className="mb-2 font-medium">Trial balance</h3>
          <table className="w-full">
            <tbody>
              <tr><td className="py-1 pr-2">Total debits</td><td className="py-1 text-right tabular-nums">{money(result.trialBalanceDebits)}</td></tr>
              <tr><td className="py-1 pr-2">Total credits</td><td className="py-1 text-right tabular-nums">{money(result.trialBalanceCredits)}</td></tr>
              <tr className="border-t font-medium"><td className="py-1 pr-2">Difference</td><td className="py-1 text-right tabular-nums">{money(result.trialBalanceDifference)}</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-lg border bg-card p-4 text-sm" data-testid="ar-reconciliation">
        <h3 className="mb-2 font-medium">Accounts receivable: sub-ledger vs control account</h3>
        <table className="w-full">
          <tbody>
            <tr><td className="py-1 pr-2">AR control account (ledger)</td><td className="py-1 text-right tabular-nums">{money(result.receivables.control)}</td></tr>
            <tr><td className="py-1 pr-2">Open items (AR ageing)</td><td className="py-1 text-right tabular-nums">{money(result.receivables.subledger)}</td></tr>
            <tr className="border-t font-medium"><td className="py-1 pr-2">Difference</td><td className="py-1 text-right tabular-nums">{money(result.receivables.difference)}</td></tr>
          </tbody>
        </table>
        {result.receivables.mismatches.length ? (
          <ul className="mt-2 grid gap-1 text-destructive">
            {result.receivables.mismatches.map((m) => (
              <li key={m.customerId}>{m.name}: ledger {money(m.ledger)}, open items {money(m.openItems)}</li>
            ))}
          </ul>
        ) : null}
        {result.receivables.balanceIssues.length ? (
          <ul className="mt-2 grid gap-1 text-destructive">
            {result.receivables.balanceIssues.map((b) => (
              <li key={b.documentId}>
                <Link className="underline" href={docHref(b.type, b.documentId)}>{b.type.toLowerCase().replace("_", " ")} {b.docNo}</Link>: stored open balance {money(b.stored)}, expected {money(b.expected)}
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="rounded-lg border bg-card p-4 text-sm" data-testid="ap-reconciliation">
        <h3 className="mb-2 font-medium">Accounts payable: sub-ledger vs control account</h3>
        <table className="w-full">
          <tbody>
            <tr><td className="py-1 pr-2">AP control account (ledger)</td><td className="py-1 text-right tabular-nums">{money(result.payables.control)}</td></tr>
            <tr><td className="py-1 pr-2">Open items (AP ageing)</td><td className="py-1 text-right tabular-nums">{money(result.payables.subledger)}</td></tr>
            <tr className="border-t font-medium"><td className="py-1 pr-2">Difference</td><td className="py-1 text-right tabular-nums">{money(result.payables.difference)}</td></tr>
          </tbody>
        </table>
        {result.payables.mismatches.length ? (
          <ul className="mt-2 grid gap-1 text-destructive">
            {result.payables.mismatches.map((m) => (
              <li key={m.vendorId}>{m.name}: ledger {money(m.ledger)}, open items {money(m.openItems)}</li>
            ))}
          </ul>
        ) : null}
        {result.payables.balanceIssues.length ? (
          <ul className="mt-2 grid gap-1 text-destructive">
            {result.payables.balanceIssues.map((b) => (
              <li key={b.documentId}>
                <Link className="underline" href={docHref(b.type, b.documentId)}>{b.type.toLowerCase().replace("_", " ")} {b.docNo}</Link>: stored open balance {money(b.stored)}, expected {money(b.expected)}
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="rounded-lg border bg-card p-4 text-sm" data-testid="uf-reconciliation">
        <h3 className="mb-2 font-medium">Undeposited Funds: payments waiting to be deposited vs control account</h3>
        <table className="w-full">
          <tbody>
            <tr><td className="py-1 pr-2">Undeposited Funds account (ledger)</td><td className="py-1 text-right tabular-nums">{money(result.undepositedFunds.control)}</td></tr>
            <tr><td className="py-1 pr-2">Payments and receipts not yet deposited</td><td className="py-1 text-right tabular-nums">{money(result.undepositedFunds.subledger)}</td></tr>
            <tr className="border-t font-medium"><td className="py-1 pr-2">Difference</td><td className="py-1 text-right tabular-nums">{money(result.undepositedFunds.difference)}</td></tr>
          </tbody>
        </table>
      </div>

      <div className="rounded-lg border bg-card p-4 text-sm" data-testid="bank-reconciliation-check">
        <h3 className="mb-2 font-medium">Bank reconciliations</h3>
        {result.bankReconciliations.issues.length === 0 ? (
          <p className="text-muted-foreground">Every finished reconciliation still ties to its statement.</p>
        ) : (
          <ul className="grid gap-1 text-destructive">
            {result.bankReconciliations.issues.map((i, n) => <li key={n}>{i.accountName}: {i.problem}.</li>)}
          </ul>
        )}
      </div>

      {result.taxPostings.issues.length > 0 ? (
        <div className="rounded-lg border bg-card p-4 text-sm" data-testid="tax-postings-check">
          <h3 className="mb-2 font-medium">Tax accounts do not agree with the tax lines</h3>
          <ul className="grid gap-1 text-destructive">
            {result.taxPostings.issues.map((d) => (
              <li key={`${d.documentId}-${d.problem}`}>
                <Link className="underline" href={docHref(d.documentType, d.documentId)}>{d.documentType.toLowerCase()} {d.docNo}</Link>: {d.problem}.
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {result.unbalancedEntries.length > 0 ? (
        <div className="rounded-lg border bg-card p-4 text-sm">
          <h3 className="mb-2 font-medium">Entries causing the difference</h3>
          <ul className="grid gap-1">
            {result.unbalancedEntries.map((e) => (
              <li key={e.entryId}>
                Entry {e.entryNo} dated {formatISODate(e.entryDate, dateFormat)}
                {e.docNo ? (
                  <> (<Link className="underline" href={docHref(e.documentType, e.documentId)}>{e.documentType.toLowerCase()} {e.docNo}</Link>)</>
                ) : null}
                : {e.problem}.
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {result.documentLinkIssues.length > 0 ? (
        <div className="rounded-lg border bg-card p-4 text-sm">
          <h3 className="mb-2 font-medium">Documents not properly linked to the ledger</h3>
          <ul className="grid gap-1">
            {result.documentLinkIssues.map((d) => (
              <li key={d.documentId}>
                <Link className="underline" href={docHref(d.documentType, d.documentId)}>{d.documentType.toLowerCase()} {d.docNo}</Link> {d.problem}.
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
