import Link from "next/link";
import { NativeSelect } from "@/components/form";
import type { InterlinkError } from "@/reports/engine/interlink";
import type { ReportGroup, ReportRow } from "@/reports/management/layout";

/** Shared table parts for the management statements (Profit and Loss, Balance Sheet). */

/** Cash/Accrual toggle (H2): overrides the company's default accounting method for this run. */
export function BasisSelect({ basis }: { basis: "ACCRUAL" | "CASH" }) {
  return (
    <label className="grid gap-1 text-xs text-muted-foreground">
      Accounting method
      <NativeSelect name="basis" defaultValue={basis} className="w-28">
        <option value="ACCRUAL">Accrual</option>
        <option value="CASH">Cash</option>
      </NativeSelect>
    </label>
  );
}

/** Shown under every cash-basis report (H9): a management view, never an IFRS statement. */
export function CashBasisNote({ basis }: { basis: "ACCRUAL" | "CASH" }) {
  if (basis !== "CASH") return null;
  return (
    <p className="mt-2 text-xs text-muted-foreground" data-testid="cash-basis-note">
      Cash basis is a management report calculated from the accrual ledger: invoices and bills count when, and to the extent that, they are paid. It is not an IFRS statement.
    </p>
  );
}

type Money = (value: string) => string;

export function StatementTable({ columns, testId, children }: { columns: string[]; testId: string; children: React.ReactNode }) {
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

export function HeadingRow({ label, span, level = 0 }: { label: string; span: number; level?: number }) {
  return (
    <tr>
      <td colSpan={span + 1} className="pt-3 pb-1 font-semibold" style={{ paddingLeft: `${level}rem` }}>{label}</td>
    </tr>
  );
}

export function AccountRows({
  rows,
  money,
  href,
  level = 1,
}: {
  rows: ReportRow[];
  money: Money;
  /** Drill-down target of a row (J4); null = no link. */
  href: (row: ReportRow) => string | null;
  level?: number;
}) {
  return (
    <>
      {rows.map((r) => {
        const link = href(r);
        return (
          <tr key={r.accountId ?? r.name} className="border-b border-dashed" data-testid={`row-${r.code || r.name}`}>
            <td className="py-1" style={{ paddingLeft: `${level + r.depth}rem` }}>
              {r.code ? <span className="mr-2 font-mono text-xs text-muted-foreground">{r.code}</span> : null}
              {link ? <Link href={link} className="hover:underline">{r.name}</Link> : r.name}
              {r.abnormal ? (
                <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900" title="The balance is on the opposite side to this account's normal balance">
                  Abnormal balance
                </span>
              ) : null}
            </td>
            {r.amounts.map((a, i) => (
              <td key={i} className="py-1 text-right tabular-nums">{money(a)}</td>
            ))}
          </tr>
        );
      })}
    </>
  );
}

export function TotalRow({ label, amounts, money, testId, level = 0, strong = false }: { label: string; amounts: string[]; money: Money; testId: string; level?: number; strong?: boolean }) {
  return (
    <tr className={strong ? "border-t-2 border-b-2 font-semibold" : "border-b font-medium"} data-testid={testId}>
      <td className="py-1.5" style={{ paddingLeft: `${level}rem` }}>{label}</td>
      {amounts.map((a, i) => (
        <td key={i} className="py-1.5 text-right tabular-nums">{money(a)}</td>
      ))}
    </tr>
  );
}

/** A group: heading, its accounts, and "Total <group>". Empty groups are skipped. */
export function GroupBlock({ group, money, href, span, level = 0 }: { group: ReportGroup; money: Money; href: (row: ReportRow) => string | null; span: number; level?: number }) {
  if (group.rows.length === 0) return null;
  return (
    <>
      <HeadingRow label={group.label} span={span} level={level} />
      <AccountRows rows={group.rows} money={money} href={href} level={level + 1} />
      <TotalRow label={`Total ${group.label}`} amounts={group.totals} money={money} testId={`total-${group.key}`} level={level} />
    </>
  );
}

/** Shown in place of a statement that does not tie (G). Figures that do not tie are never displayed. */
export function InterlinkPanel({ error, money }: { error: InterlinkError; money: Money }) {
  return (
    <div role="alert" className="max-w-4xl rounded-md border border-destructive/30 bg-destructive/10 p-4 text-sm">
      <p className="font-semibold text-destructive">{error.report} does not tie, so it is not shown.</p>
      <table className="mt-3 w-full">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1">Check</th>
            <th className="py-1">Period</th>
            <th className="py-1 text-right">Left</th>
            <th className="py-1 text-right">Right</th>
            <th className="py-1 text-right">Difference</th>
          </tr>
        </thead>
        <tbody>
          {error.failures.map((f, i) => (
            <tr key={i} className="border-t">
              <td className="py-1">{f.check}</td>
              <td className="py-1">{f.period}</td>
              <td className="py-1 text-right tabular-nums">{money(f.left)}</td>
              <td className="py-1 text-right tabular-nums">{money(f.right)}</td>
              <td className="py-1 text-right tabular-nums">{money(f.difference)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-muted-foreground">Nothing has been adjusted to force agreement. Open Settings → Data integrity to find the entries behind the difference.</p>
    </div>
  );
}
