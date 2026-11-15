"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { ClosingOverrideFields } from "@/components/closing-override";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAmount, formatISODate, fromMinorUnits, todayISO, toMinorUnits, type NumberFormat } from "@/lib/format";
import { applyCreditsAction, refundAction } from "./actions";

export interface CreditRow {
  id: string;
  label: string;
  date: string;
  balance: string;
}

export function CreditTable({
  credits, values, onChange, numberFormat, dateFormat, heading,
}: {
  credits: CreditRow[]; values: Record<string, string>; onChange: (id: string, v: string) => void;
  numberFormat: NumberFormat; dateFormat: string; heading: string;
}) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b text-left text-xs text-muted-foreground">
          <th className="px-3 py-2">{heading}</th>
          <th className="px-3 py-2">Date</th>
          <th className="px-3 py-2 text-right">Available</th>
          <th className="w-40 px-3 py-2 text-right">Amount</th>
        </tr>
      </thead>
      <tbody>
        {credits.map((c) => (
          <tr key={c.id} className="border-b last:border-0">
            <td className="px-3 py-1.5">
              <label className="flex items-center gap-2">
                <input type="checkbox" className="size-4 accent-emerald-700" aria-label={`Use ${c.label}`}
                  checked={(toMinorUnits(values[c.id] ?? "") ?? BigInt(0)) > BigInt(0)}
                  onChange={(e) => onChange(c.id, e.target.checked ? c.balance : "")} />
                {c.label}
              </label>
            </td>
            <td className="px-3 py-1.5">{formatISODate(c.date, dateFormat)}</td>
            <td className="px-3 py-1.5 text-right tabular-nums">{formatAmount(c.balance, numberFormat)}</td>
            <td className="px-3 py-1.5">
              <Input aria-label={`Amount from ${c.label}`} inputMode="decimal" className="text-right tabular-nums"
                value={values[c.id] ?? ""} onChange={(e) => onChange(c.id, e.target.value)} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export const total = (values: Record<string, string>) =>
  Object.values(values).reduce((a, v) => a + (toMinorUnits(v) ?? BigInt(0)), BigInt(0));
export const payload = (values: Record<string, string>) =>
  Object.entries(values).filter(([, v]) => (toMinorUnits(v) ?? BigInt(0)) > BigInt(0)).map(([documentId, amount]) => ({ documentId, amount }));

/** Apply a customer's unapplied payments or credit notes to an invoice. */
export function ApplyCreditsForm({
  companyId, invoiceId, credits, invoiceBalance, closingDate, numberFormat, dateFormat,
}: {
  companyId: string; invoiceId: string; credits: CreditRow[]; invoiceBalance: string;
  closingDate: string | null; numberFormat: NumberFormat; dateFormat: string;
}) {
  const [state, action] = useActionState(applyCreditsAction.bind(null, companyId, invoiceId), {});
  const [values, setValues] = useState<Record<string, string>>({});
  const [date, setDate] = useState(todayISO());
  const sumApplied = total(values);
  return (
    <ActionForm action={action} className="grid max-w-3xl gap-3 rounded-lg border bg-card p-4" data-testid="apply-credits">
      <h3 className="font-medium">Apply available credits</h3>
      <FormMessage state={state} />
      <input type="hidden" name="credits" value={JSON.stringify(payload(values))} />
      <CreditTable credits={credits} values={values} onChange={(id, v) => setValues((x) => ({ ...x, [id]: v }))} numberFormat={numberFormat} dateFormat={dateFormat} heading="Credit" />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label="Apply on" htmlFor="applyDate">
          <Input id="applyDate" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
        </Field>
        <span className="text-sm">
          Applying <b className="tabular-nums">{formatAmount(fromMinorUnits(sumApplied), numberFormat)}</b> of {formatAmount(invoiceBalance, numberFormat)} open
        </span>
        <SubmitButton>Apply credits</SubmitButton>
      </div>
      {(closingDate && date <= closingDate) || state.code === "CLOSED_PERIOD" ? <ClosingOverrideFields closingDate={closingDate} /> : null}
    </ActionForm>
  );
}

/** Refund a customer's credit (create), or show and void an existing refund. */
export function RefundForm({
  companyId, documentId, initial, customers, credits, bankAccounts, paymentMethods, closingDate, numberFormat, dateFormat, currency, canEdit, isVoid,
}: {
  companyId: string; documentId: string | null;
  initial: { customerId: string; date: string; docNo: string; depositAccountId: string; paymentMethod: string; referenceNo: string; memo: string; credits: Record<string, string> };
  customers: { id: string; name: string }[]; credits: CreditRow[]; bankAccounts: { id: string; label: string }[];
  paymentMethods: string[]; closingDate: string | null; numberFormat: NumberFormat; dateFormat: string; currency: string;
  canEdit: boolean; isVoid: boolean;
}) {
  const router = useRouter();
  const [state, action] = useActionState(refundAction.bind(null, companyId, documentId), {});
  const [values, setValues] = useState<Record<string, string>>(initial.credits);
  const [date, setDate] = useState(initial.date);
  const existing = !!documentId;
  const readOnly = existing || !canEdit;
  const touchesClosed = !!closingDate && date <= closingDate;
  return (
    <ActionForm action={action} className="grid gap-4">
      <FormMessage state={state} />
      <input type="hidden" name="credits" value={JSON.stringify(payload(values))} />
      <fieldset disabled={readOnly} className="grid gap-4">
        <div className="grid max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Customer" htmlFor="customerId" className="lg:col-span-2">
            <NativeSelect id="customerId" name="customerId" value={initial.customerId}
              onChange={(e) => router.push(`/c/${companyId}/sales/new/refund?customer=${e.target.value}`)}>
              <option value="">Choose a customer…</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Refund date" htmlFor="date">
            <Input id="date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label="No." htmlFor="docNo">
            <Input id="docNo" name="docNo" defaultValue={initial.docNo} placeholder="Auto" maxLength={30} />
          </Field>
          <Field label="Paid from" htmlFor="depositAccountId">
            <NativeSelect id="depositAccountId" name="depositAccountId" defaultValue={initial.depositAccountId} required>
              {bankAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.label}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Payment method" htmlFor="paymentMethod">
            <NativeSelect id="paymentMethod" name="paymentMethod" defaultValue={initial.paymentMethod}>
              <option value="">—</option>
              {paymentMethods.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Reference no." htmlFor="referenceNo">
            <Input id="referenceNo" name="referenceNo" defaultValue={initial.referenceNo} maxLength={60} />
          </Field>
          <Field label="Memo" htmlFor="memo">
            <Input id="memo" name="memo" defaultValue={initial.memo} maxLength={1000} />
          </Field>
        </div>
        {initial.customerId ? (
          <div className="max-w-3xl overflow-x-auto rounded-lg border bg-card">
            {credits.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">This customer has no unapplied payments or credit notes to refund.</p>
            ) : (
              <CreditTable credits={credits} values={values} onChange={(id, v) => setValues((x) => ({ ...x, [id]: v }))} numberFormat={numberFormat} dateFormat={dateFormat} heading="Credit being refunded" />
            )}
            <div className="border-t bg-muted/40 px-3 py-2 text-right text-sm">
              Refund total ({currency}): <b className="tabular-nums" data-testid="refund-total">{formatAmount(fromMinorUnits(total(values)), numberFormat)}</b>
            </div>
          </div>
        ) : null}
      </fieldset>
      {!isVoid && canEdit && (touchesClosed || state.code === "CLOSED_PERIOD") ? <ClosingOverrideFields closingDate={closingDate} /> : null}
      <div className="flex flex-wrap gap-2">
        {!existing && canEdit ? <SubmitButton>Save refund</SubmitButton> : null}
        {existing && canEdit && !isVoid ? <SubmitButton variant="destructive">Void refund</SubmitButton> : null}
        <Link href={`/c/${companyId}/sales`} className={buttonVariants({ variant: "outline" })}>Back to sales</Link>
      </div>
      {existing && !isVoid ? <p className="text-xs text-muted-foreground">A refund cannot be edited. Void it to make the credit available again, then enter a new refund.</p> : null}
    </ActionForm>
  );
}
