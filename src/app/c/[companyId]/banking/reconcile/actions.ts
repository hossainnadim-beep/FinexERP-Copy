"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import {
  cancelReconciliation, finishReconciliation, setTicked, startReconciliation, tickMatched, undoReconciliation,
} from "@/modules/banking/reconciliation";
import { closingOverride } from "../action-utils";

const refresh = (companyId: string) => revalidatePath(`/c/${companyId}`, "layout");

export async function startAction(companyId: string, accountId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = "";
  const state = await runAction(async () => {
    id = (await startReconciliation(actor, { accountId, statementDate: text(form, "statementDate"), endingBalance: text(form, "endingBalance") })).id;
  });
  if (state.error) return state;
  refresh(companyId);
  redirect(`/c/${companyId}/banking/reconcile/work/${id}`);
}

export async function tickAction(companyId: string, recId: string, documentIds: string[], ticked: boolean): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => { await setTicked(actor, recId, documentIds, ticked); });
  if (!state.error) refresh(companyId);
  return state;
}

export async function tickMatchedAction(companyId: string, recId: string): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => { const r = await tickMatched(actor, recId); return `${r.ticked} item(s) ticked.`; });
  if (!state.error) refresh(companyId);
  return state;
}

export async function finishAction(companyId: string, accountId: string, recId: string): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => { await finishReconciliation(actor, recId); });
  if (state.error) return state;
  refresh(companyId);
  redirect(`/c/${companyId}/banking/reconcile/report/${recId}?finished=1`);
}

export async function cancelAction(companyId: string, accountId: string, recId: string): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => { await cancelReconciliation(actor, recId); });
  if (state.error) return state;
  refresh(companyId);
  redirect(`/c/${companyId}/banking/reconcile/${accountId}`);
}

export async function undoAction(companyId: string, accountId: string, recId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await undoReconciliation(actor, recId, { reason: text(form, "reason"), closingOverride: closingOverride(form) });
  });
  if (state.error) return state;
  refresh(companyId);
  redirect(`/c/${companyId}/banking/reconcile/${accountId}?undone=1`);
}
