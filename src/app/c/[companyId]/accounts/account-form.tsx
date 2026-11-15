"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { saveAccountAction } from "../actions";

export interface RefData {
  accountTypes: { code: string; name: string; class: string; normalBalance: string }[];
  detailTypes: {
    code: string;
    accountTypeCode: string;
    name: string;
    defaultLineItemCode: string;
    defaultIsCurrent: boolean | null;
    defaultCashflowClass: string;
    defaultIsContra: boolean;
    defaultExpenseNatureCode: string | null;
  }[];
  lineItems: { code: string; statement: string; label: string }[];
  expenseNatures: { code: string; label: string }[];
}

export interface AccountFormValues {
  id: string | null;
  code: string;
  name: string;
  description: string;
  detailTypeCode: string;
  parentId: string;
  lineItemCode: string;
  isCurrent: boolean | null;
  expenseNatureCode: string;
  cashflowClass: string;
  isContra: boolean;
  systemRole: string | null;
}

const CASHFLOW_LABELS: Record<string, string> = {
  OPERATING: "Operating activities",
  INVESTING: "Investing activities",
  FINANCING: "Financing activities",
  CASH_EQUIVALENT: "Cash and cash equivalents",
};

export function AccountForm({
  companyId,
  refData,
  parents,
  initial,
}: {
  companyId: string;
  refData: RefData;
  /** Active accounts that could be a parent (the form filters by type). */
  parents: { id: string; code: string; name: string; accountTypeCode: string }[];
  initial: AccountFormValues;
}) {
  const [state, action] = useActionState(saveAccountAction.bind(null, companyId, initial.id), {});
  const [v, setV] = useState(initial);
  const set = <K extends keyof AccountFormValues>(key: K, value: AccountFormValues[K]) =>
    setV((old) => ({ ...old, [key]: value }));

  const detail = refData.detailTypes.find((d) => d.code === v.detailTypeCode);
  const type = refData.accountTypes.find((t) => t.code === detail?.accountTypeCode);
  const cls = type?.class;
  const isBalanceSheet = cls === "ASSET" || cls === "LIABILITY" || cls === "EQUITY";
  const hasCurrent = cls === "ASSET" || cls === "LIABILITY";
  const isExpense = cls === "EXPENSE";

  // Picking a detail type loads its default reporting classification.
  const onDetailChange = (code: string) => {
    const d = refData.detailTypes.find((x) => x.code === code);
    setV((old) => ({
      ...old,
      detailTypeCode: code,
      parentId: "",
      lineItemCode: d?.defaultLineItemCode ?? "",
      isCurrent: d?.defaultIsCurrent ?? null,
      expenseNatureCode: d?.defaultExpenseNatureCode ?? "",
      cashflowClass: d?.defaultCashflowClass ?? "",
      isContra: d?.defaultIsContra ?? false,
    }));
  };

  const lineItems = refData.lineItems.filter((l) => (l.statement === "SFP") === isBalanceSheet);
  const parentOptions = parents.filter((p) => p.accountTypeCode === type?.code && p.id !== initial.id);
  const normal = type ? (v.isContra ? (type.normalBalance === "DEBIT" ? "Credit" : "Debit") : type.normalBalance === "DEBIT" ? "Debit" : "Credit") : "";

  return (
    <form action={action} className="grid max-w-3xl gap-4">
      <FormMessage state={state} />
      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
          {initial.systemRole ? (
            <CardDescription>
              This is a system account. It can be renamed and renumbered, but its type cannot change and it cannot be made inactive.
            </CardDescription>
          ) : null}
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Detail type" htmlFor="detailTypeCode" hint={type ? `Account type: ${type.name}` : "The account type follows from the detail type."} className="sm:col-span-2">
            <NativeSelect id="detailTypeCode" name="detailTypeCode" value={v.detailTypeCode} onChange={(e) => onDetailChange(e.target.value)} required>
              <option value="" disabled>Choose a detail type…</option>
              {refData.accountTypes.map((t) => (
                <optgroup key={t.code} label={t.name}>
                  {refData.detailTypes
                    .filter((d) => d.accountTypeCode === t.code)
                    .map((d) => (
                      <option key={d.code} value={d.code} disabled={!!initial.systemRole && d.code !== initial.detailTypeCode}>
                        {d.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Code" htmlFor="code">
            <Input id="code" name="code" value={v.code} onChange={(e) => set("code", e.target.value)} maxLength={20} required />
          </Field>
          <Field label="Name" htmlFor="name">
            <Input id="name" name="name" value={v.name} onChange={(e) => set("name", e.target.value)} maxLength={120} required />
          </Field>
          <Field label="Sub-account of" htmlFor="parentId" hint="Optional. The parent must have the same account type.">
            <NativeSelect id="parentId" name="parentId" value={v.parentId} onChange={(e) => set("parentId", e.target.value)}>
              <option value="">None (top-level account)</option>
              {parentOptions.map((p) => (
                <option key={p.id} value={p.id}>{p.code} {p.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Description" htmlFor="description">
            <Input id="description" name="description" value={v.description} onChange={(e) => set("description", e.target.value)} maxLength={500} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Reporting classification</CardTitle>
          <CardDescription>
            Where this account appears in the IFRS financial statements. Defaults come from the detail type; change them only when this account is an exception.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Financial statement line" htmlFor="lineItemCode" hint={isBalanceSheet ? "Statement of Financial Position" : "Statement of Profit or Loss / OCI"}>
            <NativeSelect id="lineItemCode" name="lineItemCode" value={v.lineItemCode} onChange={(e) => set("lineItemCode", e.target.value)} disabled={!detail} required>
              {lineItems.map((l) => (
                <option key={l.code} value={l.code}>{l.label}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Cash flow classification" htmlFor="cashflowClass" hint="Statement of Cash Flows (IAS 7)">
            <NativeSelect id="cashflowClass" name="cashflowClass" value={v.cashflowClass} onChange={(e) => set("cashflowClass", e.target.value)} disabled={!detail} required>
              {Object.entries(CASHFLOW_LABELS)
                .filter(([code]) => code !== "CASH_EQUIVALENT" || cls === "ASSET")
                .map(([code, label]) => (
                  <option key={code} value={code}>{label}</option>
                ))}
            </NativeSelect>
          </Field>
          {hasCurrent ? (
            <Field label="Current or non-current" htmlFor="isCurrent" hint="Current = realised or settled within 12 months.">
              <NativeSelect id="isCurrent" name="isCurrent" value={String(v.isCurrent ?? true)} onChange={(e) => set("isCurrent", e.target.value === "true")}>
                <option value="true">Current</option>
                <option value="false">Non-current</option>
              </NativeSelect>
            </Field>
          ) : null}
          {isExpense ? (
            <Field label="Expense nature" htmlFor="expenseNatureCode" hint="Used for the by-nature Profit or Loss and notes.">
              <NativeSelect id="expenseNatureCode" name="expenseNatureCode" value={v.expenseNatureCode} onChange={(e) => set("expenseNatureCode", e.target.value)} required>
                {refData.expenseNatures.map((n) => (
                  <option key={n.code} value={n.code}>{n.label}</option>
                ))}
              </NativeSelect>
            </Field>
          ) : null}
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="isContra" checked={v.isContra} onChange={(e) => set("isContra", e.target.checked)} className="mt-0.5 size-4 accent-emerald-700" />
            <span>
              Contra account
              <span className="block text-xs text-muted-foreground">
                Carries the opposite normal balance of its type (e.g. Accumulated Depreciation).
                {normal ? ` Normal balance of this account: ${normal}.` : ""}
              </span>
            </span>
          </label>
        </CardContent>
      </Card>

      <div className="flex gap-2">
        <SubmitButton>{initial.id ? "Save changes" : "Create account"}</SubmitButton>
        <Link href={`/c/${companyId}/accounts`} className={buttonVariants({ variant: "outline" })}>Cancel</Link>
      </div>
    </form>
  );
}
