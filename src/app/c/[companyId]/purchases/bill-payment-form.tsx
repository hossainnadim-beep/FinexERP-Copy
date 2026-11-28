"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { ClosingOverrideFields } from "@/components/closing-override";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAmount, formatISODate, fromMinorUnits, todayISO, toMinorUnits, type NumberFormat } from "@/lib/format";
import { COMMON_CURRENCIES } from "@/modules/currencies/currencies";
import { CreditTable, payload as creditPayload, total as creditTotal } from "../sales/credit-forms";
import { previewDeductionsAction } from "../tax/preview-action";
import type { WithholdingFormData } from "@/modules/tax/withholding/form-data";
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
  companyId, documentId, initial, vendors, bills, payFromAccounts, paymentMethods, closingDate, numberFormat, dateFormat, currency, canEdit, isVoid, withholding,
}: {
  companyId: string;
  documentId: string | null;
  initial: {
    vendorId: string; date: string; docNo: string; amount: string; paymentAccountId: string;
    paymentMethod: string; referenceNo: string; memo: string; applied: Record<string, string>;
    currency?: string; exchangeRate?: string;
    /** VDS / TDS already on this payment (edit) or the vendor's defaults (new). */
    deductions: { vdsCategoryId: string; tdsCategoryId: string; rows: Record<string, { vds: string; tds: string }> };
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
  withholding: WithholdingFormData;
}) {
  const router = useRouter();
  const [state, action] = useActionState(billPaymentAction.bind(null, companyId, documentId), {});
  const readOnly = !canEdit || isVoid;
  const [date, setDate] = useState(initial.date);
  const [payCurrency, setPayCurrency] = useState(initial.currency || currency || "BDT");
  const [payRate, setPayRate] = useState(initial.exchangeRate || "1.000000");
  const [amount, setAmount] = useState(initial.amount);
  // Until the user types an amount, it follows the total applied (as in QBO).
  const [amountTouched, setAmountTouched] = useState(!!documentId);
  const [applied, setApplied] = useState<Record<string, string>>(initial.applied);
  const [vdsCat, setVdsCat] = useState(initial.deductions.vdsCategoryId);
  const [tdsCat, setTdsCat] = useState(initial.deductions.tdsCategoryId);
  const [ded, setDed] = useState<Record<string, { vds: string; tds: string }>>(initial.deductions.rows);
  const [dedMsg, setDedMsg] = useState<string | null>(null);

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
  const dedAmount = (id: string, k: "vds" | "tds") => (applied[id] && minor(applied[id]) > BigInt(0) ? minor(ded[id]?.[k] ?? "") : BigInt(0));
  const vdsTotal = withholding.vds ? bills.reduce((a, b) => a + dedAmount(b.id, "vds"), BigInt(0)) : BigInt(0);
  const tdsTotal = withholding.tds ? bills.reduce((a, b) => a + dedAmount(b.id, "tds"), BigInt(0)) : BigInt(0);
  const deductionsPayload = !withholding.show ? [] : bills.flatMap((b) => [
    ...(withholding.vds && dedAmount(b.id, "vds") > BigInt(0) ? [{ documentId: b.id, kind: "VDS", categoryId: vdsCat || null, amount: ded[b.id].vds }] : []),
    ...(withholding.tds && dedAmount(b.id, "tds") > BigInt(0) ? [{ documentId: b.id, kind: "TDS", categoryId: tdsCat || null, amount: ded[b.id].tds }] : []),
  ]);
  const calculate = async () => {
    setDedMsg(null);
    const res = await previewDeductionsAction(companyId, {
      vendorId: initial.vendorId, date, applications: payload,
      vdsCategoryId: withholding.vds ? vdsCat || null : null, tdsCategoryId: withholding.tds ? tdsCat || null : null,
    });
    if (res.error) { setDedMsg(res.error); return; }
    const next: Record<string, { vds: string; tds: string }> = {};
    for (const r of res.rows) next[r.billId] = { vds: next[r.billId]?.vds ?? "", tds: next[r.billId]?.tds ?? "", [r.kind === "VDS" ? "vds" : "tds"]: r.amount };
    setDed(next);
    setDedMsg(res.rows.length ? "Deductions calculated. You can adjust the amounts before saving." : "Choose a category first.");
  };
  const payload = Object.entries(applied)
    .filter(([, v]) => v.trim() && minor(v) > BigInt(0))
    .map(([billId, v]) => ({ billId, amount: v }));
  const touchesClosed = !!closingDate && (date <= closingDate || (!!documentId && initial.date <= closingDate));

  return (
    <ActionForm action={action} className="grid gap-4">
      <FormMessage state={state} />
      <input type="hidden" name="applications" value={JSON.stringify(payload)} />
      <input type="hidden" name="deductions" value={JSON.stringify(deductionsPayload)} />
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
          <Field label={withholding.show ? `Amount settled, before deductions (${currency})` : `Amount paid (${currency})`} htmlFor="amount">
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

        {initial.vendorId && withholding.show ? (
          <div className="grid max-w-5xl items-end gap-3 rounded-lg border bg-card p-3 sm:grid-cols-4" data-testid="withholding-panel">
            <p className="text-sm font-medium sm:col-span-4">Withhold at source (optional)</p>
            {withholding.vds ? (
              <Field label="VDS category" htmlFor="vdsCat">
                <NativeSelect id="vdsCat" value={vdsCat} onChange={(e) => setVdsCat(e.target.value)}>
                  <option value="">No VDS</option>
                  {withholding.vdsCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </NativeSelect>
              </Field>
            ) : null}
            {withholding.tds ? (
              <Field label="TDS category" htmlFor="tdsCat">
                <NativeSelect id="tdsCat" value={tdsCat} onChange={(e) => setTdsCat(e.target.value)}>
                  <option value="">No TDS</option>
                  {withholding.tdsCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </NativeSelect>
              </Field>
            ) : null}
            <div>
              <Button type="button" variant="outline" size="sm" onClick={calculate}>Calculate deductions</Button>
            </div>
            {dedMsg ? <p className="text-sm text-muted-foreground sm:col-span-4" role="status" data-testid="deduction-message">{dedMsg}</p> : null}
          </div>
        ) : null}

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
                  {withholding.vds ? <th className="w-32 px-3 py-2 text-right">VDS withheld</th> : null}
                  {withholding.tds ? <th className="w-32 px-3 py-2 text-right">TDS withheld</th> : null}
                </tr>
              </thead>
              <tbody>
                {bills.length === 0 ? (
                  <tr><td colSpan={9} className="px-3 py-4 text-center text-muted-foreground">No open bills. The payment will be held as a credit with this vendor.</td></tr>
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
                      {withholding.vds ? (
                        <td className="px-3 py-1.5">
                          <Input aria-label={`VDS withheld on bill ${b.docNo}`} inputMode="decimal" className="text-right tabular-nums"
                            value={ded[b.id]?.vds ?? ""} onChange={(e) => setDed((d) => ({ ...d, [b.id]: { vds: e.target.value, tds: d[b.id]?.tds ?? "" } }))} />
                        </td>
                      ) : null}
                      {withholding.tds ? (
                        <td className="px-3 py-1.5">
                          <Input aria-label={`TDS withheld on bill ${b.docNo}`} inputMode="decimal" className="text-right tabular-nums"
                            value={ded[b.id]?.tds ?? ""} onChange={(e) => setDed((d) => ({ ...d, [b.id]: { vds: d[b.id]?.vds ?? "", tds: e.target.value } }))} />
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
                  {withholding.vds ? <span>Less VDS: <b className="tabular-nums" data-testid="less-vds">{show(vdsTotal)}</b></span> : null}
                  {withholding.tds ? <span>Less TDS: <b className="tabular-nums" data-testid="less-tds">{show(tdsTotal)}</b></span> : null}
                  <span>Cash paid: <b className="tabular-nums" data-testid="cash-paid">{show(paid - vdsTotal - tdsTotal)}</b></span>
                </>
              ) : null}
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
