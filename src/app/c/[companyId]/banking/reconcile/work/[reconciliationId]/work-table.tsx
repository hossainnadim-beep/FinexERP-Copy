"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { formatAmount, formatISODate, type NumberFormat } from "@/lib/format";
import type { WorkItem } from "@/modules/banking/reconciliation";
import { cancelAction, finishAction, tickAction, tickMatchedAction } from "../../actions";

export function WorkTable({
  companyId, accountId, recId, items, summary, isCard, numberFormat, dateFormat,
}: {
  companyId: string; accountId: string; recId: string; items: WorkItem[]; isCard: boolean; numberFormat: NumberFormat; dateFormat: string;
  summary: { endingBalance: string; beginningBalance: string; cleared: string; difference: string; positive: { count: number; total: string }; negative: { count: number; total: string } };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  const fmt = (v: string) => formatAmount(v, numberFormat);
  const run = (fn: () => Promise<{ error?: string; ok?: string }>) =>
    start(async () => { const r = await fn(); setMsg(r.error || r.ok ? r : null); router.refresh(); });
  const posLabel = isCard ? "Charges and cash advances" : "Deposits and other credits";
  const negLabel = isCard ? "Payments and credits" : "Cheques and payments";
  const zero = summary.difference === "0.00";
  const unticked = items.filter((i) => !i.ticked);

  return (
    <div className="grid gap-4">
      <div className="grid max-w-3xl gap-1 rounded-lg border bg-card p-4 text-sm" data-testid="rec-summary">
        <Row k="Beginning balance" v={fmt(summary.beginningBalance)} />
        <Row k={`${summary.positive.count} ${posLabel.toLowerCase()} ticked`} v={fmt(summary.positive.total)} />
        <Row k={`${summary.negative.count} ${negLabel.toLowerCase()} ticked`} v={`−${fmt(summary.negative.total)}`} />
        <Row k="Statement ending balance" v={fmt(summary.endingBalance)} />
        <div className={`mt-1 flex justify-between border-t pt-1 font-medium ${zero ? "text-emerald-700" : "text-destructive"}`}>
          <span>Difference</span><span data-testid="rec-difference" className="tabular-nums">{fmt(summary.difference)}</span>
        </div>
      </div>
      {msg?.error ? <p role="alert" className="max-w-3xl rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{msg.error}</p> : null}
      {msg?.ok ? <p role="status" className="max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg.ok}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={pending || unticked.length === 0} onClick={() => run(() => tickAction(companyId, recId, unticked.map((i) => i.documentId), true))}>Tick all</Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => tickMatchedAction(companyId, recId))}>Tick items matched to the bank feed</Button>
        <Button size="sm" variant="outline" disabled={pending || items.length === unticked.length} onClick={() => run(() => tickAction(companyId, recId, items.filter((i) => i.ticked).map((i) => i.documentId), false))}>Untick all</Button>
        <span className="flex-1" />
        <Button size="sm" disabled={pending || !zero} onClick={() => run(() => finishAction(companyId, accountId, recId))}>Finish now</Button>
        <Button size="sm" variant="destructive" disabled={pending} onClick={() => run(() => cancelAction(companyId, accountId, recId))}>Cancel reconciliation</Button>
      </div>
      <div className="rounded-lg border bg-card" data-testid="rec-items">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="w-10 px-3 py-2"><span className="sr-only">Cleared</span></th><th className="w-28 px-3 py-2">Date</th><th className="px-3 py-2">Transaction</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Ref</th><th className="px-3 py-2 text-right">{isCard ? "Charge (+) / payment (−)" : "Deposit (+) / payment (−)"}</th><th className="px-3 py-2" /></tr></thead>
          <tbody>
            {items.length === 0 ? <tr><td colSpan={7} className="px-3 py-4 text-center text-muted-foreground">Nothing to reconcile up to this date.</td></tr> : items.map((i) => (
              <tr key={i.documentId} className="border-b last:border-0" data-testid={`rec-item-${i.label}`}>
                <td className="px-3 py-1.5"><input type="checkbox" className="size-4 accent-emerald-700" aria-label={`Clear ${i.label}`} checked={i.ticked} disabled={pending} onChange={(e) => run(() => tickAction(companyId, recId, [i.documentId], e.target.checked))} /></td>
                <td className="px-3 py-1.5">{formatISODate(i.date, dateFormat)}</td>
                <td className="px-3 py-1.5">{i.label}{i.matchedToFeed ? <span className="ml-2 text-xs text-muted-foreground">in bank feed</span> : null}</td>
                <td className="px-3 py-1.5">{i.party}</td>
                <td className="px-3 py-1.5">{i.referenceNo}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{fmt(i.amount)}</td>
                <td className="px-3 py-1.5 text-xs"><Link className="underline" href={`/c/${companyId}/reports/general-ledger`}>Ledger</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between"><span>{k}</span><span className="tabular-nums">{v}</span></div>;
