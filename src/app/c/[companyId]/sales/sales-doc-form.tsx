"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ClosingOverrideFields } from "@/components/closing-override";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { TaxSummaryRows, useTaxPreview, type TaxFormData } from "@/components/tax-fields";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addDaysISO, formatAmount, fromMinorUnits, lineAmountMinor, type NumberFormat } from "@/lib/format";
import { COMMON_CURRENCIES } from "@/modules/currencies/currencies";
import { saveSalesDocAction } from "./actions";

export type SalesFormType = "INVOICE" | "SALES_RECEIPT" | "CREDIT_NOTE" | "ESTIMATE";

export interface SalesFormLists {
  customers: { id: string; name: string; termsId: string | null; billingAddress: string; currency?: string | null }[];
  items: { id: string; name: string; description: string; salesPrice: string }[];
  terms: { id: string; name: string; dueDays: number }[];
  depositAccounts: { id: string; label: string; undeposited: boolean }[];
  paymentMethods: string[];
  tax: TaxFormData;
}

export interface SalesFormValues {
  customerId: string;
  date: string;
  docNo: string;
  dueDate: string;
  termsId: string;
  depositAccountId: string;
  paymentMethod: string;
  currency?: string;
  exchangeRate?: string;
  referenceNo: string;
  billingAddress: string;
  message: string;
  memo: string;
  /** EXCLUSIVE / INCLUSIVE, or blank for the company default. */
  priceMode: string;
  lines: { itemId: string; description: string; quantity: string; unitPrice: string; taxCodeId: string }[];
}

interface Row {
  key: number;
  itemId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  taxCodeId: string;
}

const TITLES: Record<SalesFormType, { save: string; date: string; customerOptional: boolean }> = {
  INVOICE: { save: "Save invoice", date: "Invoice date", customerOptional: false },
  SALES_RECEIPT: { save: "Save sales receipt", date: "Sales receipt date", customerOptional: true },
  CREDIT_NOTE: { save: "Save credit note", date: "Credit note date", customerOptional: false },
  ESTIMATE: { save: "Save estimate", date: "Estimate date", customerOptional: false },
};

export function SalesDocForm({
  companyId,
  type,
  documentId,
  initial,
  lists,
  closingDate,
  numberFormat,
  currency,
  canEdit,
  lockedReason,
}: {
  companyId: string;
  type: SalesFormType;
  documentId: string | null;
  initial: SalesFormValues;
  lists: SalesFormLists;
  closingDate: string | null;
  numberFormat: NumberFormat;
  currency: string;
  canEdit: boolean;
  /** Set when the document can no longer be changed (void, converted estimate). */
  lockedReason?: string | null;
}) {
  const [state, action] = useActionState(saveSalesDocAction.bind(null, companyId, type, documentId), {});
  const t = TITLES[type];
  const readOnly = !canEdit || !!lockedReason;

  const [customerId, setCustomerId] = useState(initial.customerId);
  const [date, setDate] = useState(initial.date);
  const [termsId, setTermsId] = useState(initial.termsId);
  const [dueDate, setDueDate] = useState(initial.dueDate);
  const [billingAddress, setBillingAddress] = useState(initial.billingAddress);
  const [docCurrency, setDocCurrency] = useState(initial.currency || currency || "BDT");
  const [exchangeRate, setExchangeRate] = useState(initial.exchangeRate || "1.000000");
  const tax = lists.tax;
  const [priceMode, setPriceMode] = useState(initial.priceMode || tax.defaultPriceMode);
  const [rows, setRows] = useState<Row[]>(() => {
    const r = initial.lines.map((l, i) => ({ ...l, key: i }));
    if (r.length === 0) r.push({ key: 0, itemId: "", description: "", quantity: "1", unitPrice: "", taxCodeId: "" });
    return r;
  });
  const [nextKey, setNextKey] = useState(rows.length);

  const dueFromTerms = (id: string, onDate: string) => {
    const term = lists.terms.find((x) => x.id === id);
    return term ? addDaysISO(onDate, term.dueDays) : onDate;
  };
  const onCustomer = (id: string) => {
    setCustomerId(id);
    const c = lists.customers.find((x) => x.id === id);
    if (c && !documentId) {
      setBillingAddress(c.billingAddress);
      if (c.currency) {
        setDocCurrency(c.currency);
        if (c.currency === currency) setExchangeRate("1.000000");
      }
      if (type === "INVOICE") {
        setTermsId(c.termsId ?? "");
        setDueDate(dueFromTerms(c.termsId ?? "", date));
      }
    }
  };
  const onDate = (d: string) => {
    setDate(d);
    if (type === "INVOICE" && termsId) setDueDate(dueFromTerms(termsId, d));
  };
  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const onItem = (key: number, itemId: string) => {
    const item = lists.items.find((i) => i.id === itemId);
    update(key, { itemId, ...(item ? { description: item.description, unitPrice: item.salesPrice } : {}) });
  };
  const addRow = () => {
    setRows((rs) => [...rs, { key: nextKey, itemId: "", description: "", quantity: "1", unitPrice: "", taxCodeId: "" }]);
    setNextKey((k) => k + 1);
  };

  const amounts = rows.map((r) => lineAmountMinor(r.quantity, r.unitPrice));
  const invalid = amounts.some((a) => a === null);
  const total = amounts.reduce<bigint>((sum, a) => sum + (a ?? BigInt(0)), BigInt(0));
  const show = (v: bigint) => formatAmount(fromMinorUnits(v), numberFormat);
  const payload = rows
    .filter((r) => r.itemId || r.unitPrice.trim() || r.description.trim())
    .map(({ itemId, description, quantity, unitPrice, taxCodeId }) => ({ itemId, description, quantity, unitPrice, taxCodeId: tax.show ? taxCodeId || null : null }));
  const preview = useTaxPreview({
    companyId, enabled: tax.show, side: "SALES", date, priceMode,
    lines: rows.map((r) => ({ taxCodeId: r.taxCodeId, quantity: r.quantity, unitPrice: r.unitPrice })),
  });
  const grossTotal = preview && !preview.error ? preview.totals.gross : null;
  const touchesClosed = !!closingDate && (date <= closingDate || (!!documentId && initial.date <= closingDate));
  const showOverride = type !== "ESTIMATE" && !readOnly && (touchesClosed || state.code === "CLOSED_PERIOD");

  return (
    <ActionForm action={action} className="grid gap-4">
      <FormMessage state={state} />
      <input type="hidden" name="lines" value={JSON.stringify(payload)} />
      {tax.show ? <input type="hidden" name="priceMode" value={priceMode} /> : null}
      <fieldset disabled={readOnly} className="grid gap-4">
        <div className="grid max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t.customerOptional ? "Customer (optional)" : "Customer"} htmlFor="customerId" className="lg:col-span-2">
            <NativeSelect id="customerId" name="customerId" value={customerId} onChange={(e) => onCustomer(e.target.value)}>
              <option value="">{t.customerOptional ? "No customer" : "Choose a customer…"}</option>
              {lists.customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={t.date} htmlFor="date">
            <Input id="date" name="date" type="date" value={date} onChange={(e) => onDate(e.target.value)} required />
          </Field>
          <Field label="No." htmlFor="docNo">
            <Input id="docNo" name="docNo" defaultValue={initial.docNo} placeholder="Auto" maxLength={30} />
          </Field>
          <Field label="Currency" htmlFor="currency">
            <NativeSelect
              id="currency"
              name="currency"
              value={docCurrency}
              onChange={(e) => {
                setDocCurrency(e.target.value);
                if (e.target.value === currency) {
                  setExchangeRate("1.000000");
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
          {docCurrency !== currency ? (
            <Field label={`Exchange Rate (1 ${docCurrency} = ? ${currency})`} htmlFor="exchangeRate">
              <Input
                id="exchangeRate"
                name="exchangeRate"
                type="number"
                step="0.000001"
                value={exchangeRate}
                onChange={(e) => setExchangeRate(e.target.value)}
                required
              />
            </Field>
          ) : (
            <input type="hidden" name="exchangeRate" value="1.000000" />
          )}
          {type === "INVOICE" ? (
            <>
              <Field label="Terms" htmlFor="termsId">
                <NativeSelect id="termsId" name="termsId" value={termsId} onChange={(e) => { setTermsId(e.target.value); setDueDate(dueFromTerms(e.target.value, date)); }}>
                  <option value="">No terms</option>
                  {lists.terms.map((x) => (
                    <option key={x.id} value={x.id}>{x.name}</option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Due date" htmlFor="dueDate">
                <Input id="dueDate" name="dueDate" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
            </>
          ) : null}
          {type === "ESTIMATE" ? (
            <Field label="Expiry date (optional)" htmlFor="dueDate">
              <Input id="dueDate" name="dueDate" type="date" defaultValue={initial.dueDate} />
            </Field>
          ) : null}
          {type === "SALES_RECEIPT" ? (
            <>
              <Field label="Deposit to" htmlFor="depositAccountId" hint="Undeposited Funds holds money until it is banked.">
                <NativeSelect id="depositAccountId" name="depositAccountId" defaultValue={initial.depositAccountId} required>
                  {lists.depositAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.label}</option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Payment method" htmlFor="paymentMethod">
                <NativeSelect id="paymentMethod" name="paymentMethod" defaultValue={initial.paymentMethod}>
                  <option value="">—</option>
                  {lists.paymentMethods.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Reference no." htmlFor="referenceNo">
                <Input id="referenceNo" name="referenceNo" defaultValue={initial.referenceNo} maxLength={60} />
              </Field>
            </>
          ) : null}
          {tax.show ? (
            <Field label="Amounts are" htmlFor="priceModeSelect" hint="Tax-inclusive: the rate you type already contains the tax.">
              <NativeSelect id="priceModeSelect" value={priceMode} onChange={(e) => setPriceMode(e.target.value)}>
                <option value="EXCLUSIVE">Exclusive of tax</option>
                <option value="INCLUSIVE">Inclusive of tax</option>
              </NativeSelect>
            </Field>
          ) : null}
          <Field label="Billing address" htmlFor="billingAddress" className="sm:col-span-2">
            <Input id="billingAddress" name="billingAddress" value={billingAddress} onChange={(e) => setBillingAddress(e.target.value)} maxLength={500} />
          </Field>
        </div>

        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="w-8 px-2 py-2">#</th>
                <th className="min-w-52 px-2 py-2">Product or service</th>
                <th className="min-w-52 px-2 py-2">Description</th>
                <th className="w-24 px-2 py-2 text-right">Qty</th>
                <th className="w-32 px-2 py-2 text-right">Rate</th>
                {tax.show ? <th className="w-44 px-2 py-2">Tax</th> : null}
                <th className="w-36 px-2 py-2 text-right">Amount ({currency})</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.key} className="border-b last:border-0" data-testid={`line-${i + 1}`}>
                  <td className="px-2 py-1.5 text-xs text-muted-foreground">{i + 1}</td>
                  <td className="px-2 py-1.5">
                    <NativeSelect aria-label={`Line ${i + 1} product or service`} value={r.itemId} onChange={(e) => onItem(r.key, e.target.value)}>
                      <option value="">Choose…</option>
                      {lists.items.map((it) => (
                        <option key={it.id} value={it.id}>{it.name}</option>
                      ))}
                    </NativeSelect>
                  </td>
                  <td className="px-2 py-1.5">
                    <Input aria-label={`Line ${i + 1} description`} value={r.description} onChange={(e) => update(r.key, { description: e.target.value })} maxLength={1000} />
                  </td>
                  <td className="px-2 py-1.5">
                    <Input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" className="text-right tabular-nums" value={r.quantity} onChange={(e) => update(r.key, { quantity: e.target.value })} />
                  </td>
                  <td className="px-2 py-1.5">
                    <Input aria-label={`Line ${i + 1} rate`} inputMode="decimal" className="text-right tabular-nums" value={r.unitPrice} onChange={(e) => update(r.key, { unitPrice: e.target.value })} />
                  </td>
                  {tax.show ? (
                    <td className="px-2 py-1.5">
                      <NativeSelect aria-label={`Line ${i + 1} tax`} value={r.taxCodeId} onChange={(e) => update(r.key, { taxCodeId: e.target.value })}>
                        <option value="">No VAT</option>
                        {tax.codes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                      </NativeSelect>
                    </td>
                  ) : null}
                  <td className="px-4 py-1.5 text-right tabular-nums" data-testid={`line-${i + 1}-amount`}>
                    {amounts[i] === null ? <span className="text-destructive">—</span> : show(amounts[i]!)}
                  </td>
                  <td className="px-1 py-1.5">
                    {!readOnly && rows.length > 1 ? (
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove line ${i + 1}`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>×</Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <TaxSummaryRows preview={preview} leadCols={tax.show ? 5 : 4} trailCols={1} numberFormat={numberFormat} />
              <tr className="border-t bg-muted/40 font-medium">
                <td />
                <td className="px-2 py-2">{!readOnly ? <Button type="button" variant="outline" size="sm" onClick={addRow}>Add line</Button> : null}</td>
                <td colSpan={tax.show ? 4 : 3} className="px-2 py-2 text-right">
                  {invalid ? <span className="text-sm font-normal text-destructive">Quantity and rate allow up to 4 decimals.</span> : "Total"}
                </td>
                <td className="px-4 py-2 text-right tabular-nums" data-testid="doc-total">{grossTotal ? formatAmount(grossTotal, numberFormat) : show(total)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="grid max-w-5xl gap-4 sm:grid-cols-2">
          <Field label={type === "ESTIMATE" || type === "INVOICE" ? "Message to customer" : "Message"} htmlFor="message">
            <Input id="message" name="message" defaultValue={initial.message} maxLength={1000} />
          </Field>
          <Field label="Internal memo" htmlFor="memo" hint="Not shown to the customer.">
            <Input id="memo" name="memo" defaultValue={initial.memo} maxLength={1000} />
          </Field>
        </div>
        {showOverride ? <ClosingOverrideFields closingDate={closingDate} /> : null}
      </fieldset>

      <div className="flex flex-wrap gap-2">
        {!readOnly ? <SubmitButton>{t.save}</SubmitButton> : null}
        {!readOnly && documentId && type !== "ESTIMATE" ? (
          <Button type="submit" name="intent" value="void" variant="destructive">Void</Button>
        ) : null}
        <Link href={`/c/${companyId}/sales`} className={buttonVariants({ variant: "outline" })}>{readOnly ? "Back to sales" : "Cancel"}</Link>
      </div>
      {!readOnly && documentId && type !== "ESTIMATE" ? (
        <p className="text-xs text-muted-foreground">
          Saving never alters the posted entry: it is reversed and a new entry is posted. Voiding posts a reversing entry; payments or credits applied to a voided invoice become unapplied credits.
        </p>
      ) : null}
    </ActionForm>
  );
}
