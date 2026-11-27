"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import {
  createBudget,
  updateBudget,
  deleteBudget,
  copyFromActuals,
  type BudgetInput,
} from "@/modules/budgets/service";

export async function saveBudgetAction(
  companyId: string,
  budgetId: string | null,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let savedId = budgetId ?? "";
  const state = await runAction(async () => {
    let lines: BudgetInput["lines"] = [];
    try {
      lines = JSON.parse(text(form, "lines"));
    } catch {
      lines = [];
    }
    const input: BudgetInput = {
      name: text(form, "name"),
      fiscalYear: Number(text(form, "fiscalYear")),
      classId: text(form, "classId") || null,
      locationId: text(form, "locationId") || null,
      lines,
    };
    if (budgetId) {
      await updateBudget(actor, budgetId, input);
    } else {
      const res = await createBudget(actor, input);
      savedId = res.id;
    }
  });
  if (state.error) return state;
  revalidatePath(`/c/${companyId}/budgets`);
  redirect(`/c/${companyId}/budgets/${savedId}?saved=1`);
}

export async function deleteBudgetAction(
  companyId: string,
  budgetId: string,
  _prev: FormState,
  _form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await deleteBudget(actor, budgetId);
  });
  if (state.error) return state;
  revalidatePath(`/c/${companyId}/budgets`);
  redirect(`/c/${companyId}/budgets?deleted=1`);
}

export async function fetchActualsAction(
  companyId: string,
  fiscalYear: number,
  classId?: string | null,
  locationId?: string | null,
) {
  const { actor } = await requireActor(companyId);
  return copyFromActuals(actor, { sourceFiscalYear: fiscalYear, classId, locationId });
}
