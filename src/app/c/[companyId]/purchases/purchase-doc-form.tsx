"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ClosingOverrideFields } from "@/components/closing-override";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { TaxSummaryRows, useTaxPreview, type TaxFormData } from "@/components/tax-fields";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addDaysISO, formatAmount, fromMinorUnits, toMinorUnits, type NumberFormat } from "@/lib/format";
import { COMMON_CURRENCIES } from "@/modules/currencies/currencies";
import { savePurchaseDocAction } from "./actions";

export type PurchaseFormType = "BILL" | "EXPENSE" | "CHEQUE" | "VENDOR_CREDIT";

export interface PurchaseFormLists {
  vendors: { id: string; name: string; termsId: string | null; currency?: string | null }[];
  terms: { id: string; name: string; dueDays: number }[];
  lineAccounts: { id: string; label: string }[];
  payFromAccounts: { id: string; label: string; creditCard: boolean }[];
  paymentMethods: string[];
  tax: TaxFormData;
}

export interface PurchaseFormValues {
  vendorId: string;
  date: string;
  docNo: string;
  dueDate: string;
  termsId: string;
  paymentAccountId: string;
  paymentMethod: string;
  currency?: string;
  exchangeRate?: string;
  referenceNo: string;
  memo: string;
  /** EXCLUSIVE / INCLUSIVE, or blank for the company default. */
  priceMode: string;
  lines: { accountId: string; description: string; amount: string; taxCodeId: string; rebatable: boolean }[];
}

interface Row {
  key: number;
  accountId: string;
  description: string;
  amount: string;
  taxCodeId: string;
  rebatable: boolean;
}

const TITLES: Record<PurchaseFormType, { save: string; date: string; vendorLabel: string; vendorOptional: boolean; reference: string }> = {
  BILL: { save: "Save bill", date: "Bill date", vendorLabel: "Vendor", vendorOptional: false, reference: "Vendor's bill no." },
  EXPENSE: { save: "Save expense", date: "Payment date", vendorLabel: "Payee (optional)", vendorOptional: true, reference: "Reference no." },
  CHEQUE: { save: "Save cheque", date: "Cheque date", vendorLabel: "Payee (optional)", vendorOptional: true, reference: "Cheque no." },
  VENDOR_CREDIT: { save: "Save vendor credit", date: "Credit date", vendorLabel: "Vendor", vendorOptional: false, reference: "Vendor's credit no." },
};

export function PurchaseDocForm({
  companyId, type, documentId, initial, lists, closingDate, numberFormat, currency, canEdit, lockedReason,
}: {
  companyId: string;
  type: PurchaseFormType;
  documentId: string | null;
  initial: PurchaseFormValues;
  lists: PurchaseFormLists;
  closingDate: string | null;
  numberFormat: NumberFormat;
  currency: string;
  canEdit: boolean;
  /** Set when the document can no longer be changed (void). */
  lockedReason?: string | null;
}) {
  const [state, action] = useActionState(savePurchaseDocAction.bind(null, companyId, type, documentId), {});
  const t = TITLES[type];
  const readOnly = !canEdit || !!lockedReason;
  const paid = type === "EXPENSE" || type === "CHEQUE";
  const payFrom = type === "CHEQUE" ? lists.payFromAccounts.filter((a) => !a.creditCard) : lists.payFromAccounts;

  const [vendorId, setVendorId] = useState(initial.vendorId);
  const [date, setDate] = useState(initial.date);
  const [termsId, setTermsId] = useState(initial.termsId);
  const [dueDate, setDueDate] = useState(initial.dueDate);
  const [docCurrency, setDocCurrency] = useState(initial.currency || currency || "BDT");
  const [exchangeRate, setExchangeRate] = useState(initial.exchangeRate || "1.000000");
  const tax = lists.tax;
  const [priceMode, setPriceMode] = useState(initial.priceMode || tax.defaultPriceMode);
  const [rows, setRows] = useState<Row[]>(() => {
    const r = initial.lines.map((l, i) => ({ ...l, key: i }));
    if (r.length === 0) r.push({ key: 0, accountId: "", description: "", amount: "", taxCodeId: "", rebatable: true });
    return r;
  });
  const [nextKey, setNextKey] = useState(rows.length);

  const dueFromTerms = (id: string, onDate: string) => {
    const term = lists.terms.find((x) => x.id === id);
    return term ? addDaysISO(onDate, term.dueDays) : onDate;
  };
  const onVendor = (id: string) => {
    setVendorId(id);
    const v = lists.vendors.find((x) => x.id === id);
    if (v && !documentId) {
      if (v.currency) {
        setDocCurrency(v.currency);
        if (v.currency === currency) setExchangeRate("1.000000");
      }
      if (type === "BILL") {
        setTermsId(v.termsId ?? "");
        setDueDate(dueFromTerms(v.termsId ?? "", date));
      }
    }
  };
  const onDate = (d: string) => {
    setDate(d);
    if (type === "BILL" && termsId) setDueDate(dueFromTerms(termsId, d));
  };
  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addRow = () => {
    setRows((rs) => [...rs, { key: nextKey, accountId: "", description: "", amount: "", taxCodeId: "", rebatable: true }]);
    setNextKey((k) => k + 1);
  };

  const amounts = rows.map((r) => (r.amount.trim() === "" ? BigInt(0) : toMinorUnits(r.amount)));
  const invalid = amounts.some((a) => a === null);
  const total = amounts.reduce<bigint>((sum, a) => sum + (a ?? BigInt(0)), BigInt(0));
  const show = (v: bigint) => formatAmount(fromMinorUnits(v), numberFormat);
  const payload = rows
    .filter((r) => r.accountId || r.amount.trim() || r.description.trim())
    .map(({ accountId, description, amount, taxCodeId, rebatable }) => ({ accountId, description, amount, taxCodeId: tax.show ? taxCodeId || null : null, rebatable: tax.show && taxCodeId ? rebatable : null }));
  const preview = useTaxPreview({
    companyId, enabled: tax.show, side: "PURCHASES", date, priceMode,
    lines: rows.map((r) => ({ taxCodeId: r.taxCodeId, amount: r.amount.trim() === "" ? "0" : r.amount, rebatable: r.rebatable })),
  });
  const grossTotal = preview && !preview.error ? preview.totals.gross : null;
  const touchesClosed = !!closingDate && (date <= closingDate || (!!documentId && initial.date <= closingDate));
  const showOverride = !readOnly && (touchesClosed || state.code === "CLOSED_PERIOD");

  return (
    <ActionForm action={action} className="grid gap-4">
      <FormMessage state={state} />
      <input type="hidden" name="lines" value={JSON.stringify(payload)} />
      {tax.show ? <input type="hidden" name="priceMode" value={priceMode} /> : null}
      <fieldset disabled={readOnly} className="grid gap-4">
        <div className="grid max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t.vendorLabel} htmlFor="vendorId" className="lg:col-span-2">
            <NativeSelect id="vendorId" name="vendorId" value={vendorId} onChange={(e) => onVendor(e.target.value)}>
              <option value="">{t.vendorOptional ? "No payee" : "Choose a vendor…"}</option>
              {lists.vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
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
          {type === "BILL" ? (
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
          {paid ? (
            <>
              <Field label="Paid from" htmlFor="paymentAccountId" hint={type === "CHEQUE" ? "Bank accounts only." : "Bank, cash or credit card."}>
                <NativeSelect id="paymentAccountId" name="paymentAccountId" defaultValue={initial.paymentAccountId} required>
                  <option value="">Choose an account…</option>
                  {payFrom.map((a) => (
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
            </>
          ) : null}
          <Field label={t.reference} htmlFor="referenceNo">
            <Input id="referenceNo" name="referenceNo" defaultValue={initial.referenceNo} maxLength={60} />
          </Field>
        </div>

        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="w-8 px-2 py-2">#</th>
                <th className="min-w-64 px-2 py-2">Category (account)</th>
                <th className="min-w-52 px-2 py-2">Description</th>
                <th className="w-40 px-2 py-2 text-right">Amount ({currency})</th>
                {tax.show ? <th className="w-44 px-2 py-2">Tax</th> : null}
                {tax.show ? <th className="w-20 px-2 py-2" title="Input VAT can be claimed back">Rebatable</th> : null}
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.key} className="border-b last:border-0" data-testid={`line-${i + 1}`}>
                  <td className="px-2 py-1.5 text-xs text-muted-foreground">{i + 1}</td>
                  <td className="px-2 py-1.5">
                    <NativeSelect aria-label={`Line ${i + 1} account`} value={r.accountId} onChange={(e) => update(r.key, { accountId: e.target.value })}>
                      <option value="">Choose…</option>
                      {lists.lineAccounts.map((a) => (
                        <option key={a.id} value={a.id}>{a.label}</option>
                      ))}
                    </NativeSelect>
                  </td>
                  <td className="px-2 py-1.5">
                    <Input aria-label={`Line ${i + 1} description`} value={r.description} onChange={(e) => update(r.key, { description: e.target.value })} maxLength={1000} />
                  </td>
                  <td className="px-2 py-1.5">
                    <Input aria-label={`Line ${i + 1} amount`} inputMode="decimal" className="text-right tabular-nums" value={r.amount} onChange={(e) => update(r.key, { amount: e.target.value })} />
                  </td>
                  {tax.show ? (
                    <>
                      <td className="px-2 py-1.5">
                        <NativeSelect aria-label={`Line ${i + 1} tax`} value={r.taxCodeId}
                          onChange={(e) => update(r.key, { taxCodeId: e.target.value, rebatable: tax.codes.find((c) => c.id === e.target.value)?.rebatable ?? true })}>
                          <option value="">No VAT</option>
                          {tax.codes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                        </NativeSelect>
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        {r.taxCodeId ? <input type="checkbox" aria-label={`Line ${i + 1} VAT rebatable`} checked={r.rebatable} onChange={(e) => update(r.key, { rebatable: e.target.checked })} /> : null}
                      </td>
                    </>
                  ) : null}
                  <td className="px-1 py-1.5">
                    {!readOnly && rows.length > 1 ? (
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove line ${i + 1}`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>×</Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <TaxSummaryRows preview={preview} leadCols={3} trailCols={tax.show ? 3 : 1} numberFormat={numberFormat} />
              <tr className="border-t bg-muted/40 font-medium">
                <td />
                <td className="px-2 py-2">{!readOnly ? <Button type="button" variant="outline" size="sm" onClick={addRow}>Add line</Button> : null}</td>
                <td className="px-2 py-2 text-right">
                  {invalid ? <span className="text-sm font-normal text-destructive">Amounts allow up to 2 decimals.</span> : "Total"}
                </td>
                <td className="px-4 py-2 text-right tabular-nums" data-testid="doc-total">{grossTotal ? formatAmount(grossTotal, numberFormat) : show(total)}</td>
                {tax.show ? <><td /><td /></> : null}
                <td />
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="grid max-w-5xl gap-4 sm:grid-cols-2">
          {tax.show ? (
            <Field label="Amounts are" htmlFor="priceModeSelect" hint="Tax-inclusive: the amount you type already contains the tax.">
              <NativeSelect id="priceModeSelect" value={priceMode} onChange={(e) => setPriceMode(e.target.value)}>
                <option value="EXCLUSIVE">Exclusive of tax</option>
                <option value="INCLUSIVE">Inclusive of tax</option>
              </NativeSelect>
            </Field>
          ) : null}
          <Field label="Memo" htmlFor="memo" hint="Internal note.">
            <Input id="memo" name="memo" defaultValue={initial.memo} maxLength={1000} />
          </Field>
        </div>
        {showOverride ? <ClosingOverrideFields closingDate={closingDate} /> : null}
      </fieldset>

      <div className="flex flex-wrap gap-2">
        {!readOnly ? <SubmitButton>{t.save}</SubmitButton> : null}
        {!readOnly && documentId ? <Button type="submit" name="intent" value="void" variant="destructive">Void</Button> : null}
        <Link href={`/c/${companyId}/purchases`} className={buttonVariants({ variant: "outline" })}>{readOnly ? "Back to purchases" : "Cancel"}</Link>
      </div>
      {!readOnly && documentId ? (
        <p className="text-xs text-muted-foreground">
          Saving never alters the posted entry: it is reversed and a new entry is posted. Voiding posts a reversing entry; payments or credits applied to a voided bill become unapplied credits.
        </p>
      ) : null}
    </ActionForm>
  );
}
