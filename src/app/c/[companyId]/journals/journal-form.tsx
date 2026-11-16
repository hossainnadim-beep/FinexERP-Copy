"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAmount, fromMinorUnits, toMinorUnits, type NumberFormat } from "@/lib/format";
import { saveJournalAction, voidJournalAction } from "../actions";

export interface JournalLineValue {
  accountId: string;
  debit: string;
  credit: string;
  description: string;
  customerId?: string | null;
  vendorId?: string | null;
  classId?: string | null;
  locationId?: string | null;
}

interface Row extends JournalLineValue {
  key: number;
}

const blank = (key: number): Row => ({
  key,
  accountId: "",
  debit: "",
  credit: "",
  description: "",
  customerId: null,
  vendorId: null,
  classId: null,
  locationId: null,
});

export function JournalForm({
  companyId,
  documentId,
  accounts,
  customers = [],
  vendors = [],
  classes = [],
  locations = [],
  initial,
  closingDate,
  numberFormat,
  currency,
  canEdit,
  isVoid,
}: {
  companyId: string;
  documentId: string | null;
  accounts: { id: string; code: string; name: string; typeName: string; accountTypeCode?: string }[];
  customers?: { id: string; name: string }[];
  vendors?: { id: string; name: string }[];
  classes?: { id: string; name: string }[];
  locations?: { id: string; name: string }[];
  initial: { date: string; docNo: string; memo: string; lines: JournalLineValue[] };
  closingDate: string | null;
  numberFormat: NumberFormat;
  currency: string;
  canEdit: boolean;
  isVoid: boolean;
}) {
  const [saveState, saveAction] = useActionState(saveJournalAction.bind(null, companyId, documentId), {});
  const [voidState, voidAction] = useActionState(voidJournalAction.bind(null, companyId, documentId ?? ""), {});
  const state = voidState.error ? voidState : saveState;

  // Controlled fields: a rejected submit must never clear what the user typed.
  const [date, setDate] = useState(initial.date);
  const [docNo, setDocNo] = useState(initial.docNo);
  const [memo, setMemo] = useState(initial.memo);
  const [closingReason, setClosingReason] = useState("");
  const [rows, setRows] = useState<Row[]>(() => {
    const filled = initial.lines.map((l, i) => ({ ...l, key: i }));
    while (filled.length < 4) filled.push(blank(filled.length));
    return filled;
  });
  const [nextKey, setNextKey] = useState(rows.length);
  const readOnly = !canEdit || isVoid;

  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addRow = () => {
    setRows((rs) => [...rs, blank(nextKey)]);
    setNextKey((k) => k + 1);
  };
  const removeRow = (key: number) => setRows((rs) => (rs.length > 2 ? rs.filter((r) => r.key !== key) : rs));

  // Exact totals in minor units (no floating point).
  let totalDebit = BigInt(0);
  let totalCredit = BigInt(0);
  let invalid = false;
  for (const r of rows) {
    const d = toMinorUnits(r.debit);
    const c = toMinorUnits(r.credit);
    if (d === null || c === null) invalid = true;
    totalDebit += d ?? BigInt(0);
    totalCredit += c ?? BigInt(0);
  }
  const difference = totalDebit - totalCredit;
  const show = (v: bigint) => formatAmount(fromMinorUnits(v), numberFormat);

  // Rows the user left completely empty are not sent.
  const payload = rows
    .filter((r) => r.accountId || r.debit.trim() || r.credit.trim() || r.description.trim())
    .map(({ accountId, debit, credit, description, customerId, vendorId, classId, locationId }) => ({
      accountId,
      debit,
      credit,
      description,
      customerId: customerId || null,
      vendorId: vendorId || null,
      classId: classId || null,
      locationId: locationId || null,
    }));

  // The override is asked for when the date (or, on an edit, the original date) is in the closed period.
  const inClosedPeriod = !!closingDate && (date <= closingDate || (!!documentId && initial.date <= closingDate));
  const needsOverride = inClosedPeriod || state.code === "CLOSED_PERIOD";

  const hasClasses = classes.length > 0;
  const hasLocations = locations.length > 0;

  return (
    <form action={saveAction} className="grid gap-4">
      <FormMessage state={state} />
      <input type="hidden" name="lines" value={JSON.stringify(payload)} />
      <fieldset disabled={readOnly} className="grid gap-4">
        <div className="grid max-w-3xl gap-4 sm:grid-cols-[11rem_9rem_1fr]">
          <Field label="Journal date" htmlFor="date">
            <Input id="date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label="Journal no." htmlFor="docNo">
            <Input id="docNo" name="docNo" value={docNo} onChange={(e) => setDocNo(e.target.value)} placeholder="Auto" maxLength={30} />
          </Field>
          <Field label="Memo" htmlFor="memo">
            <Input id="memo" name="memo" value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={1000} />
          </Field>
        </div>

        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="w-8 px-2 py-2">#</th>
                <th className="min-w-56 px-2 py-2">Account</th>
                <th className="min-w-44 px-2 py-2">Party (Customer/Vendor)</th>
                {hasClasses && <th className="min-w-36 px-2 py-2">Class</th>}
                {hasLocations && <th className="min-w-36 px-2 py-2">Location</th>}
                <th className="w-36 px-2 py-2 text-right">Debit ({currency})</th>
                <th className="w-36 px-2 py-2 text-right">Credit ({currency})</th>
                <th className="min-w-48 px-2 py-2">Description</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const acct = accounts.find((a) => a.id === r.accountId);
                const isAR = acct?.accountTypeCode === "ACCOUNTS_RECEIVABLE" || acct?.code === "1200";
                const isAP = acct?.accountTypeCode === "ACCOUNTS_PAYABLE" || acct?.code === "2000";
                return (
                  <tr key={r.key} className="border-b last:border-0" data-testid={`line-${i + 1}`}>
                    <td className="px-2 py-1.5 text-xs text-muted-foreground">{i + 1}</td>
                    <td className="px-2 py-1.5">
                      <NativeSelect
                        aria-label={`Line ${i + 1} account`}
                        value={r.accountId}
                        onChange={(e) => {
                          const newId = e.target.value;
                          const nextAcct = accounts.find((a) => a.id === newId);
                          const nextAR = nextAcct?.accountTypeCode === "ACCOUNTS_RECEIVABLE" || nextAcct?.code === "1200";
                          const nextAP = nextAcct?.accountTypeCode === "ACCOUNTS_PAYABLE" || nextAcct?.code === "2000";
                          update(r.key, {
                            accountId: newId,
                            customerId: nextAR ? r.customerId : null,
                            vendorId: nextAP ? r.vendorId : null,
                          });
                        }}
                      >
                        <option value="">Choose an account…</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>{a.code} {a.name}</option>
                        ))}
                      </NativeSelect>
                    </td>
                    <td className="px-2 py-1.5">
                      {isAR ? (
                        <NativeSelect
                          aria-label={`Line ${i + 1} customer`}
                          value={r.customerId ?? ""}
                          onChange={(e) => update(r.key, { customerId: e.target.value || null, vendorId: null })}
                          required
                        >
                          <option value="">Choose customer…</option>
                          {customers.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </NativeSelect>
                      ) : isAP ? (
                        <NativeSelect
                          aria-label={`Line ${i + 1} vendor`}
                          value={r.vendorId ?? ""}
                          onChange={(e) => update(r.key, { vendorId: e.target.value || null, customerId: null })}
                          required
                        >
                          <option value="">Choose vendor…</option>
                          {vendors.map((v) => (
                            <option key={v.id} value={v.id}>{v.name}</option>
                          ))}
                        </NativeSelect>
                      ) : (
                        <span className="text-xs text-muted-foreground px-2">—</span>
                      )}
                    </td>
                    {hasClasses && (
                      <td className="px-2 py-1.5">
                        <NativeSelect
                          aria-label={`Line ${i + 1} class`}
                          value={r.classId ?? ""}
                          onChange={(e) => update(r.key, { classId: e.target.value || null })}
                        >
                          <option value="">None</option>
                          {classes.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </NativeSelect>
                      </td>
                    )}
                    {hasLocations && (
                      <td className="px-2 py-1.5">
                        <NativeSelect
                          aria-label={`Line ${i + 1} location`}
                          value={r.locationId ?? ""}
                          onChange={(e) => update(r.key, { locationId: e.target.value || null })}
                        >
                          <option value="">None</option>
                          {locations.map((l) => (
                            <option key={l.id} value={l.id}>{l.name}</option>
                          ))}
                        </NativeSelect>
                      </td>
                    )}
                    <td className="px-2 py-1.5">
                      <Input
                        aria-label={`Line ${i + 1} debit`}
                        inputMode="decimal"
                        className="text-right tabular-nums"
                        value={r.debit}
                        onChange={(e) => update(r.key, { debit: e.target.value, ...(e.target.value ? { credit: "" } : {}) })}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        aria-label={`Line ${i + 1} credit`}
                        inputMode="decimal"
                        className="text-right tabular-nums"
                        value={r.credit}
                        onChange={(e) => update(r.key, { credit: e.target.value, ...(e.target.value ? { debit: "" } : {}) })}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        aria-label={`Line ${i + 1} description`}
                        value={r.description}
                        onChange={(e) => update(r.key, { description: e.target.value })}
                        maxLength={500}
                      />
                    </td>
                    <td className="px-1 py-1.5">
                      {!readOnly && rows.length > 2 ? (
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove line ${i + 1}`} onClick={() => removeRow(r.key)}>×</Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t bg-muted/40 font-medium">
                <td />
                <td colSpan={2 + (hasClasses ? 1 : 0) + (hasLocations ? 1 : 0)} className="px-2 py-2">
                  {!readOnly ? <Button type="button" variant="outline" size="sm" onClick={addRow}>Add line</Button> : null}
                </td>
                <td className="px-4 py-2 text-right tabular-nums" data-testid="total-debit">{show(totalDebit)}</td>
                <td className="px-4 py-2 text-right tabular-nums" data-testid="total-credit">{show(totalCredit)}</td>
                <td className="px-2 py-2 text-sm" colSpan={2} data-testid="balance-status">
                  {invalid ? (
                    <span className="text-destructive">Enter amounts as numbers with up to 2 decimals.</span>
                  ) : difference === BigInt(0) ? (
                    totalDebit > BigInt(0) ? <span className="text-emerald-700">Balanced</span> : null
                  ) : (
                    <span className="text-destructive">
                      Out of balance by {show(difference < BigInt(0) ? -difference : difference)} ({difference > BigInt(0) ? "debits exceed credits" : "credits exceed debits"})
                    </span>
                  )}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          When an Accounts Receivable or Accounts Payable account is selected, choosing a customer or vendor is required to preserve sub-ledger tie.
        </p>

        {needsOverride && !readOnly ? (
          <div className="grid max-w-3xl gap-3 rounded-lg border border-amber-500/40 bg-amber-50 p-4">
            <p className="text-sm text-amber-900">
              The books are closed up to <b>{closingDate}</b>. Posting into the closed period needs an Admin, the closing password and a reason. The override is recorded in the audit log.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Closing password" htmlFor="closingPassword">
                <Input id="closingPassword" name="closingPassword" type="password" autoComplete="off" />
              </Field>
              <Field label="Reason for the change" htmlFor="closingReason">
                <Input id="closingReason" name="closingReason" value={closingReason} onChange={(e) => setClosingReason(e.target.value)} maxLength={300} />
              </Field>
            </div>
          </div>
        ) : null}
      </fieldset>

      <div className="flex flex-wrap gap-2">
        {!readOnly ? <SubmitButton>{documentId ? "Save changes" : "Post journal"}</SubmitButton> : null}
        {!readOnly && documentId ? (
          <Button type="submit" variant="destructive" formAction={voidAction}>Void journal</Button>
        ) : null}
        <Link href={`/c/${companyId}/journals`} className={buttonVariants({ variant: "outline" })}>
          {readOnly ? "Back to journals" : "Cancel"}
        </Link>
      </div>
      {documentId && !readOnly ? (
        <p className="text-xs text-muted-foreground">
          Saving never alters the posted entry: it is reversed and a new entry is posted. Voiding posts a reversing entry. Both are kept in the ledger and the audit log.
        </p>
      ) : null}
    </form>
  );
}
