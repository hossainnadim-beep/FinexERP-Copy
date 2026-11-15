"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { ClosingOverrideFields } from "@/components/closing-override";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAmount, formatISODate, fromMinorUnits, todayISO, toMinorUnits, type NumberFormat } from "@/lib/format";
import { CreditTable, payload as creditPayload, total as creditTotal } from "../sales/credit-forms";
import { applyVendorCreditsAction, billPaymentAction } from "./actions";

export interface OpenBill {
  id: string;
  docNo: string;
  referenceNo: string | null;
  date: string;
  dueDate: string | null;
  total: string;
  /** Amount still open, plus anything THIS payment already applied (on edit). */
  open: string;
}

export function BillPaymentForm({
  companyId, documentId, initial, vendors, bills, payFromAccounts, paymentMethods, closingDate, numberFormat, dateFormat, currency, canEdit, isVoid,
}: {
  companyId: string;
  documentId: string | null;
  initial: {
    vendorId: string; date: string; docNo: string; amount: string; paymentAccountId: string;
    paymentMethod: string; referenceNo: string; memo: string; applied: Record<string, string>;
  };
  vendors: { id: string; name: string }[];
  bills: OpenBill[];
  payFromAccounts: { id: string; label: string }[];
  paymentMethods: string[];
  closingDate: string | null;
  numberFormat: NumberFormat;
  dateFormat: string;
  currency: string;
  canEdit: boolean;
  isVoid: boolean;
}) {
  const router = useRouter();
  const [state, action] = useActionState(billPaymentAction.bind(null, companyId, documentId), {});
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
  const paid = minor(amount);
  const unapplied = paid - appliedTotal;
  const payload = Object.entries(applied)
    .filter(([, v]) => v.trim() && minor(v) > BigInt(0))
    .map(([billId, v]) => ({ billId, amount: v }));
  const touchesClosed = !!closingDate && (date <= closingDate || (!!documentId && initial.date <= closingDate));

  return (
    <ActionForm action={action} className="grid gap-4">
      <FormMessage state={state} />
      <input type="hidden" name="applications" value={JSON.stringify(payload)} />
      <fieldset disabled={readOnly} className="grid gap-4">
        <div className="grid max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Vendor" htmlFor="vendorId" className="lg:col-span-2" hint={documentId ? "To pay another vendor, void this payment and enter a new one." : undefined}>
            <NativeSelect
              id="vendorId"
              name="vendorId"
              value={initial.vendorId}
              disabled={!!documentId}
              onChange={(e) => router.push(`/c/${companyId}/purchases/new/pay-bills?vendor=${e.target.value}`)}
            >
              <option value="">Choose a vendor…</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </NativeSelect>
            {documentId ? <input type="hidden" name="vendorId" value={initial.vendorId} /> : null}
          </Field>
          <Field label="Payment date" htmlFor="date">
            <Input id="date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label="No." htmlFor="docNo">
            <Input id="docNo" name="docNo" defaultValue={initial.docNo} placeholder="Auto" maxLength={30} />
          </Field>
          <Field label={`Amount paid (${currency})`} htmlFor="amount">
            <Input id="amount" name="amount" inputMode="decimal" className="text-right tabular-nums" value={amount}
              onChange={(e) => { setAmount(e.target.value); setAmountTouched(true); }} required />
          </Field>
          <Field label="Pay from" htmlFor="paymentAccountId">
            <NativeSelect id="paymentAccountId" name="paymentAccountId" defaultValue={initial.paymentAccountId} required>
              <option value="">Choose an account…</option>
              {payFromAccounts.map((a) => (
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
          <Field label="Cheque / reference no." htmlFor="referenceNo">
            <Input id="referenceNo" name="referenceNo" defaultValue={initial.referenceNo} maxLength={60} />
          </Field>
        </div>

        {initial.vendorId ? (
          <div className="max-w-5xl overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2">Outstanding bills</th>
                  <th className="px-3 py-2">Vendor&apos;s no.</th>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Due</th>
                  <th className="px-3 py-2 text-right">Original amount</th>
                  <th className="px-3 py-2 text-right">Open balance</th>
                  <th className="w-40 px-3 py-2 text-right">Payment</th>
                </tr>
              </thead>
              <tbody>
                {bills.length === 0 ? (
                  <tr><td colSpan={7} className="px-3 py-4 text-center text-muted-foreground">No open bills. The payment will be held as a credit with this vendor.</td></tr>
                ) : (
                  bills.map((b) => (
                    <tr key={b.id} className="border-b last:border-0" data-testid={`apply-${b.docNo}`}>
                      <td className="px-3 py-1.5">
                        <label className="flex items-center gap-2">
                          <input type="checkbox" className="size-4 accent-emerald-700" aria-label={`Pay bill ${b.docNo}`}
                            checked={minor(applied[b.id] ?? "") > BigInt(0)}
                            onChange={(e) => setApply(b.id, e.target.checked ? b.open : "")} />
                          Bill {b.docNo}
                        </label>
                      </td>
                      <td className="px-3 py-1.5">{b.referenceNo}</td>
                      <td className="px-3 py-1.5">{formatISODate(b.date, dateFormat)}</td>
                      <td className="px-3 py-1.5">{b.dueDate ? formatISODate(b.dueDate, dateFormat) : ""}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{formatAmount(b.total, numberFormat)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{formatAmount(b.open, numberFormat)}</td>
                      <td className="px-3 py-1.5">
                        <Input aria-label={`Payment for bill ${b.docNo}`} inputMode="decimal" className="text-right tabular-nums"
                          value={applied[b.id] ?? ""} onChange={(e) => setApply(b.id, e.target.value)} />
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
                  <span className="text-destructive">Applied is more than paid by {show(-unapplied)}</span>
                ) : (
                  <>Amount held as credit: <b className="tabular-nums">{show(unapplied)}</b></>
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
        {!readOnly ? <SubmitButton>Save bill payment</SubmitButton> : null}
        {!readOnly && documentId ? <Button type="submit" name="intent" value="void" variant="destructive">Void</Button> : null}
        <Link href={`/c/${companyId}/purchases`} className={buttonVariants({ variant: "outline" })}>{readOnly ? "Back to purchases" : "Cancel"}</Link>
      </div>
    </ActionForm>
  );
}

/** Apply a vendor's unapplied payments or vendor credits to a bill. */
export function ApplyVendorCreditsForm({
  companyId, billId, credits, billBalance, closingDate, numberFormat, dateFormat,
}: {
  companyId: string; billId: string; credits: { id: string; label: string; date: string; balance: string }[]; billBalance: string;
  closingDate: string | null; numberFormat: NumberFormat; dateFormat: string;
}) {
  const [state, action] = useActionState(applyVendorCreditsAction.bind(null, companyId, billId), {});
  const [values, setValues] = useState<Record<string, string>>({});
  const [date, setDate] = useState(todayISO());
  const sumApplied = creditTotal(values);
  return (
    <ActionForm action={action} className="grid max-w-3xl gap-3 rounded-lg border bg-card p-4" data-testid="apply-credits">
      <h3 className="font-medium">Apply available credits</h3>
      <FormMessage state={state} />
      <input type="hidden" name="credits" value={JSON.stringify(creditPayload(values))} />
      <CreditTable credits={credits} values={values} onChange={(id, v) => setValues((x) => ({ ...x, [id]: v }))} numberFormat={numberFormat} dateFormat={dateFormat} heading="Credit" />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label="Apply on" htmlFor="applyDate">
          <Input id="applyDate" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
        </Field>
        <span className="text-sm">
          Applying <b className="tabular-nums">{formatAmount(fromMinorUnits(sumApplied), numberFormat)}</b> of {formatAmount(billBalance, numberFormat)} open
        </span>
        <SubmitButton>Apply credits</SubmitButton>
      </div>
      {(closingDate && date <= closingDate) || state.code === "CLOSED_PERIOD" ? <ClosingOverrideFields closingDate={closingDate} /> : null}
    </ActionForm>
  );
}
