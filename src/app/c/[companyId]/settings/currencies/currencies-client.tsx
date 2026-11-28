"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { COMMON_CURRENCIES, type CurrencyInfo } from "@/modules/currencies/currencies";
import { setExchangeRateAction } from "./actions";

interface RateRecord {
  id: string;
  fromCurrency: string;
  toCurrency: string;
  rateDate: string;
  rate: string;
  source: string | null;
  createdAt: string;
}

interface Props {
  companyId: string;
  homeCurrency: string;
  rates: RateRecord[];
  canEdit: boolean;
}

export function CurrenciesClient({ companyId, homeCurrency, rates, canEdit }: Props) {
  const [formState, formAction, isPending] = useActionState(setExchangeRateAction.bind(null, companyId), {});
  const [selectedCurrency, setSelectedCurrency] = useState("USD");
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-8">
      {/* Home Currency Banner */}
      <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50/50 p-4">
        <div>
          <div className="text-xs font-semibold tracking-wider text-emerald-800 uppercase">Functional Currency (IAS 21)</div>
          <div className="mt-1 flex items-center gap-2">
            <span className="text-2xl font-bold text-emerald-950">{homeCurrency}</span>
            <span className="rounded bg-emerald-200/60 px-2 py-0.5 text-xs font-medium text-emerald-800">
              Primary Presentation Currency
            </span>
          </div>
        </div>
        <p className="max-w-md text-xs text-muted-foreground">
          All financial statements, trial balances, and tax filings are denominated in {homeCurrency}. Transactions in other currencies are translated using exchange rates.
        </p>
      </div>

      {/* Add / Update Rate Form */}
      {canEdit && (
        <div className="rounded-lg border bg-card p-6 shadow-xs">
          <h2 className="text-base font-semibold text-foreground">Set Exchange Rate</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Configure direct exchange rates to {homeCurrency}. The rate engine automatically derives inverted rates when needed.
          </p>

          <form action={formAction} className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <Label htmlFor="fromCurrency">From Currency</Label>
              <select
                id="fromCurrency"
                name="fromCurrency"
                value={selectedCurrency}
                onChange={(e) => setSelectedCurrency(e.target.value)}
                className="mt-1 flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring"
              >
                {COMMON_CURRENCIES.filter((c) => c.code !== homeCurrency).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} – {c.name} ({c.symbol})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="toCurrency">To Currency (Home)</Label>
              <Input id="toCurrency" name="toCurrency" value={homeCurrency} readOnly className="mt-1 bg-muted" />
            </div>

            <div>
              <Label htmlFor="rateDate">Effective Date</Label>
              <Input id="rateDate" name="rateDate" type="date" defaultValue={today} required className="mt-1" />
            </div>

            <div>
              <Label htmlFor="rate">Exchange Rate (1 {selectedCurrency} = ? {homeCurrency})</Label>
              <Input
                id="rate"
                name="rate"
                type="number"
                step="0.00000001"
                placeholder="e.g. 120.00"
                required
                className="mt-1"
              />
            </div>

            <div>
              <Label htmlFor="source">Source (Optional)</Label>
              <Input id="source" name="source" placeholder="e.g. Central Bank / Spot" className="mt-1" />
            </div>

            <div className="sm:col-span-2 lg:col-span-5 flex items-center justify-between">
              {formState?.error && <p className="text-xs font-medium text-destructive">{formState.error}</p>}
              {formState?.ok && <p className="text-xs font-medium text-emerald-600">{formState.ok}</p>}
              <Button type="submit" disabled={isPending} className="ml-auto">
                {isPending ? "Saving..." : "Save Exchange Rate"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Historical Rates Table */}
      <div className="rounded-lg border bg-card shadow-xs">
        <div className="border-b p-4">
          <h2 className="text-base font-semibold text-foreground">Exchange Rate History</h2>
          <p className="text-xs text-muted-foreground">Historical rates applied to transactions on or after their effective date.</p>
        </div>

        {rates.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No custom exchange rates configured yet. Rates will default to 1.00 until set.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-muted/40 text-xs font-medium text-muted-foreground uppercase">
                <tr>
                  <th className="px-4 py-3">Currency Pair</th>
                  <th className="px-4 py-3">Effective Date</th>
                  <th className="px-4 py-3 text-right">Rate</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3 text-right">Recorded At</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rates.map((r) => (
                  <tr key={r.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3 font-medium">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-semibold">{r.fromCurrency}</span>
                        <span className="text-muted-foreground">→</span>
                        <span>{r.toCurrency}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{r.rateDate}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold">{r.rate}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{r.source ?? "—"}</td>
                    <td className="px-4 py-3 text-right text-xs text-muted-foreground">{r.createdAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Supported Currencies Catalog */}
      <div className="rounded-lg border bg-card p-6 shadow-xs">
        <h2 className="text-base font-semibold text-foreground">Supported Currencies Reference</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Major international currencies supported for transactions, invoicing, and reporting.
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {COMMON_CURRENCIES.map((c) => (
            <div
              key={c.code}
              className={`rounded-md border p-3 text-center ${
                c.code === homeCurrency ? "border-emerald-500 bg-emerald-50/30" : "bg-card"
              }`}
            >
              <div className="text-lg font-bold">{c.symbol} {c.code}</div>
              <div className="truncate text-xs text-muted-foreground" title={c.name}>{c.name}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
