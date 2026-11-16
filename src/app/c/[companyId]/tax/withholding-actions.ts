"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import {
  addWithholdingRate, createWithholdingCategory, deleteWithholdingRate, setWithholdingCategoryActive, updateWithholdingCategory, updateWithholdingRate,
  type WithholdingCategoryInput, type WithholdingRateInput,
} from "@/modules/tax/withholding/categories";
import { recordCertificate, withdrawCertificate } from "@/modules/tax/withholding/certificates";

const rateFromForm = (form: FormData): WithholdingRateInput => ({
  rate: text(form, "rate"),
  rateNoReturn: text(form, "rateNoReturn") || undefined,
  threshold: text(form, "threshold") || undefined,
  effectiveFrom: text(form, "effectiveFrom"),
  effectiveTo: text(form, "effectiveTo") || undefined,
  legalRef: text(form, "legalRef") || null,
});

export async function saveCategoryAction(companyId: string, categoryId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = categoryId;
  const state = await runAction(async () => {
    const common = { name: text(form, "name"), base: text(form, "base") as WithholdingCategoryInput["base"], legalRef: text(form, "legalRef") || null };
    if (categoryId) await updateWithholdingCategory(actor, categoryId, common);
    else id = (await createWithholdingCategory(actor, { ...common, kind: text(form, "kind") as WithholdingCategoryInput["kind"] })).id;
    return "Saved.";
  });
  if (state.error) return state;
  revalidatePath(`/c/${companyId}/tax/withholding`);
  if (!categoryId) redirect(`/c/${companyId}/tax/withholding/${id}`);
  return state;
}

export async function categoryActiveAction(companyId: string, categoryId: string, isActive: boolean, _prev: FormState): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await setWithholdingCategoryActive(actor, categoryId, isActive);
  });
  revalidatePath(`/c/${companyId}/tax/withholding`);
  return state;
}

export async function addRateAction(companyId: string, categoryId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await addWithholdingRate(actor, categoryId, rateFromForm(form));
    return "Rate added.";
  });
  revalidatePath(`/c/${companyId}/tax/withholding/${categoryId}`);
  return state;
}

export async function updateRateAction(companyId: string, categoryId: string, rateId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await updateWithholdingRate(actor, rateId, rateFromForm(form));
    return "Rate saved.";
  });
  revalidatePath(`/c/${companyId}/tax/withholding/${categoryId}`);
  return state;
}

export async function deleteRateAction(companyId: string, categoryId: string, rateId: string, _prev: FormState): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await deleteWithholdingRate(actor, rateId);
  });
  revalidatePath(`/c/${companyId}/tax/withholding/${categoryId}`);
  return state;
}

export async function recordCertificateAction(companyId: string, certificateId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await recordCertificate(actor, certificateId, {
      certificateNo: text(form, "certificateNo"), issueDate: text(form, "issueDate"),
      challanNo: text(form, "challanNo") || null, challanDate: text(form, "challanDate") || undefined,
    });
    return "Certificate recorded.";
  });
  revalidatePath(`/c/${companyId}/tax/certificates`);
  return state;
}

export async function withdrawCertificateAction(companyId: string, certificateId: string, _prev: FormState): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await withdrawCertificate(actor, certificateId);
    return "Certificate withdrawn.";
  });
  revalidatePath(`/c/${companyId}/tax/certificates`);
  return state;
}
