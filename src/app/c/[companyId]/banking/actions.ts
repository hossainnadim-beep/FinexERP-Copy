"use server";

import { redirect } from "next/navigation";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import { closingOverride, json, refresh } from "./action-utils";
import { createDeposit, updateDeposit, voidDeposit } from "@/modules/banking/deposits";
import { createTransfer, updateTransfer, voidTransfer } from "@/modules/banking/transfers";

/** Server actions for Banking. Each re-checks membership; the services re-check permissions. */

export async function depositAction(companyId: string, documentId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = documentId ?? "";
  const intent = text(form, "intent");
  const state = await runAction(async () => {
    if (intent === "void" && documentId) {
      await voidDeposit(actor, documentId, closingOverride(form));
      return;
    }
    const input = {
      accountId: text(form, "accountId"),
      date: text(form, "date"),
      docNo: text(form, "docNo") || undefined,
      referenceNo: text(form, "referenceNo"),
      memo: text(form, "memo"),
      documentIds: json<string>(form, "documentIds"),
      otherLines: json<{ accountId: string; description?: string; amount: string }>(form, "otherLines"),
      closingOverride: closingOverride(form),
    };
    if (documentId) await updateDeposit(actor, documentId, input);
    else id = (await createDeposit(actor, input)).documentId;
  });
  if (state.error) return state;
  refresh(companyId);
  redirect(`/c/${companyId}/banking/deposits/${id}?${intent === "void" ? "voided" : "saved"}=1`);
}

export async function transferAction(companyId: string, documentId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = documentId ?? "";
  const intent = text(form, "intent");
  const state = await runAction(async () => {
    if (intent === "void" && documentId) {
      await voidTransfer(actor, documentId, closingOverride(form));
      return;
    }
    const input = {
      fromAccountId: text(form, "fromAccountId"),
      toAccountId: text(form, "toAccountId"),
      date: text(form, "date"),
      docNo: text(form, "docNo") || undefined,
      amount: text(form, "amount"),
      referenceNo: text(form, "referenceNo"),
      memo: text(form, "memo"),
      closingOverride: closingOverride(form),
    };
    if (documentId) await updateTransfer(actor, documentId, input);
    else id = (await createTransfer(actor, input)).documentId;
  });
  if (state.error) return state;
  refresh(companyId);
  redirect(`/c/${companyId}/banking/transfers/${id}?${intent === "void" ? "voided" : "saved"}=1`);
}
