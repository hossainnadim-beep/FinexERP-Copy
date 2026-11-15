"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ClosingOverrideFields } from "@/components/closing-override";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAmount, formatISODate, fromMinorUnits, toMinorUnits, type NumberFormat } from "@/lib/format";
import { depositAction } from "./actions";

export interface UndepositedRow { id: string; typeLabel: string; docNo: string; date: string; party: string | null; method: string | null; amount: string }
interface Line { accountId: string; description: string; amount: string }

export function DepositForm({
  companyId, documentId, initial, undeposited, bankAccounts, lineAccounts, closingDate, numberFormat, dateFormat, currency, canEdit, isVoid, lockedReason,
}: {
  companyId: string;
  documentId: string | null;
  initial: { accountId: string; date: string; docNo: string; referenceNo: string; memo: string; documentIds: string[]; otherLines: Line[] };
  undeposited: UndepositedRow[];
  bankAccounts: { id: string; label: string }[];
  lineAccounts: { id: string; label: string }[];
  closingDate: string | null;
  numberFormat: NumberFormat;
  dateFormat: string;
  currency: string;
  canEdit: boolean;
  isVoid: boolean;
  /** Set when the deposit is part of a bank reconciliation. */
  lockedReason?: string | null;
}) {
  const [state, action] = useActionState(depositAction.bind(null, companyId, documentId), {});
  const readOnly = !canEdit || isVoid || !!lockedReason;
  const [date, setDate] = useState(initial.date);
  const [picked, setPicked] = useState<Set<string>>(new Set(initial.documentIds));
  const [lines, setLines] = useState<Line[]>(initial.otherLines);
  const minor = (v: string) => toMinorUnits(v) ?? BigInt(0);
  const show = (v: bigint) => formatAmount(fromMinorUnits(v), numberFormat);
  const pickedTotal = undeposited.filter((u) => picked.has(u.id)).reduce((a, u) => a + minor(u.amount), BigInt(0));
  const otherTotal = lines.reduce((a, l) => a + minor(l.amount), BigInt(0));
  const touchesClosed = !!closingDate && (date <= closingDate || (!!documentId && initial.date <= closingDate));
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, n) => (n === i ? { ...l, ...patch } : l)));

  return (
    <ActionForm action={action} className="grid gap-4">
      <FormMessage state={state} />
      <input type="hidden" name="documentIds" value={JSON.stringify([...picked])} />
      <input type="hidden" name="otherLines" value={JSON.stringify(lines.filter((l) => l.accountId || l.amount.trim()))} />
      {lockedReason ? <p role="status" className="max-w-5xl rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-sm text-amber-900">{lockedReason}</p> : null}
      <fieldset disabled={readOnly} className="grid gap-4">
        <div className="grid max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Deposit to" htmlFor="accountId" className="lg:col-span-2">
            <NativeSelect id="accountId" name="accountId" defaultValue={initial.accountId} required>
              <option value="">Choose a bank account…</option>
              {bankAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Deposit date" htmlFor="date">
            <Input id="date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label="No." htmlFor="docNo">
            <Input id="docNo" name="docNo" defaultValue={initial.docNo} placeholder="Auto" maxLength={30} />
          </Field>
          <Field label="Reference (e.g. pay-in slip no.)" htmlFor="referenceNo" className="lg:col-span-2">
            <Input id="referenceNo" name="referenceNo" defaultValue={initial.referenceNo} maxLength={60} />
          </Field>
        </div>

        <div className="max-w-5xl overflow-x-auto rounded-lg border bg-card" data-testid="undeposited-list">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="w-10 px-3 py-2"><span className="sr-only">Select</span></th>
                <th className="px-3 py-2">Payments in Undeposited Funds</th>
                <th className="px-3 py-2">Received from</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Method</th>
                <th className="px-3 py-2 text-right">Amount ({currency})</th>
              </tr>
            </thead>
            <tbody>
              {undeposited.length === 0 ? (
                <tr><td colSpan={6} className="px-3 py-4 text-center text-muted-foreground">Nothing is waiting in Undeposited Funds.</td></tr>
              ) : undeposited.map((u) => (
                <tr key={u.id} className="border-b last:border-0" data-testid={`undeposited-${u.docNo}`}>
                  <td className="px-3 py-1.5">
                    <input type="checkbox" className="size-4 accent-emerald-700" aria-label={`Deposit ${u.typeLabel} ${u.docNo}`} checked={picked.has(u.id)}
                      onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(u.id); else n.delete(u.id); setPicked(n); }} />
                  </td>
                  <td className="px-3 py-1.5">{u.typeLabel} {u.docNo}</td>
                  <td className="px-3 py-1.5">{u.party}</td>
                  <td className="px-3 py-1.5">{formatISODate(u.date, dateFormat)}</td>
                  <td className="px-3 py-1.5">{u.method}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{formatAmount(u.amount, numberFormat)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="max-w-5xl rounded-lg border bg-card p-3">
          <h3 className="mb-2 text-sm font-medium">Other funds (interest, owner&apos;s capital, refunds received, …)</h3>
          <div className="grid gap-2">
            {lines.map((l, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_9rem_auto]" data-testid={`other-line-${i + 1}`}>
                <NativeSelect aria-label={`Account for line ${i + 1}`} value={l.accountId} onChange={(e) => setLine(i, { accountId: e.target.value })}>
                  <option value="">Choose an account…</option>
                  {lineAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </NativeSelect>
                <Input aria-label={`Description for line ${i + 1}`} placeholder="Description" value={l.description} maxLength={1000} onChange={(e) => setLine(i, { description: e.target.value })} />
                <Input aria-label={`Amount for line ${i + 1}`} inputMode="decimal" className="text-right tabular-nums" placeholder="0.00" value={l.amount} onChange={(e) => setLine(i, { amount: e.target.value })} />
                <Button type="button" variant="ghost" size="sm" onClick={() => setLines(lines.filter((_, n) => n !== i))} aria-label={`Remove line ${i + 1}`}>Remove</Button>
              </div>
            ))}
            <div><Button type="button" variant="outline" size="sm" onClick={() => setLines([...lines, { accountId: "", description: "", amount: "" }])}>Add line</Button></div>
          </div>
        </div>
        <div className="flex max-w-5xl justify-end gap-6 text-sm">
          <span>Payments: <b className="tabular-nums">{show(pickedTotal)}</b></span>
          <span>Other funds: <b className="tabular-nums">{show(otherTotal)}</b></span>
          <span>Total deposit: <b className="tabular-nums" data-testid="deposit-total">{show(pickedTotal + otherTotal)}</b></span>
        </div>

        <Field label="Memo" htmlFor="memo" className="max-w-5xl">
          <Input id="memo" name="memo" defaultValue={initial.memo} maxLength={1000} />
        </Field>
        {!readOnly && (touchesClosed || state.code === "CLOSED_PERIOD") ? <ClosingOverrideFields closingDate={closingDate} /> : null}
      </fieldset>

      <div className="flex flex-wrap gap-2">
        {!readOnly ? <SubmitButton>Save deposit</SubmitButton> : null}
        {!readOnly && documentId ? <Button type="submit" name="intent" value="void" variant="destructive">Void</Button> : null}
        <Link href={`/c/${companyId}/banking`} className={buttonVariants({ variant: "outline" })}>{readOnly ? "Back to banking" : "Cancel"}</Link>
      </div>
    </ActionForm>
  );
}
