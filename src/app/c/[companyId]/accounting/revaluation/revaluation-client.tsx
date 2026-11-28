"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { postRevaluationAction, previewRevaluationAction } from "./actions";

interface Props {
  companyId: string;
  homeCurrency: string;
  activeCurrencies: string[];
  initialRates: Record<string, string>;
  canPost: boolean;
}

interface PreviewState {
  asOfDate: string;
  homeCurrency: string;
  items: {
    type: "BANK" | "AR" | "AP";
    docNo: string | null;
    partyName: string | null;
    accountCode: string;
    accountName: string;
    currency: string;
    foreignBalance: string;
    carryingRate: string;
    carryingHomeBalance: string;
    closingRate: string;
    revaluedHomeBalance: string;
    unrealizedGainLoss: string;
  }[];
  totalUnrealizedGain: string;
  totalUnrealizedLoss: string;
  netUnrealizedGainLoss: string;
}

export function RevaluationClient({ companyId, homeCurrency, activeCurrencies, initialRates, canPost }: Props) {
  const [formState, formAction, isPosting] = useActionState(postRevaluationAction.bind(null, companyId), {});
  const [asOfDate, setAsOfDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [rates, setRates] = useState<Record<string, string>>(initialRates);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const handleRateChange = (curr: string, val: string) => {
    setRates((prev) => ({ ...prev, [curr]: val }));
  };

  const handleCalculatePreview = async () => {
    setIsPreviewing(true);
    setPreviewError(null);
    try {
      const res = await previewRevaluationAction(companyId, asOfDate, rates);
      setPreview(res);
    } catch (err: unknown) {
      setPreviewError(err instanceof Error ? err.message : "Failed to compute preview");
    } finally {
      setIsPreviewing(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Configuration Card */}
      <div className="rounded-lg border bg-card p-6 shadow-xs">
        <h2 className="text-base font-semibold text-foreground">Period-End Parameters (IAS 21 § 23)</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Translate all foreign currency monetary items (Cash/Bank, Accounts Receivable, Accounts Payable) at the period-end closing spot rate. Unrealized differences are recognised in Profit or Loss (Account 8100).
        </p>

        <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <Label htmlFor="asOfDate">Closing Date (as of)</Label>
            <Input
              id="asOfDate"
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="mt-1"
            />
          </div>

          {activeCurrencies.length === 0 ? (
            <div className="sm:col-span-2 text-xs text-muted-foreground self-center">
              No foreign currency balances or open documents detected.
            </div>
          ) : (
            activeCurrencies.map((curr) => (
              <div key={curr}>
                <Label htmlFor={`rate-${curr}`}>Closing Rate: 1 {curr} = ? {homeCurrency}</Label>
                <Input
                  id={`rate-${curr}`}
                  type="number"
                  step="0.00000001"
                  value={rates[curr] ?? ""}
                  onChange={(e) => handleRateChange(curr, e.target.value)}
                  placeholder="e.g. 120.00"
                  className="mt-1"
                />
              </div>
            ))
          )}
        </div>

        <div className="mt-6 flex items-center gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={isPreviewing || activeCurrencies.length === 0}
            onClick={handleCalculatePreview}
          >
            {isPreviewing ? "Calculating..." : "Calculate & Preview Revaluation"}
          </Button>
          {previewError && <p className="text-xs font-medium text-destructive">{previewError}</p>}
        </div>
      </div>

      {/* Preview Section */}
      {preview && (
        <div className="space-y-6">
          {/* Summary Cards */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-lg border bg-card p-4 shadow-xs">
              <div className="text-xs font-medium text-muted-foreground">Total Unrealized Gain</div>
              <div className="mt-1 text-2xl font-bold text-emerald-600">+{preview.totalUnrealizedGain} {homeCurrency}</div>
            </div>
            <div className="rounded-lg border bg-card p-4 shadow-xs">
              <div className="text-xs font-medium text-muted-foreground">Total Unrealized Loss</div>
              <div className="mt-1 text-2xl font-bold text-rose-600">-{preview.totalUnrealizedLoss} {homeCurrency}</div>
            </div>
            <div className="rounded-lg border bg-card p-4 shadow-xs">
              <div className="text-xs font-medium text-muted-foreground">Net P&amp;L Effect (Account 8100)</div>
              <div
                className={`mt-1 text-2xl font-bold ${
                  Number(preview.netUnrealizedGainLoss) >= 0 ? "text-emerald-700" : "text-rose-700"
                }`}
              >
                {Number(preview.netUnrealizedGainLoss) >= 0 ? "+" : ""}
                {preview.netUnrealizedGainLoss} {homeCurrency}
              </div>
            </div>
          </div>

          {/* Items Breakdown Table */}
          <div className="rounded-lg border bg-card shadow-xs">
            <div className="border-b p-4">
              <h3 className="text-sm font-semibold">Monetary Items Breakdown</h3>
              <p className="text-xs text-muted-foreground">
                Itemized translation adjustment by monetary item. Posting will create a balanced journal entry in {homeCurrency}.
              </p>
            </div>

            {preview.items.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                All foreign currency monetary items are already in agreement with the selected closing rates. No adjustments required.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b bg-muted/40 text-xs font-medium text-muted-foreground uppercase">
                    <tr>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3">Item / Party</th>
                      <th className="px-4 py-3 text-right">Foreign Balance</th>
                      <th className="px-4 py-3 text-right">Carrying Value</th>
                      <th className="px-4 py-3 text-right">Closing Rate</th>
                      <th className="px-4 py-3 text-right">Revalued Value</th>
                      <th className="px-4 py-3 text-right">Unrealized Gain / Loss</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {preview.items.map((item, i) => {
                      const isGain = Number(item.unrealizedGainLoss) >= 0;
                      return (
                        <tr key={i} className="hover:bg-muted/20">
                          <td className="px-4 py-3 text-xs font-medium">
                            <span
                              className={`rounded px-2 py-0.5 ${
                                item.type === "BANK"
                                  ? "bg-blue-100 text-blue-800"
                                  : item.type === "AR"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-purple-100 text-purple-800"
                              }`}
                            >
                              {item.type === "BANK" ? "Bank / Cash" : item.type === "AR" ? "Receivable" : "Payable"}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-foreground">
                              {item.docNo ?? `${item.accountCode} ${item.accountName}`}
                            </div>
                            {item.partyName && <div className="text-xs text-muted-foreground">{item.partyName}</div>}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs">
                            {item.foreignBalance} {item.currency}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs">
                            {item.carryingHomeBalance} {homeCurrency}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs">
                            {item.closingRate}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs">
                            {item.revaluedHomeBalance} {homeCurrency}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold">
                            <span className={isGain ? "text-emerald-600" : "text-rose-600"}>
                              {isGain ? "+" : ""}{item.unrealizedGainLoss} {homeCurrency}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Posting Action */}
          {canPost && preview.items.length > 0 && (
            <div className="flex items-center justify-between rounded-lg border bg-card p-6 shadow-xs">
              <div>
                <h4 className="text-sm font-semibold text-foreground">Confirm Revaluation Posting</h4>
                <p className="mt-1 text-xs text-muted-foreground">
                  This will generate an immutable balanced journal entry and update the open documents&apos; carrying rates.
                </p>
              </div>

              <form action={formAction} className="flex items-center gap-3">
                <input type="hidden" name="date" value={asOfDate} />
                <input type="hidden" name="ratesJson" value={JSON.stringify(rates)} />
                <input type="hidden" name="memo" value={`IAS 21 Revaluation as of ${asOfDate}`} />
                {formState?.error && <p className="text-xs font-medium text-destructive">{formState.error}</p>}
                <Button type="submit" disabled={isPosting}>
                  {isPosting ? "Posting Journal..." : "Post Revaluation Journal"}
                </Button>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
