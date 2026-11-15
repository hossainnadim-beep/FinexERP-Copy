"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, NativeSelect } from "@/components/form";
import { Input } from "@/components/ui/input";
import { formatAmount, formatISODate, type NumberFormat } from "@/lib/format";
import type { ImportPreview } from "@/modules/banking/import/importer";
import { DATE_FORMATS, type CsvMapping } from "@/modules/banking/import/types";
import { importAction, previewImportAction } from "./actions";

const NONE = "";
const toNum = (v: string) => (v === NONE ? null : Number(v));

export function ImportForm({
  companyId, accounts, initialAccountId, numberFormat, dateFormat,
}: {
  companyId: string;
  accounts: { id: string; label: string; creditCard: boolean }[];
  initialAccountId: string;
  numberFormat: NumberFormat;
  dateFormat: string;
}) {
  const [accountId, setAccountId] = useState(initialAccountId);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<CsvMapping | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ count: number; duplicates: number; accountId: string } | null>(null);
  const [pending, start] = useTransition();
  const account = accounts.find((a) => a.id === accountId);

  const form = (m: CsvMapping | null) => {
    const f = new FormData();
    f.set("accountId", accountId);
    if (file) f.set("file", file);
    if (m) f.set("mapping", JSON.stringify(m));
    return f;
  };
  const read = (m: CsvMapping | null) =>
    start(async () => {
      setError(null);
      setDone(null);
      const r = await previewImportAction(companyId, form(m));
      if (r.error) { setError(r.error); return; }
      const p = r.preview!;
      setPreview(p);
      // First look at a CSV: use the mapping saved for this account, else the guess.
      const next = m ?? (p.kind === "CSV" ? (p.savedMapping ?? p.suggestedMapping) : null);
      setMapping(next);
      if (!m && next && p.kind === "CSV") {
        const again = await previewImportAction(companyId, form(next));
        if (again.preview) setPreview(again.preview);
        if (again.error) setError(again.error);
      }
    });
  const commit = () =>
    start(async () => {
      setError(null);
      const r = await importAction(companyId, form(mapping));
      if (r.error) setError(r.error);
      else if (r.imported) setDone(r.imported);
    });

  const set = (patch: Partial<CsvMapping>) => {
    const next = { ...mapping!, ...patch };
    setMapping(next);
  };
  const colOptions = (preview?.sample[mapping?.skipRows ?? 0] ?? preview?.headers ?? []).map((h, i) => (
    <option key={i} value={i}>{`Column ${i + 1}${h ? `: ${h}` : ""}`}</option>
  ));
  const fmt = (v: string) => formatAmount(v, numberFormat);

  if (done) {
    return (
      <div className="grid max-w-3xl gap-3" role="status" data-testid="import-done">
        <p className="rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Imported {done.count} transaction(s){done.duplicates ? `; ${done.duplicates} were already in the feed and were skipped` : ""}.
        </p>
        <div className="flex gap-2">
          <Link href={`/c/${companyId}/banking/${done.accountId}`} className={buttonVariants()}>Review the bank feed</Link>
          <Button variant="outline" onClick={() => { setDone(null); setPreview(null); setFile(null); }}>Import another file</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      {error ? <p role="alert" className="max-w-4xl rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p> : null}
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <Field label="Bank or credit card account" htmlFor="accountId">
          <NativeSelect id="accountId" value={accountId} onChange={(e) => { setAccountId(e.target.value); setPreview(null); }}>
            <option value="">Choose an account…</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Statement file (.csv, .ofx, .qfx; up to 5 MB)" htmlFor="file">
          <Input id="file" type="file" accept=".csv,.ofx,.qfx,.txt,text/csv" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); }} />
        </Field>
      </div>
      <div>
        <Button onClick={() => read(null)} disabled={pending || !file || !accountId}>{pending && !preview ? "Reading…" : "Read file"}</Button>
      </div>

      {preview ? (
        <div className="grid gap-4" data-testid="import-preview">
          {preview.kind === "CSV" && mapping ? (
            <div className="grid max-w-5xl gap-3 rounded-lg border bg-card p-4">
              <h2 className="text-sm font-medium">Which columns are which?</h2>
              {account?.creditCard ? <p className="text-xs text-muted-foreground">Credit card statements usually show charges as positive. Tick “Charges are positive” so they are recorded as money out.</p> : null}
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Date column" htmlFor="m-date"><NativeSelect id="m-date" value={mapping.dateCol} onChange={(e) => set({ dateCol: Number(e.target.value) })}>{colOptions}</NativeSelect></Field>
                <Field label="Date format" htmlFor="m-dfmt"><NativeSelect id="m-dfmt" value={mapping.dateFormat} onChange={(e) => set({ dateFormat: e.target.value as CsvMapping["dateFormat"] })}>{DATE_FORMATS.map((f) => <option key={f}>{f}</option>)}</NativeSelect></Field>
                <Field label="Description column" htmlFor="m-desc"><NativeSelect id="m-desc" value={mapping.descriptionCols[0] ?? 0} onChange={(e) => set({ descriptionCols: [Number(e.target.value), ...mapping.descriptionCols.slice(1)] })}>{colOptions}</NativeSelect></Field>
                <Field label="Second description column" htmlFor="m-desc2"><NativeSelect id="m-desc2" value={mapping.descriptionCols[1] ?? NONE} onChange={(e) => set({ descriptionCols: [mapping.descriptionCols[0], ...(e.target.value === NONE ? [] : [Number(e.target.value)])] })}><option value={NONE}>—</option>{colOptions}</NativeSelect></Field>
                <Field label="Reference / cheque no. column" htmlFor="m-ref"><NativeSelect id="m-ref" value={mapping.referenceCol ?? NONE} onChange={(e) => set({ referenceCol: toNum(e.target.value) })}><option value={NONE}>—</option>{colOptions}</NativeSelect></Field>
                <Field label="Running balance column" htmlFor="m-bal" hint="Helps tell identical rows apart."><NativeSelect id="m-bal" value={mapping.balanceCol ?? NONE} onChange={(e) => set({ balanceCol: toNum(e.target.value) })}><option value={NONE}>—</option>{colOptions}</NativeSelect></Field>
                <Field label="Amounts are in" htmlFor="m-mode">
                  <NativeSelect id="m-mode" value={mapping.amountMode} onChange={(e) => set({ amountMode: e.target.value as CsvMapping["amountMode"] })}>
                    <option value="SIGNED">One column (money out is negative)</option>
                    <option value="IN_OUT">Two columns (money in / money out)</option>
                  </NativeSelect>
                </Field>
                {mapping.amountMode === "SIGNED" ? (
                  <Field label="Amount column" htmlFor="m-amt"><NativeSelect id="m-amt" value={mapping.amountCol ?? NONE} onChange={(e) => set({ amountCol: toNum(e.target.value) })}><option value={NONE}>Choose…</option>{colOptions}</NativeSelect></Field>
                ) : (
                  <>
                    <Field label="Money in (deposit / credit) column" htmlFor="m-in"><NativeSelect id="m-in" value={mapping.moneyInCol ?? NONE} onChange={(e) => set({ moneyInCol: toNum(e.target.value) })}><option value={NONE}>—</option>{colOptions}</NativeSelect></Field>
                    <Field label="Money out (withdrawal / debit) column" htmlFor="m-out"><NativeSelect id="m-out" value={mapping.moneyOutCol ?? NONE} onChange={(e) => set({ moneyOutCol: toNum(e.target.value) })}><option value={NONE}>—</option>{colOptions}</NativeSelect></Field>
                  </>
                )}
                <label className="flex items-center gap-2 text-sm sm:col-span-3">
                  <input type="checkbox" className="size-4 accent-emerald-700" checked={mapping.invertSign} onChange={(e) => set({ invertSign: e.target.checked })} />
                  Charges are positive (credit card statement)
                </label>
              </div>
              <div><Button variant="outline" onClick={() => read(mapping)} disabled={pending}>Update preview</Button></div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <caption className="pb-1 text-left text-muted-foreground">First rows of the file</caption>
                  <tbody>{preview.sample.slice(0, 6).map((r, i) => <tr key={i} className="border-b last:border-0">{r.map((c, j) => <td key={j} className="px-2 py-1">{c}</td>)}</tr>)}</tbody>
                </table>
              </div>
            </div>
          ) : null}

          {preview.warnings.map((w) => <p key={w} role="status" className="max-w-4xl rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-sm text-amber-900">{w}</p>)}
          {preview.issues.length ? (
            <div role="alert" className="max-w-4xl rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive" data-testid="import-issues">
              <b>{preview.issues.length} row(s) cannot be read, so nothing can be imported yet:</b>
              <ul className="mt-1 list-disc pl-5">{preview.issues.slice(0, 10).map((i, n) => <li key={n}>{i.row ? `Row ${i.row}: ` : ""}{i.message}</li>)}</ul>
            </div>
          ) : null}

          {preview.totalRows > 0 ? (
            <div className="max-w-5xl">
              <p className="mb-2 text-sm" data-testid="import-summary">
                {preview.totalRows} transaction(s) in the file{preview.periodFrom ? ` (${formatISODate(preview.periodFrom, dateFormat)} – ${formatISODate(preview.periodTo!, dateFormat)})` : ""}:
                {" "}<b>{preview.newRows} new</b>{preview.duplicateRows ? `, ${preview.duplicateRows} already imported (skipped)` : ""}{preview.skipped ? `, ${preview.skipped} zero-amount row(s) ignored` : ""}.
                {preview.statementBalance ? ` Statement balance: ${fmt(preview.statementBalance)}.` : ""}
              </p>
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full text-sm">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2">Date</th><th className="px-3 py-2">Description</th><th className="px-3 py-2">Reference</th><th className="px-3 py-2 text-right">Money in</th><th className="px-3 py-2 text-right">Money out</th><th className="px-3 py-2"></th></tr></thead>
                  <tbody>
                    {preview.rows.map((r, i) => {
                      const neg = r.amount.startsWith("-");
                      return (
                        <tr key={i} className={`border-b last:border-0 ${r.duplicate ? "text-muted-foreground" : ""}`}>
                          <td className="px-3 py-1.5">{formatISODate(r.date, dateFormat)}</td>
                          <td className="px-3 py-1.5">{r.description}</td>
                          <td className="px-3 py-1.5">{r.reference}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{neg ? "" : fmt(r.amount)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{neg ? fmt(r.amount.slice(1)) : ""}</td>
                          <td className="px-3 py-1.5 text-xs">{r.duplicate ? "Already imported" : ""}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {preview.totalRows > preview.rows.length ? <p className="mt-1 text-xs text-muted-foreground">Showing the first {preview.rows.length} rows.</p> : null}
              <div className="mt-3">
                <Button onClick={commit} disabled={pending || preview.issues.length > 0 || preview.newRows === 0}>
                  {pending ? "Importing…" : `Import ${preview.newRows} transaction(s)`}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
