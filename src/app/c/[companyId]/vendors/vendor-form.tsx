"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { COMMON_CURRENCIES } from "@/modules/currencies/currencies";
import type { WithholdingFormData } from "@/modules/tax/withholding/form-data";
import { vendorActiveAction, vendorAction } from "../purchases/actions";

export interface VendorValues {
  name: string; email: string; phone: string; address: string; notes: string; termsId: string;
  currency: string; bin: string; tin: string; isVatRegistered: "" | "yes" | "no";
  tdsCategoryId: string; vdsCategoryId: string; hasReturnProof: "yes" | "no";
}

export function VendorForm({
  companyId, vendorId, initial, terms, canEdit, isActive, withholding,
}: {
  companyId: string; vendorId: string | null; initial: VendorValues; terms: { id: string; name: string }[];
  canEdit: boolean; isActive: boolean; withholding: WithholdingFormData;
}) {
  const [state, action] = useActionState(vendorAction.bind(null, companyId, vendorId), {});
  const [activeState, activeAction] = useActionState(vendorActiveAction.bind(null, companyId, vendorId ?? "", !isActive), {});
  return (
    <div className="grid max-w-3xl gap-3">
      <ActionForm action={action} className="grid gap-4">
        <FormMessage state={state} />
        <fieldset disabled={!canEdit} className="grid gap-4 sm:grid-cols-2">
          <Field label="Vendor display name" htmlFor="name" className="sm:col-span-2">
            <Input id="name" name="name" defaultValue={initial.name} required maxLength={160} />
          </Field>
          <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" defaultValue={initial.email} /></Field>
          <Field label="Phone" htmlFor="phone"><Input id="phone" name="phone" defaultValue={initial.phone} /></Field>
          <Field label="Address" htmlFor="address" className="sm:col-span-2">
            <Input id="address" name="address" defaultValue={initial.address} maxLength={500} />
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
          {withholding.show ? (
            <>
              <p className="text-sm font-medium sm:col-span-2">Withholding at source (optional)</p>
              {withholding.tds ? (
                <Field label="Default TDS category" htmlFor="tdsCategoryId">
                  <NativeSelect id="tdsCategoryId" name="tdsCategoryId" defaultValue={initial.tdsCategoryId}>
                    <option value="">None</option>
                    {withholding.tdsCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </NativeSelect>
                </Field>
              ) : null}
              {withholding.vds ? (
                <Field label="Default VDS category" htmlFor="vdsCategoryId">
                  <NativeSelect id="vdsCategoryId" name="vdsCategoryId" defaultValue={initial.vdsCategoryId}>
                    <option value="">None</option>
                    {withholding.vdsCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </NativeSelect>
                </Field>
              ) : null}
              {withholding.tds ? (
                <Field label="Proof of return submission" htmlFor="hasReturnProof" hint="Without it the higher TDS rate applies, where the category has one.">
                  <NativeSelect id="hasReturnProof" name="hasReturnProof" defaultValue={initial.hasReturnProof}>
                    <option value="yes">Has proof</option>
                    <option value="no">No proof</option>
                  </NativeSelect>
                </Field>
              ) : null}
            </>
          ) : null}
        </fieldset>
        <div className="flex gap-2">
          {canEdit ? <SubmitButton>{vendorId ? "Save vendor" : "Create vendor"}</SubmitButton> : null}
          <Link href={`/c/${companyId}/vendors`} className={buttonVariants({ variant: "outline" })}>Back to vendors</Link>
        </div>
      </ActionForm>
      {vendorId && canEdit ? (
        <ActionForm action={activeAction} className="flex items-center gap-2">
          <FormMessage state={activeState} />
          <SubmitButton variant="ghost" size="sm">{isActive ? "Make vendor inactive" : "Make vendor active"}</SubmitButton>
        </ActionForm>
      ) : null}
    </div>
  );
}
