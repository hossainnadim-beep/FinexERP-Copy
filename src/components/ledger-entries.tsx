import { Badge } from "@/components/ui/badge";
import { formatAmount, formatISODate, type NumberFormat } from "@/lib/format";

export interface LedgerEntryView {
  id: string;
  entryNo: number;
  date: string;
  version: number;
  isReversal: boolean;
  reversesEntryNo: number | null;
  reversedByEntryNo: number | null;
  lines: { account: string; debit: string; credit: string; description: string | null }[];
}

/** Every ledger entry posted for a document — the drill-down from document to ledger (A6, J4). */
export function LedgerEntries({ entries, numberFormat, dateFormat }: { entries: LedgerEntryView[]; numberFormat: NumberFormat; dateFormat: string }) {
  const money = (v: string) => (v === "0.00" ? "" : formatAmount(v, numberFormat));
  if (entries.length === 0) return <p className="text-sm text-muted-foreground">This document does not post to the ledger.</p>;
  return (
    <div className="grid max-w-4xl gap-3" data-testid="ledger-entries">
      {entries.map((e) => (
        <div key={e.id} className="rounded-lg border bg-card p-3 text-sm" data-testid={`entry-${e.entryNo}`}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="font-medium">Entry {e.entryNo}</span>
            <span className="text-muted-foreground">{formatISODate(e.date, dateFormat)}</span>
            {e.isReversal ? <Badge variant="outline">Reversal of entry {e.reversesEntryNo}</Badge> : <Badge variant="secondary">Version {e.version}</Badge>}
            {e.reversedByEntryNo ? <Badge variant="outline">Reversed by entry {e.reversedByEntryNo}</Badge> : null}
            {!e.isReversal && !e.reversedByEntryNo ? <Badge>Current</Badge> : null}
          </div>
          <table className="w-full">
            <tbody>
              {e.lines.map((l, i) => (
                <tr key={i} className="border-t">
                  <td className="py-1 pr-2">{l.account}</td>
                  <td className="py-1 pr-2 text-muted-foreground">{l.description}</td>
                  <td className="w-32 py-1 text-right tabular-nums">{money(l.debit)}</td>
                  <td className="w-32 py-1 text-right tabular-nums">{money(l.credit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
