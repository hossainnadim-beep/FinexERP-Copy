import Link from "next/link";
import { NativeSelect } from "@/components/form";
import { IntegrityPanel } from "@/components/integrity-panel";
import { InterlinkPanel } from "@/components/reports/statement";
import { IntegrityError } from "@/ledger/integrity";
import { AppError } from "@/lib/errors";
import type { NumberFormat } from "@/lib/format";
import { InterlinkError } from "@/reports/engine/interlink";
import { COMPARE_OPTIONS, type Compare } from "@/reports/engine/periods";
import type { StatementRow } from "@/reports/engine/presentation";

/** Shared parts of the IFRS statement pages (IAS 1 layout, accrual only). */

export const IFRS_BASIS = "Accrual basis · IFRS (IAS 1)";

export interface ReportOutcome<T> {
  data: T | null;
  failure: IntegrityError | null;
  untied: InterlinkError | null;
  error: string | null;
}

/** Run a report; a failed integrity or interlink check replaces the statement instead of crashing the page (C3, G). */
export async function runReport<T>(fn: () => Promise<T>): Promise<ReportOutcome<T>> {
  try {
    return { data: await fn(), failure: null, untied: null, error: null };
  } catch (e) {
    if (e instanceof IntegrityError) return { data: null, failure: e, untied: null, error: null };
    if (e instanceof InterlinkError) return { data: null, failure: null, untied: e, error: null };
    if (e instanceof AppError) return { data: null, failure: null, untied: null, error: e.message };
    throw e;
  }
}

export function ReportProblems({
  outcome, companyId, numberFormat, dateFormat, report, money,
}: {
  outcome: ReportOutcome<unknown>; companyId: string; numberFormat: NumberFormat; dateFormat: string; report: string; money: (v: string) => string;
}) {
  return (
    <>
      {outcome.error ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{outcome.error}</p> : null}
      {outcome.failure ? <IntegrityPanel result={outcome.failure.result} companyId={companyId} numberFormat={numberFormat} dateFormat={dateFormat} blockedReport={report} /> : null}
      {outcome.untied ? <InterlinkPanel error={outcome.untied} money={money} /> : null}
    </>
  );
}

export function CompareSelect({ compare, asAt = false }: { compare: Compare; asAt?: boolean }) {
  return (
    <label className="grid gap-1 text-xs text-muted-foreground">
      Comparative
      <NativeSelect name="compare" defaultValue={compare} className="w-40">
        {COMPARE_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>{asAt && o.value === "PRIOR_PERIOD" ? "Previous month" : o.label}</option>
        ))}
      </NativeSelect>
    </label>
  );
}

/** IFRS convention: negative amounts in brackets, nil as a dash. */
export const bracketed = (format: (v: string) => string) => (v: string) =>
  v === "0.00" ? "–" : v.startsWith("-") ? `(${format(v.slice(1))})` : format(v);

/** Rows of an IAS 1 statement. A line links to its note, which lists the accounts behind it (J4). */
export function IfrsRows({ rows, money, noteHref }: { rows: StatementRow[]; money: (v: string) => string; noteHref?: (row: StatementRow) => string | null }) {
  return (
    <>
      {rows.map((r) => {
        if (r.kind === "heading") {
          return (
            <tr key={r.key}>
              <td colSpan={99} className="pt-4 pb-1 font-semibold">{r.label}</td>
            </tr>
          );
        }
        const href = r.kind === "line" && r.accounts.length > 0 ? noteHref?.(r) : null;
        const cls = r.kind === "total" ? "border-t-2 border-b-2 font-semibold" : r.kind === "subtotal" ? "border-t font-medium" : "";
        return (
          <tr key={r.key} className={cls} data-testid={`ifrs-${r.key}`}>
            <td className={`py-1 ${r.kind === "line" ? "pl-4" : ""}`}>
              {href ? <Link href={href} className="hover:underline">{r.label}</Link> : r.label}
              {r.abnormal ? (
                <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900" title="An account in this line has a balance on the opposite side to its normal balance. It is shown here and not reclassified.">
                  Abnormal balance
                </span>
              ) : null}
            </td>
            {r.amounts.map((a, i) => (
              <td key={i} className="w-44 py-1 text-right tabular-nums">{money(a)}</td>
            ))}
          </tr>
        );
      })}
    </>
  );
}

export function IfrsTable({ columns, testId, children }: { columns: string[]; testId: string; children: React.ReactNode }) {
  return (
    <table className="w-full text-sm" data-testid={testId}>
      <thead>
        <tr className="border-b text-xs text-muted-foreground">
          <th className="py-2 text-left font-normal" />
          {columns.map((c) => (
            <th key={c} className="w-44 py-2 text-right font-medium">{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}
