"use client";

import { useActionState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DATE_FORMATS, fiscalYearLabel } from "@/lib/format";
import { saveSettingsAction } from "../actions";

export type SettingsValues = Record<
  | "name" | "legalName" | "address" | "phone" | "email" | "accountingMethod" | "numberFormat" | "dateFormat"
  | "expenseAnalysis" | "ociPresentation" | "interestPaidClass" | "interestReceivedClass"
  | "dividendsReceivedClass" | "dividendsPaidClass" | "bin" | "etin" | "rjscNo" | "tradeLicence"
  | "vatCircle" | "taxCircle" | "homeCurrency" | "countryPackName",
  string
> & { fiscalYearStartMonth: number };

const POLICY = [
  ["OPERATING", "Operating"],
  ["INVESTING", "Investing"],
  ["FINANCING", "Financing"],
] as const;

export function SettingsForm({ companyId, values: v, canEdit }: { companyId: string; values: SettingsValues; canEdit: boolean }) {
  const [state, action] = useActionState(saveSettingsAction.bind(null, companyId), {});
  const txt = (name: keyof SettingsValues, label: string, hint?: string, type = "text") => (
    <Field label={label} htmlFor={name} hint={hint}>
      <Input id={name} name={name} type={type} defaultValue={String(v[name] ?? "")} />
    </Field>
  );
  const sel = (name: keyof SettingsValues, label: string, options: readonly (readonly [string, string])[], hint?: string) => (
    <Field label={label} htmlFor={name} hint={hint}>
      {/* key: remount when the saved value changes, so the dropdown shows it after a save */}
      <NativeSelect key={String(v[name])} id={name} name={name} defaultValue={String(v[name])}>
        {options.map(([value, text]) => (
          <option key={value} value={value}>{text}</option>
        ))}
      </NativeSelect>
    </Field>
  );

  return (
    <ActionForm action={action} className="grid max-w-3xl gap-4">
      <fieldset disabled={!canEdit} className="grid gap-4">
        <Card>
          <CardHeader><CardTitle>Company</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {txt("name", "Company name")}
            {txt("legalName", "Legal name")}
            {txt("email", "Email", undefined, "email")}
            {txt("phone", "Phone")}
            <div className="sm:col-span-2">{txt("address", "Registered address")}</div>
            <Field label="Country pack" htmlFor="countryPackName">
              <Input id="countryPackName" value={v.countryPackName} disabled readOnly />
            </Field>
            <Field label="Home currency" htmlFor="homeCurrency" hint="Fixed once the company is created.">
              <Input id="homeCurrency" value={v.homeCurrency} disabled readOnly />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Accounting</CardTitle>
            <CardDescription>
              The ledger is always kept on the accrual basis. The accounting method only sets the default basis for management reports; each report can be switched when it is run.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {sel("fiscalYearStartMonth", "Fiscal year", Array.from({ length: 12 }, (_, i) => [String(i + 1), fiscalYearLabel(i + 1)] as const))}
            {sel("accountingMethod", "Accounting method (report default)", [["ACCRUAL", "Accrual"], ["CASH", "Cash"]])}
            {sel("numberFormat", "Number format", [["SOUTH_ASIAN", "1,00,00,000.00 (lakh / crore)"], ["INTERNATIONAL", "10,000,000.00 (international)"]])}
            {sel("dateFormat", "Date format", DATE_FORMATS.map((f) => [f, f] as const))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>IFRS presentation policies</CardTitle>
            <CardDescription>Applied consistently in every period (IAS 1, IAS 7).</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {sel("expenseAnalysis", "Expenses analysed by", [["FUNCTION", "Function (cost of sales, distribution, administrative)"], ["NATURE", "Nature"]])}
            {sel("ociPresentation", "Comprehensive income", [["SINGLE_STATEMENT", "Single statement"], ["TWO_STATEMENTS", "Two statements"]])}
            {sel("interestPaidClass", "Interest paid", POLICY, "Cash flow classification")}
            {sel("interestReceivedClass", "Interest received", POLICY, "Cash flow classification")}
            {sel("dividendsReceivedClass", "Dividends received", POLICY, "Cash flow classification")}
            {sel("dividendsPaidClass", "Dividends paid", POLICY, "Cash flow classification")}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Registration details</CardTitle>
            <CardDescription>All optional. Fill in whatever applies to this company.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {txt("bin", "BIN (VAT registration)")}
            {txt("etin", "e-TIN")}
            {txt("rjscNo", "RJSC registration number")}
            {txt("tradeLicence", "Trade licence")}
            {txt("vatCircle", "VAT circle / commissionerate")}
            {txt("taxCircle", "Tax circle / zone")}
          </CardContent>
        </Card>
      </fieldset>
      <FormMessage state={state} />
      {canEdit ? (
        <div><SubmitButton>Save settings</SubmitButton></div>
      ) : (
        <p className="text-sm text-muted-foreground">Only an Admin can change company settings.</p>
      )}
    </ActionForm>
  );
}
