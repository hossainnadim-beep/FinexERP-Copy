"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addRateAction, categoryActiveAction, deleteRateAction, recordCertificateAction, saveCategoryAction, updateRateAction, withdrawCertificateAction,
} from "./withholding-actions";

export function CategoryForm({ companyId, categoryId, kinds, initial }: {
  companyId: string; categoryId: string | null; kinds: { value: string; label: string }[];
  initial: { kind: string; name: string; base: string; legalRef: string };
}) {
  const [state, action] = useActionState(saveCategoryAction.bind(null, companyId, categoryId), {});
  return (
    <ActionForm action={action} className="grid max-w-3xl gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2"><FormMessage state={state} /></div>
      <Field label="Type" htmlFor="kind">
        <NativeSelect id="kind" name="kind" defaultValue={initial.kind} disabled={!!categoryId}>
          {kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </NativeSelect>
      </Field>
      <Field label="Name" htmlFor="name"><Input id="name" name="name" defaultValue={initial.name} required maxLength={120} /></Field>
      <Field label="The rate applies to" htmlFor="base" hint="Chosen once per category; it cannot change after the category has been used on a payment.">
        <NativeSelect id="base" name="base" defaultValue={initial.base}>
          <option value="VAT_AMOUNT">The VAT on the bill (in proportion to what is paid)</option>
          <option value="NET_VALUE">The bill value excluding VAT (in proportion to what is paid)</option>
          <option value="GROSS_PAYMENT">The amount paid</option>
        </NativeSelect>
      </Field>
      <Field label="Section / reference (optional)" htmlFor="legalRef"><Input id="legalRef" name="legalRef" defaultValue={initial.legalRef} maxLength={200} /></Field>
      <div className="flex gap-2 sm:col-span-2">
        <SubmitButton>{categoryId ? "Save category" : "Create category"}</SubmitButton>
        <Link href={`/c/${companyId}/tax/withholding`} className={buttonVariants({ variant: "outline" })}>Back</Link>
      </div>
    </ActionForm>
  );
}

export function CategoryActiveToggle({ companyId, categoryId, isActive }: { companyId: string; categoryId: string; isActive: boolean }) {
  const [state, action] = useActionState(categoryActiveAction.bind(null, companyId, categoryId, !isActive), {});
  return (
    <ActionForm action={action} className="flex items-center gap-2">
      <FormMessage state={state} />
      <SubmitButton variant="ghost" size="sm">{isActive ? "Make category inactive" : "Make category active"}</SubmitButton>
    </ActionForm>
  );
}

type RateValues = { rate: string; rateNoReturn: string; threshold: string; effectiveFrom: string; effectiveTo: string; legalRef: string };

export function WithholdingRateForm({ companyId, categoryId, rateId, initial }: { companyId: string; categoryId: string; rateId: string | null; initial: RateValues }) {
  const [state, action] = useActionState(rateId ? updateRateAction.bind(null, companyId, categoryId, rateId) : addRateAction.bind(null, companyId, categoryId), {});
  const [delState, delAction] = useActionState(deleteRateAction.bind(null, companyId, categoryId, rateId ?? ""), {});
  const k = rateId ?? "new";
  return (
    <div className="grid gap-2" data-testid={rateId ? "wrate-row" : "wrate-new"}>
      <ActionForm action={action} className="grid items-end gap-2 sm:grid-cols-6">
        <Field label="Rate %" htmlFor={`r-${k}`}><Input id={`r-${k}`} name="rate" inputMode="decimal" defaultValue={initial.rate} required /></Field>
        <Field label="Rate % without proof of return" htmlFor={`n-${k}`}><Input id={`n-${k}`} name="rateNoReturn" inputMode="decimal" defaultValue={initial.rateNoReturn} /></Field>
        <Field label="Threshold (base below this: nothing withheld)" htmlFor={`h-${k}`}><Input id={`h-${k}`} name="threshold" inputMode="decimal" defaultValue={initial.threshold} /></Field>
        <Field label="From" htmlFor={`f-${k}`}><Input id={`f-${k}`} name="effectiveFrom" type="date" defaultValue={initial.effectiveFrom} required /></Field>
        <Field label="To (optional)" htmlFor={`t-${k}`}><Input id={`t-${k}`} name="effectiveTo" type="date" defaultValue={initial.effectiveTo} /></Field>
        <Field label="Section / reference" htmlFor={`l-${k}`}><Input id={`l-${k}`} name="legalRef" defaultValue={initial.legalRef} maxLength={200} /></Field>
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

export function RecordCertificateForm({ companyId, certificateId, today }: { companyId: string; certificateId: string; today: string }) {
  const [state, action] = useActionState(recordCertificateAction.bind(null, companyId, certificateId), {});
  return (
    <ActionForm action={action} className="grid items-end gap-2 sm:grid-cols-5" data-testid="record-certificate">
      <Field label="Certificate no." htmlFor={`cn-${certificateId}`}><Input id={`cn-${certificateId}`} name="certificateNo" required maxLength={60} /></Field>
      <Field label="Certificate date" htmlFor={`cd-${certificateId}`}><Input id={`cd-${certificateId}`} name="issueDate" type="date" defaultValue={today} required /></Field>
      <Field label="Challan no." htmlFor={`ch-${certificateId}`}><Input id={`ch-${certificateId}`} name="challanNo" maxLength={60} /></Field>
      <Field label="Challan date" htmlFor={`cdt-${certificateId}`}><Input id={`cdt-${certificateId}`} name="challanDate" type="date" /></Field>
      <div className="flex items-center gap-2"><SubmitButton size="sm">Record</SubmitButton></div>
      <div className="sm:col-span-5"><FormMessage state={state} /></div>
    </ActionForm>
  );
}

export function WithdrawCertificateForm({ companyId, certificateId }: { companyId: string; certificateId: string }) {
  const [state, action] = useActionState(withdrawCertificateAction.bind(null, companyId, certificateId), {});
  return (
    <ActionForm action={action} className="flex items-center gap-2">
      <SubmitButton variant="ghost" size="xs">Withdraw</SubmitButton>
      <FormMessage state={state} />
    </ActionForm>
  );
}
