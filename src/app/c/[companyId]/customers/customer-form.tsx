"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { COMMON_CURRENCIES } from "@/modules/currencies/currencies";
import { customerActiveAction, customerAction } from "../sales/actions";

export interface CustomerValues {
  name: string; email: string; phone: string; billingAddress: string; notes: string; termsId: string;
  currency: string; bin: string; tin: string; isVatRegistered: "" | "yes" | "no";
}

export function CustomerForm({
  companyId, customerId, initial, terms, canEdit, isActive,
}: {
  companyId: string; customerId: string | null; initial: CustomerValues; terms: { id: string; name: string }[];
  canEdit: boolean; isActive: boolean;
}) {
  const [state, action] = useActionState(customerAction.bind(null, companyId, customerId), {});
  const [activeState, activeAction] = useActionState(customerActiveAction.bind(null, companyId, customerId ?? "", !isActive), {});
  return (
    <div className="grid max-w-3xl gap-3">
      <ActionForm action={action} className="grid gap-4">
        <FormMessage state={state} />
        <fieldset disabled={!canEdit} className="grid gap-4 sm:grid-cols-2">
          <Field label="Customer display name" htmlFor="name" className="sm:col-span-2">
            <Input id="name" name="name" defaultValue={initial.name} required maxLength={160} />
          </Field>
          <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" defaultValue={initial.email} /></Field>
          <Field label="Phone" htmlFor="phone"><Input id="phone" name="phone" defaultValue={initial.phone} /></Field>
          <Field label="Billing address" htmlFor="billingAddress" className="sm:col-span-2">
            <Input id="billingAddress" name="billingAddress" defaultValue={initial.billingAddress} maxLength={500} />
          </Field>
          <Field label="Default terms" htmlFor="termsId">
            <NativeSelect id="termsId" name="termsId" defaultValue={initial.termsId}>
              <option value="">No default terms</option>
              {terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Preferred currency" htmlFor="currency">
            <NativeSelect id="currency" name="currency" defaultValue={initial.currency || "BDT"}>
              {COMMON_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} - {c.name} ({c.symbol})
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Notes" htmlFor="notes"><Input id="notes" name="notes" defaultValue={initial.notes} maxLength={1000} /></Field>
          <p className="text-sm font-medium sm:col-span-2">Registration details (all optional)</p>
          <Field label="BIN" htmlFor="bin"><Input id="bin" name="bin" defaultValue={initial.bin} /></Field>
          <Field label="TIN" htmlFor="tin"><Input id="tin" name="tin" defaultValue={initial.tin} /></Field>
          <Field label="VAT registered" htmlFor="isVatRegistered">
            <NativeSelect id="isVatRegistered" name="isVatRegistered" defaultValue={initial.isVatRegistered}>
              <option value="">Not stated</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </NativeSelect>
          </Field>
        </fieldset>
        <div className="flex gap-2">
          {canEdit ? <SubmitButton>{customerId ? "Save customer" : "Create customer"}</SubmitButton> : null}
          <Link href={`/c/${companyId}/customers`} className={buttonVariants({ variant: "outline" })}>Back to customers</Link>
        </div>
      </ActionForm>
      {customerId && canEdit ? (
        <ActionForm action={activeAction} className="flex items-center gap-2">
          <FormMessage state={activeState} />
          <SubmitButton variant="ghost" size="sm">{isActive ? "Make customer inactive" : "Make customer active"}</SubmitButton>
        </ActionForm>
      ) : null}
    </div>
  );
}
