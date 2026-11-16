"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addTaxRateAction, deleteTaxRateAction, saveTaxCodeAction, taxCodeActiveAction, taxSettingsAction, updateTaxRateAction } from "./actions";

export function TaxCodeForm({ companyId, codeId, initial }: {
  companyId: string; codeId: string | null;
  initial: { code: string; name: string; kind: string; scope: string; isRebatableDefault: boolean };
}) {
  const [state, action] = useActionState(saveTaxCodeAction.bind(null, companyId, codeId), {});
  return (
    <ActionForm action={action} className="grid max-w-3xl gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2"><FormMessage state={state} /></div>
      <Field label="Code" htmlFor="code"><Input id="code" name="code" defaultValue={initial.code} required maxLength={20} /></Field>
      <Field label="Name" htmlFor="name"><Input id="name" name="name" defaultValue={initial.name} required maxLength={120} /></Field>
      <Field label="Kind" htmlFor="kind" hint="Zero-rated and exempt codes carry no rate.">
        <NativeSelect id="kind" name="kind" defaultValue={initial.kind}>
          <option value="STANDARD">Standard rate</option>
          <option value="REDUCED">Reduced rate</option>
          <option value="SPECIFIC">Specific rate</option>
          <option value="ZERO_RATED">Zero-rated (exports)</option>
          <option value="EXEMPT">Exempt</option>
          <option value="IMPORT">VAT on imports</option>
        </NativeSelect>
      </Field>
      <Field label="Used on" htmlFor="scope">
        <NativeSelect id="scope" name="scope" defaultValue={initial.scope}>
          <option value="BOTH">Sales and purchases</option>
          <option value="SALES">Sales only</option>
          <option value="PURCHASES">Purchases only</option>
        </NativeSelect>
      </Field>
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="isRebatableDefault" defaultChecked={initial.isRebatableDefault} />
        Input VAT is rebatable by default on purchase lines (can be changed on each line)
      </label>
      <div className="flex gap-2 sm:col-span-2">
        <SubmitButton>{codeId ? "Save tax code" : "Create tax code"}</SubmitButton>
        <Link href={`/c/${companyId}/tax`} className={buttonVariants({ variant: "outline" })}>Back</Link>
      </div>
    </ActionForm>
  );
}

export function ActiveToggle({ companyId, codeId, isActive }: { companyId: string; codeId: string; isActive: boolean }) {
  const [state, action] = useActionState(taxCodeActiveAction.bind(null, companyId, codeId, !isActive), {});
  return (
    <ActionForm action={action} className="flex items-center gap-2">
      <FormMessage state={state} />
      <SubmitButton variant="ghost" size="sm">{isActive ? "Make tax code inactive" : "Make tax code active"}</SubmitButton>
    </ActionForm>
  );
}

type RateValues = { component: string; basis: string; rate: string; effectiveFrom: string; effectiveTo: string; legalRef: string };

/** One rate: add (rateId null) or edit/remove an existing one. */
export function RateForm({ companyId, codeId, rateId, initial }: { companyId: string; codeId: string; rateId: string | null; initial: RateValues }) {
  const [state, action] = useActionState(
    rateId ? updateTaxRateAction.bind(null, companyId, codeId, rateId) : addTaxRateAction.bind(null, companyId, codeId), {});
  const [delState, delAction] = useActionState(deleteTaxRateAction.bind(null, companyId, codeId, rateId ?? ""), {});
  return (
    <div className="grid gap-2" data-testid={rateId ? "rate-row" : "rate-new"}>
      <ActionForm action={action} className="grid items-end gap-2 sm:grid-cols-6">
        <Field label="Component" htmlFor={`c-${rateId}`}>
          <NativeSelect id={`c-${rateId}`} name="component" defaultValue={initial.component}>
            <option value="VAT">VAT</option><option value="SD">Supplementary duty</option>
          </NativeSelect>
        </Field>
        <Field label="Basis" htmlFor={`b-${rateId}`}>
          <NativeSelect id={`b-${rateId}`} name="basis" defaultValue={initial.basis}>
            <option value="PERCENT">Percent</option><option value="FIXED_PER_UNIT">Amount per unit</option>
          </NativeSelect>
        </Field>
        <Field label="Rate" htmlFor={`r-${rateId}`}><Input id={`r-${rateId}`} name="rate" inputMode="decimal" defaultValue={initial.rate} required /></Field>
        <Field label="From" htmlFor={`f-${rateId}`}><Input id={`f-${rateId}`} name="effectiveFrom" type="date" defaultValue={initial.effectiveFrom} required /></Field>
        <Field label="To (optional)" htmlFor={`t-${rateId}`}><Input id={`t-${rateId}`} name="effectiveTo" type="date" defaultValue={initial.effectiveTo} /></Field>
        <Field label="Section / reference" htmlFor={`l-${rateId}`}><Input id={`l-${rateId}`} name="legalRef" defaultValue={initial.legalRef} maxLength={200} /></Field>
        <div className="flex items-center gap-2 sm:col-span-6">
          <SubmitButton size="sm">{rateId ? "Save rate" : "Add rate"}</SubmitButton>
          <FormMessage state={state} />
        </div>
      </ActionForm>
      {rateId ? (
        <ActionForm action={delAction} className="flex items-center gap-2">
          <SubmitButton variant="ghost" size="xs">Remove rate</SubmitButton>
          <FormMessage state={delState} />
        </ActionForm>
      ) : null}
    </div>
  );
}

export function TaxSettingsForm({ companyId, defaultPriceMode }: { companyId: string; defaultPriceMode: string }) {
  const [state, action] = useActionState(taxSettingsAction.bind(null, companyId), {});
  return (
    <ActionForm action={action} className="grid max-w-xl gap-3">
      <FormMessage state={state} />
      <Field label="Default pricing on new documents" htmlFor="defaultPriceMode" hint="Each document can override this.">
        <NativeSelect id="defaultPriceMode" name="defaultPriceMode" defaultValue={defaultPriceMode}>
          <option value="EXCLUSIVE">Amounts are exclusive of tax</option>
          <option value="INCLUSIVE">Amounts are inclusive of tax</option>
        </NativeSelect>
      </Field>
      <p className="text-sm text-muted-foreground">Tax reporting basis: accrual (invoice basis). Cash-basis tax reporting is not available yet.</p>
      <div><SubmitButton>Save tax settings</SubmitButton></div>
    </ActionForm>
  );
}
