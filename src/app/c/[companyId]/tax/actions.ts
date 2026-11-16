"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import { addTaxRate, createTaxCode, deleteTaxRate, setTaxCodeActive, updateTaxCode, updateTaxRate, type TaxCodeInput, type TaxRateInput } from "@/modules/tax/codes";
import { updateTaxSettings } from "@/modules/tax/settings";

const codeFromForm = (form: FormData): TaxCodeInput => ({
  code: text(form, "code"),
  name: text(form, "name"),
  kind: text(form, "kind") as TaxCodeInput["kind"],
  scope: text(form, "scope") as TaxCodeInput["scope"],
  isRebatableDefault: form.get("isRebatableDefault") === "on",
});

const rateFromForm = (form: FormData): TaxRateInput => ({
  component: text(form, "component") as TaxRateInput["component"],
  basis: text(form, "basis") as TaxRateInput["basis"],
  rate: text(form, "rate"),
  effectiveFrom: text(form, "effectiveFrom"),
  effectiveTo: text(form, "effectiveTo") || undefined,
  legalRef: text(form, "legalRef") || null,
});

export async function saveTaxCodeAction(companyId: string, codeId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = codeId;
  const state = await runAction(async () => {
    if (codeId) await updateTaxCode(actor, codeId, codeFromForm(form));
    else id = (await createTaxCode(actor, codeFromForm(form))).id;
    return "Saved.";
  });
  if (state.error) return state;
  revalidatePath(`/c/${companyId}/tax`);
  if (!codeId) redirect(`/c/${companyId}/tax/${id}`);
  return state;
}

export async function taxCodeActiveAction(companyId: string, codeId: string, isActive: boolean, _prev: FormState): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await setTaxCodeActive(actor, codeId, isActive);
  });
  revalidatePath(`/c/${companyId}/tax`);
  return state;
}

export async function addTaxRateAction(companyId: string, codeId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await addTaxRate(actor, codeId, rateFromForm(form));
    return "Rate added.";
  });
  revalidatePath(`/c/${companyId}/tax/${codeId}`);
  return state;
}

export async function updateTaxRateAction(companyId: string, codeId: string, rateId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await updateTaxRate(actor, rateId, rateFromForm(form));
    return "Rate saved.";
  });
  revalidatePath(`/c/${companyId}/tax/${codeId}`);
  return state;
}

export async function deleteTaxRateAction(companyId: string, codeId: string, rateId: string, _prev: FormState): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await deleteTaxRate(actor, rateId);
  });
  revalidatePath(`/c/${companyId}/tax/${codeId}`);
  return state;
}

export async function taxSettingsAction(companyId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await updateTaxSettings(actor, {
      taxReportingBasis: "ACCRUAL",
      defaultPriceMode: text(form, "defaultPriceMode") as "EXCLUSIVE" | "INCLUSIVE",
    });
    return "Saved.";
  });
  revalidatePath(`/c/${companyId}/tax`);
  return state;
}
