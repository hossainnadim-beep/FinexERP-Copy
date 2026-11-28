"use server";

import { revalidatePath } from "next/cache";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import {
  saveDraftSettlement,
  finalizePeriodSettlement,
} from "@/modules/tax/settlement/service";

export async function saveDraftSettlementAction(
  companyId: string,
  taxPeriod: string,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    const notes = text(form, "notes") || null;
    await saveDraftSettlement(actor, taxPeriod, notes);
    return "Saved draft settlement calculation.";
  });

  if (state.error) return state;
  revalidatePath(`/c/${companyId}/tax/settlement`);
  return state;
}

export async function finalizeSettlementAction(
  companyId: string,
  taxPeriod: string,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    const notes = text(form, "notes") || null;
    await finalizePeriodSettlement(actor, taxPeriod, notes);
    return "Settlement finalized and posted to ledger.";
  });

  if (state.error) return state;
  revalidatePath(`/c/${companyId}/tax/settlement`);
  revalidatePath(`/c/${companyId}/journals`);
  return state;
}
