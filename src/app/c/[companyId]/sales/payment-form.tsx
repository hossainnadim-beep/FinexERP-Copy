"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { ClosingOverrideFields } from "@/components/closing-override";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAmount, formatISODate, fromMinorUnits, toMinorUnits, type NumberFormat } from "@/lib/format";
import { paymentAction } from "./actions";

export interface OpenInvoice {
  id: string;
  docNo: string;
  date: string;
  dueDate: string | null;
  total: string;
  /** Amount still open, plus anything THIS payment already applied (on edit). */
  open: string;
}

export function PaymentForm({
  companyId,
  documentId,
  initial,
  customers,
  invoices,
  depositAccounts,
  paymentMethods,
  closingDate,
  numberFormat,
  dateFormat,
  currency,
  canEdit,
  isVoid,
}: {
  companyId: string;
  documentId: string | null;
  initial: {
    customerId: string; date: string; docNo: string; amount: string; depositAccountId: string;
    paymentMethod: string; referenceNo: string; memo: string; applied: Record<string, string>;
  };
  customers: { id: string; name: string }[];
  invoices: OpenInvoice[];
  depositAccounts: { id: string; label: string }[];
  paymentMethods: string[];
  closingDate: string | null;
  numberFormat: NumberFormat;
  dateFormat: string;
  currency: string;
  canEdit: boolean;
  isVoid: boolean;
}) {
  const router = useRouter();
  const [state, action] = useActionState(paymentAction.bind(null, companyId, documentId), {});
  const readOnly = !canEdit || isVoid;
  const [date, setDate] = useState(initial.date);
  const [amount, setAmount] = useState(initial.amount);
  // Until the user types an amount, it follows the total applied (as in QBO).
  const [amountTouched, setAmountTouched] = useState(!!documentId);
  const [applied, setApplied] = useState<Record<string, string>>(initial.applied);

  const minor = (v: string) => toMinorUnits(v) ?? BigInt(0);
  const show = (v: bigint) => formatAmount(fromMinorUnits(v), numberFormat);
  const appliedTotal = Object.values(applied).reduce((a, v) => a + minor(v), BigInt(0));
  const setApply = (id: string, v: string) => {
    const next = { ...applied, [id]: v };
    setApplied(next);
    if (!amountTouched) {
      const t = Object.values(next).reduce((a, x) => a + minor(x), BigInt(0));
      setAmount(t > BigInt(0) ? fromMinorUnits(t) : "");
    }
  };
  const received = minor(amount);
  const unapplied = received - appliedTotal;
  const payload = Object.entries(applied)
    .filter(([, v]) => v.trim() && minor(v) > BigInt(0))
    .map(([invoiceId, v]) => ({ invoiceId, amount: v }));
  const touchesClosed = !!closingDate && (date <= closingDate || (!!documentId && initial.date <= closingDate));

  return (
    <ActionForm action={action} className="grid gap-4">
      <FormMessage state={state} />
      <input type="hidden" name="applications" value={JSON.stringify(payload)} />
      <fieldset disabled={readOnly} className="grid gap-4">
        <div className="grid max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Customer" htmlFor="customerId" className="lg:col-span-2" hint={documentId ? "To pay another customer, void this payment and enter a new one." : undefined}>
            <NativeSelect
              id="customerId"
              name="customerId"
              value={initial.customerId}
              disabled={!!documentId}
              onChange={(e) => router.push(`/c/${companyId}/sales/new/payment?customer=${e.target.value}`)}
            >
              <option value="">Choose a customer…</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </NativeSelect>
            {documentId ? <input type="hidden" name="customerId" value={initial.customerId} /> : null}
          </Field>
          <Field label="Payment date" htmlFor="date">
            <Input id="date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label="No." htmlFor="docNo">
            <Input id="docNo" name="docNo" defaultValue={initial.docNo} placeholder="Auto" maxLength={30} />
          </Field>
          <Field label={`Amount received (${currency})`} htmlFor="amount">
            <Input id="amount" name="amount" inputMode="decimal" className="text-right tabular-nums" value={amount}
              onChange={(e) => { setAmount(e.target.value); setAmountTouched(true); }} required />
          </Field>
          <Field label="Deposit to" htmlFor="depositAccountId">
            <NativeSelect id="depositAccountId" name="depositAccountId" defaultValue={initial.depositAccountId} required>
              {depositAccounts.map((a) => (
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
        </div>

        {initial.customerId ? (
          <div className="max-w-5xl overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2">Outstanding invoices</th>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Due</th>
                  <th className="px-3 py-2 text-right">Original amount</th>
                  <th className="px-3 py-2 text-right">Open balance</th>
                  <th className="w-40 px-3 py-2 text-right">Payment</th>
                </tr>
              </thead>
              <tbody>
                {invoices.length === 0 ? (
                  <tr><td colSpan={6} className="px-3 py-4 text-center text-muted-foreground">No open invoices. The payment will be held as a credit for this customer.</td></tr>
                ) : (
                  invoices.map((inv) => (
                    <tr key={inv.id} className="border-b last:border-0" data-testid={`apply-${inv.docNo}`}>
                      <td className="px-3 py-1.5">
                        <label className="flex items-center gap-2">
                          <input type="checkbox" className="size-4 accent-emerald-700" aria-label={`Pay invoice ${inv.docNo}`}
                            checked={minor(applied[inv.id] ?? "") > BigInt(0)}
                            onChange={(e) => setApply(inv.id, e.target.checked ? inv.open : "")} />
                          Invoice {inv.docNo}
                        </label>
                      </td>
                      <td className="px-3 py-1.5">{formatISODate(inv.date, dateFormat)}</td>
                      <td className="px-3 py-1.5">{inv.dueDate ? formatISODate(inv.dueDate, dateFormat) : ""}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{formatAmount(inv.total, numberFormat)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{formatAmount(inv.open, numberFormat)}</td>
                      <td className="px-3 py-1.5">
                        <Input aria-label={`Payment for invoice ${inv.docNo}`} inputMode="decimal" className="text-right tabular-nums"
                          value={applied[inv.id] ?? ""} onChange={(e) => setApply(inv.id, e.target.value)} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            <div className="flex flex-wrap justify-end gap-6 border-t bg-muted/40 px-3 py-2 text-sm">
              <span>Amount to apply: <b className="tabular-nums" data-testid="amount-to-apply">{show(appliedTotal)}</b></span>
              <span data-testid="amount-to-credit">
                {unapplied < BigInt(0) ? (
                  <span className="text-destructive">Applied is more than received by {show(-unapplied)}</span>
                ) : (
                  <>Amount to credit: <b className="tabular-nums">{show(unapplied)}</b></>
                )}
              </span>
            </div>
          </div>
        ) : null}

        <Field label="Memo" htmlFor="memo" className="max-w-5xl">
          <Input id="memo" name="memo" defaultValue={initial.memo} maxLength={1000} />
        </Field>
        {!readOnly && (touchesClosed || state.code === "CLOSED_PERIOD") ? <ClosingOverrideFields closingDate={closingDate} /> : null}
      </fieldset>

      <div className="flex flex-wrap gap-2">
        {!readOnly ? <SubmitButton>Save payment</SubmitButton> : null}
        {!readOnly && documentId ? <Button type="submit" name="intent" value="void" variant="destructive">Void</Button> : null}
        <Link href={`/c/${companyId}/sales`} className={buttonVariants({ variant: "outline" })}>{readOnly ? "Back to sales" : "Cancel"}</Link>
      </div>
    </ActionForm>
  );
}
