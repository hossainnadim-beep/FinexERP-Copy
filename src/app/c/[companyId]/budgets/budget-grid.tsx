"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAmount, type NumberFormat } from "@/lib/format";
import { fetchActualsAction } from "./actions";

export interface AccountOption {
  id: string;
  code: string;
  name: string;
  typeName: string;
  accountClass: string;
}

export interface InitialLine {
  accountId: string;
  month: number;
  amount: string;
}

export function BudgetGrid({
  companyId,
  accounts,
  initialLines,
  fiscalYear,
  monthLabels,
  numberFormat,
  currency,
  canEdit,
  classId,
  locationId,
}: {
  companyId: string;
  accounts: AccountOption[];
  initialLines: InitialLine[];
  fiscalYear: number;
  monthLabels: string[];
  numberFormat: NumberFormat;
  currency: string;
  canEdit: boolean;
  classId?: string | null;
  locationId?: string | null;
}) {
  const [isPending, startTransition] = useTransition();

  // Grid state: accountId -> month (1..12) -> string value
  const [grid, setGrid] = useState<Record<string, Record<number, string>>>(() => {
    const init: Record<string, Record<number, string>> = {};
    for (const a of accounts) {
      init[a.id] = {};
      for (let m = 1; m <= 12; m++) {
        init[a.id][m] = "";
      }
    }
    for (const l of initialLines) {
      if (init[l.accountId]) {
        init[l.accountId][l.month] = l.amount === "0.00" ? "" : l.amount;
      }
    }
    return init;
  });

  const updateCell = (accountId: string, month: number, value: string) => {
    setGrid((prev) => ({
      ...prev,
      [accountId]: {
        ...(prev[accountId] ?? {}),
        [month]: value,
      },
    }));
  };

  const fillRight = (accountId: string) => {
    const month1Val = grid[accountId]?.[1] ?? "";
    setGrid((prev) => {
      const row = { ...(prev[accountId] ?? {}) };
      for (let m = 2; m <= 12; m++) {
        row[m] = month1Val;
      }
      return { ...prev, [accountId]: row };
    });
  };

  const clearGrid = () => {
    const cleared: Record<string, Record<number, string>> = {};
    for (const a of accounts) {
      cleared[a.id] = {};
      for (let m = 1; m <= 12; m++) {
        cleared[a.id][m] = "";
      }
    }
    setGrid(cleared);
  };

  const copyActuals = () => {
    startTransition(async () => {
      const priorYear = fiscalYear - 1;
      const actuals = await fetchActualsAction(companyId, priorYear, classId, locationId);
      setGrid((prev) => {
        const next = { ...prev };
        for (const act of actuals) {
          if (next[act.accountId]) {
            next[act.accountId] = {
              ...next[act.accountId],
              [act.month]: act.amount === "0.00" ? "" : act.amount,
            };
          }
        }
        return next;
      });
    });
  };

  // Convert non-empty cells into payload
  const payload: { accountId: string; month: number; amount: string }[] = [];
  for (const [accountId, months] of Object.entries(grid)) {
    for (let m = 1; m <= 12; m++) {
      const val = months[m]?.trim();
      if (val && val !== "0" && val !== "0.00") {
        payload.push({ accountId, month: m, amount: val });
      }
    }
  }

  // Row and column totals
  const num = (v?: string) => {
    if (!v) return 0;
    const n = parseFloat(v.replace(/,/g, ""));
    return isNaN(n) ? 0 : n;
  };

  const rowTotal = (accountId: string) => {
    let sum = 0;
    for (let m = 1; m <= 12; m++) {
      sum += num(grid[accountId]?.[m]);
    }
    return sum;
  };

  const incomeAccounts = accounts.filter((a) => a.accountClass === "INCOME");
  const expenseAccounts = accounts.filter((a) => a.accountClass === "EXPENSE");

  const monthColTotal = (accs: AccountOption[], month: number) => {
    let sum = 0;
    for (const a of accs) {
      sum += num(grid[a.id]?.[month]);
    }
    return sum;
  };

  const totalAll = (accs: AccountOption[]) => {
    let sum = 0;
    for (const a of accs) {
      sum += rowTotal(a.id);
    }
    return sum;
  };

  const fmt = (n: number) => formatAmount(n.toFixed(2), numberFormat);

  return (
    <div className="grid gap-4">
      <input type="hidden" name="lines" value={JSON.stringify(payload)} />

      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 p-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending}
              onClick={copyActuals}
            >
              {isPending ? "Copying..." : `Copy from ${fiscalYear - 1} actuals`}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={clearGrid}
            >
              Clear all amounts
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Use <b>Fill →</b> on any row to copy Month 1 across the year.
          </p>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b bg-muted/50 text-left font-medium text-muted-foreground">
              <th className="sticky left-0 z-10 bg-muted/90 px-3 py-2 min-w-48 backdrop-blur-xs">
                Account
              </th>
              {canEdit && <th className="w-16 px-1 py-2 text-center">Fill</th>}
              {monthLabels.map((label, idx) => (
                <th key={idx} className="w-28 px-1.5 py-2 text-right">
                  {label}
                </th>
              ))}
              <th className="w-32 px-3 py-2 text-right font-semibold">
                Total ({currency})
              </th>
            </tr>
          </thead>
          <tbody>
            {/* ── Income Accounts ── */}
            <tr className="border-b bg-muted/20 font-semibold text-muted-foreground">
              <td colSpan={canEdit ? 15 : 14} className="px-3 py-1.5 uppercase tracking-wider text-[0.65rem]">
                Income Accounts
              </td>
            </tr>
            {incomeAccounts.map((a) => {
              const rTotal = rowTotal(a.id);
              return (
                <tr key={a.id} className="border-b hover:bg-muted/10">
                  <td className="sticky left-0 z-10 bg-card px-3 py-1 font-medium whitespace-nowrap">
                    <span className="font-mono text-muted-foreground mr-1.5">[{a.code}]</span>
                    {a.name}
                  </td>
                  {canEdit && (
                    <td className="px-1 py-1 text-center">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-1.5 text-[0.65rem]"
                        onClick={() => fillRight(a.id)}
                        title="Copy month 1 to months 2–12"
                      >
                        Fill →
                      </Button>
                    </td>
                  )}
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <td key={m} className="px-1 py-1">
                      {canEdit ? (
                        <Input
                          inputMode="decimal"
                          className="h-7 text-right text-xs tabular-nums"
                          value={grid[a.id]?.[m] ?? ""}
                          onChange={(e) => updateCell(a.id, m, e.target.value)}
                        />
                      ) : (
                        <div className="text-right tabular-nums py-1 px-2">
                          {grid[a.id]?.[m] ? fmt(num(grid[a.id]?.[m])) : "—"}
                        </div>
                      )}
                    </td>
                  ))}
                  <td className="px-3 py-1 text-right font-semibold tabular-nums">
                    {fmt(rTotal)}
                  </td>
                </tr>
              );
            })}
            <tr className="border-b-2 bg-emerald-50/50 font-semibold">
              <td className="sticky left-0 z-10 bg-emerald-50/80 px-3 py-1.5 text-emerald-900">
                Total Income
              </td>
              {canEdit && <td />}
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <td key={m} className="px-1.5 py-1.5 text-right tabular-nums text-emerald-900">
                  {fmt(monthColTotal(incomeAccounts, m))}
                </td>
              ))}
              <td className="px-3 py-1.5 text-right font-bold tabular-nums text-emerald-900">
                {fmt(totalAll(incomeAccounts))}
              </td>
            </tr>

            {/* ── Expense Accounts ── */}
            <tr className="border-b bg-muted/20 font-semibold text-muted-foreground">
              <td colSpan={canEdit ? 15 : 14} className="px-3 py-1.5 uppercase tracking-wider text-[0.65rem]">
                Expense Accounts
              </td>
            </tr>
            {expenseAccounts.map((a) => {
              const rTotal = rowTotal(a.id);
              return (
                <tr key={a.id} className="border-b hover:bg-muted/10">
                  <td className="sticky left-0 z-10 bg-card px-3 py-1 font-medium whitespace-nowrap">
                    <span className="font-mono text-muted-foreground mr-1.5">[{a.code}]</span>
                    {a.name}
                  </td>
                  {canEdit && (
                    <td className="px-1 py-1 text-center">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-1.5 text-[0.65rem]"
                        onClick={() => fillRight(a.id)}
                        title="Copy month 1 to months 2–12"
                      >
                        Fill →
                      </Button>
                    </td>
                  )}
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <td key={m} className="px-1 py-1">
                      {canEdit ? (
                        <Input
                          inputMode="decimal"
                          className="h-7 text-right text-xs tabular-nums"
                          value={grid[a.id]?.[m] ?? ""}
                          onChange={(e) => updateCell(a.id, m, e.target.value)}
                        />
                      ) : (
                        <div className="text-right tabular-nums py-1 px-2">
                          {grid[a.id]?.[m] ? fmt(num(grid[a.id]?.[m])) : "—"}
                        </div>
                      )}
                    </td>
                  ))}
                  <td className="px-3 py-1 text-right font-semibold tabular-nums">
                    {fmt(rTotal)}
                  </td>
                </tr>
              );
            })}
            <tr className="border-b-2 bg-rose-50/50 font-semibold">
              <td className="sticky left-0 z-10 bg-rose-50/80 px-3 py-1.5 text-rose-900">
                Total Expenses
              </td>
              {canEdit && <td />}
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <td key={m} className="px-1.5 py-1.5 text-right tabular-nums text-rose-900">
                  {fmt(monthColTotal(expenseAccounts, m))}
                </td>
              ))}
              <td className="px-3 py-1.5 text-right font-bold tabular-nums text-rose-900">
                {fmt(totalAll(expenseAccounts))}
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr className="border-t-2 bg-muted/60 font-bold">
              <td className="sticky left-0 z-10 bg-muted/90 px-3 py-2 text-foreground">
                Net Profit / (Loss)
              </td>
              {canEdit && <td />}
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
                const inc = monthColTotal(incomeAccounts, m);
                const exp = monthColTotal(expenseAccounts, m);
                const net = inc - exp;
                return (
                  <td
                    key={m}
                    className={`px-1.5 py-2 text-right tabular-nums ${
                      net < 0 ? "text-destructive" : "text-emerald-700"
                    }`}
                  >
                    {fmt(net)}
                  </td>
                );
              })}
              <td className="px-3 py-2 text-right font-bold tabular-nums">
                {fmt(totalAll(incomeAccounts) - totalAll(expenseAccounts))}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
