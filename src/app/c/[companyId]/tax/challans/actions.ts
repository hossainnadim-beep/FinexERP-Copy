"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import {
  createChallan,
  updateChallan,
  voidChallan,
  linkCertificatesToChallan,
  unlinkCertificateFromChallan,
  type CreateChallanInput,
  type UpdateChallanInput,
} from "@/modules/tax/challans/service";

export async function saveChallanAction(
  companyId: string,
  challanId: string | null,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = challanId;

  const state = await runAction(async () => {
    const challanNo = text(form, "challanNo");
    const challanDate = text(form, "challanDate");
    const bankName = text(form, "bankName");
    const branchName = text(form, "branchName") || null;
    const district = text(form, "district") || null;
    const economicCode = text(form, "economicCode");
    const taxType = text(form, "taxType") as CreateChallanInput["taxType"];
    const taxPeriod = text(form, "taxPeriod");
    const amount = text(form, "amount");
    const description = text(form, "description") || null;

    if (challanId) {
      const updateData: UpdateChallanInput = {
        challanNo,
        challanDate,
        bankName,
        branchName,
        district,
        economicCode,
        taxType,
        taxPeriod,
        amount,
        description,
      };
      await updateChallan(actor, challanId, updateData);
      return "Challan updated successfully.";
    } else {
      const createData: CreateChallanInput = {
        challanNo,
        challanDate,
        bankName,
        branchName,
        district,
        economicCode,
        taxType,
        taxPeriod,
        amount,
        description,
      };
      const created = await createChallan(actor, createData);
      id = created.id;
      return "Challan created successfully.";
    }
  });

  if (state.error) return state;

  revalidatePath(`/c/${companyId}/tax/challans`);
  revalidatePath(`/c/${companyId}/tax/certificates`);
  if (!challanId && id) {
    redirect(`/c/${companyId}/tax/challans/${id}`);
  }
  return state;
}

export async function voidChallanAction(companyId: string, challanId: string, _prev: FormState): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await voidChallan(actor, challanId);
    return "Challan voided.";
  });

  if (state.error) return state;
  revalidatePath(`/c/${companyId}/tax/challans`);
  revalidatePath(`/c/${companyId}/tax/challans/${challanId}`);
  revalidatePath(`/c/${companyId}/tax/certificates`);
  return state;
}

export async function linkCertificatesAction(
  companyId: string,
  challanId: string,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    const certIds = form.getAll("certificateIds") as string[];
    if (!certIds || certIds.length === 0) {
      throw new Error("Select at least one certificate to link.");
    }
    await linkCertificatesToChallan(actor, challanId, certIds);
    return `Linked ${certIds.length} certificate(s).`;
  });

  if (state.error) return state;
  revalidatePath(`/c/${companyId}/tax/challans/${challanId}`);
  revalidatePath(`/c/${companyId}/tax/certificates`);
  return state;
}

export async function unlinkCertificateAction(
  companyId: string,
  challanId: string,
  certificateId: string,
  _prev: FormState,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await unlinkCertificateFromChallan(actor, challanId, certificateId);
    return "Certificate unlinked.";
  });

  if (state.error) return state;
  revalidatePath(`/c/${companyId}/tax/challans/${challanId}`);
  revalidatePath(`/c/${companyId}/tax/certificates`);
  return state;
}
