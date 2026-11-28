"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { ClosingOverrideFields } from "@/components/closing-override";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAmount, formatISODate, fromMinorUnits, toMinorUnits, type NumberFormat } from "@/lib/format";
import { COMMON_CURRENCIES } from "@/modules/currencies/currencies";
import type { WithholdingFormData } from "@/modules/tax/withholding/form-data";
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
  withholding,
}: {
  companyId: string;
  documentId: string | null;
  initial: {
    customerId: string; date: string; docNo: string; amount: string; depositAccountId: string;
    paymentMethod: string; referenceNo: string; memo: string; applied: Record<string, string>;
    currency?: string; exchangeRate?: string;
    /** VDS / AIT the customer deducted, per invoice. */
    deductions: Record<string, { vds: string; tds: string }>;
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
  withholding: WithholdingFormData;
}) {
  const router = useRouter();
  const [state, action] = useActionState(paymentAction.bind(null, companyId, documentId), {});
  const readOnly = !canEdit || isVoid;
  const [date, setDate] = useState(initial.date);
  const [payCurrency, setPayCurrency] = useState(initial.currency || currency || "BDT");
  const [payRate, setPayRate] = useState(initial.exchangeRate || "1.000000");
  const [amount, setAmount] = useState(initial.amount);
  // Until the user types an amount, it follows the total applied (as in QBO).
  const [amountTouched, setAmountTouched] = useState(!!documentId);
  const [applied, setApplied] = useState<Record<string, string>>(initial.applied);
  const [ded, setDed] = useState<Record<string, { vds: string; tds: string }>>(initial.deductions);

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
  const dedAmount = (id: string, k: "vds" | "tds") => (applied[id] && minor(applied[id]) > BigInt(0) ? minor(ded[id]?.[k] ?? "") : BigInt(0));
  const vdsTotal = withholding.vds ? invoices.reduce((a, i) => a + dedAmount(i.id, "vds"), BigInt(0)) : BigInt(0);
  const aitTotal = withholding.tds ? invoices.reduce((a, i) => a + dedAmount(i.id, "tds"), BigInt(0)) : BigInt(0);
  const deductionsPayload = !withholding.show ? [] : invoices.flatMap((i) => [
    ...(withholding.vds && dedAmount(i.id, "vds") > BigInt(0) ? [{ documentId: i.id, kind: "VDS", amount: ded[i.id].vds }] : []),
    ...(withholding.tds && dedAmount(i.id, "tds") > BigInt(0) ? [{ documentId: i.id, kind: "TDS", amount: ded[i.id].tds }] : []),
  ]);
  const payload = Object.entries(applied)
    .filter(([, v]) => v.trim() && minor(v) > BigInt(0))
    .map(([invoiceId, v]) => ({ invoiceId, amount: v }));
  const touchesClosed = !!closingDate && (date <= closingDate || (!!documentId && initial.date <= closingDate));

  return (
    <ActionForm action={action} className="grid gap-4">
      <FormMessage state={state} />
      <input type="hidden" name="applications" value={JSON.stringify(payload)} />
      <input type="hidden" name="deductions" value={JSON.stringify(deductionsPayload)} />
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
          <Field label="Currency" htmlFor="currency">
            <NativeSelect
              id="currency"
              name="currency"
              value={payCurrency}
              onChange={(e) => {
                setPayCurrency(e.target.value);
                if (e.target.value === currency) {
                  setPayRate("1.000000");
                }
              }}
            >
              {COMMON_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} - {c.name} ({c.symbol})
                </option>
              ))}
            </NativeSelect>
          </Field>
          {payCurrency !== currency ? (
            <Field label={`Exchange Rate (1 ${payCurrency} = ? ${currency})`} htmlFor="exchangeRate">
              <Input
                id="exchangeRate"
                name="exchangeRate"
                type="number"
                step="0.000001"
                value={payRate}
                onChange={(e) => setPayRate(e.target.value)}
                required
              />
            </Field>
          ) : (
            <input type="hidden" name="exchangeRate" value="1.000000" />
          )}
          <Field label={withholding.show ? `Amount settled, before deductions (${currency})` : `Amount received (${currency})`} htmlFor="amount">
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
                  {withholding.vds ? <th className="w-32 px-3 py-2 text-right">VDS deducted</th> : null}
                  {withholding.tds ? <th className="w-32 px-3 py-2 text-right">AIT deducted</th> : null}
                </tr>
              </thead>
              <tbody>
                {invoices.length === 0 ? (
                  <tr><td colSpan={8} className="px-3 py-4 text-center text-muted-foreground">No open invoices. The payment will be held as a credit for this customer.</td></tr>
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
                      {withholding.vds ? (
                        <td className="px-3 py-1.5">
                          <Input aria-label={`VDS deducted on invoice ${inv.docNo}`} inputMode="decimal" className="text-right tabular-nums"
                            value={ded[inv.id]?.vds ?? ""} onChange={(e) => setDed((d) => ({ ...d, [inv.id]: { vds: e.target.value, tds: d[inv.id]?.tds ?? "" } }))} />
                        </td>
                      ) : null}
                      {withholding.tds ? (
                        <td className="px-3 py-1.5">
                          <Input aria-label={`AIT deducted on invoice ${inv.docNo}`} inputMode="decimal" className="text-right tabular-nums"
                            value={ded[inv.id]?.tds ?? ""} onChange={(e) => setDed((d) => ({ ...d, [inv.id]: { vds: d[inv.id]?.vds ?? "", tds: e.target.value } }))} />
                        </td>
                      ) : null}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            <div className="flex flex-wrap justify-end gap-6 border-t bg-muted/40 px-3 py-2 text-sm">
              <span>Amount to apply: <b className="tabular-nums" data-testid="amount-to-apply">{show(appliedTotal)}</b></span>
              {withholding.show ? (
                <>
                  {withholding.vds ? <span>VDS deducted: <b className="tabular-nums" data-testid="less-vds">{show(vdsTotal)}</b></span> : null}
                  {withholding.tds ? <span>AIT deducted: <b className="tabular-nums" data-testid="less-tds">{show(aitTotal)}</b></span> : null}
                  <span>Cash received: <b className="tabular-nums" data-testid="cash-received">{show(received - vdsTotal - aitTotal)}</b></span>
                </>
              ) : null}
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
