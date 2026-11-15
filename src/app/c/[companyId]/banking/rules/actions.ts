"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import { applyRules, createRule, deleteRule, updateRule } from "@/modules/banking/rules";
import { json } from "../action-utils";

export async function ruleAction(companyId: string, ruleId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const intent = text(form, "intent");
  const state = await runAction(async () => {
    if (intent === "delete" && ruleId) {
      await deleteRule(actor, ruleId);
      return;
    }
    const input = {
      name: text(form, "name"),
      priority: text(form, "priority") ? Number(text(form, "priority")) : undefined,
      isActive: text(form, "isActive") === "on",
      direction: text(form, "direction") as "MONEY_IN" | "MONEY_OUT" | "ANY",
      accountId: text(form, "accountId") || null,
      matchAll: text(form, "matchAll") !== "any",
      action: text(form, "action") as "EXPENSE" | "DEPOSIT" | "TRANSFER",
      autoAdd: text(form, "autoAdd") === "on",
      vendorId: text(form, "vendorId") || null,
      transferAccountId: text(form, "transferAccountId") || null,
      memo: text(form, "memo") || null,
      conditions: json<{ field: "DESCRIPTION"; op: "CONTAINS"; value: string; value2?: string }>(form, "conditions"),
      lines: json<{ accountId: string; percent: string; description?: string }>(form, "lines"),
    };
    if (ruleId) await updateRule(actor, ruleId, input);
    else await createRule(actor, input);
  });
  if (state.error) return state;
  revalidatePath(`/c/${companyId}`, "layout");
  redirect(`/c/${companyId}/banking/rules?${intent === "delete" ? "deleted" : "saved"}=1`);
}

export async function applyRulesAction(companyId: string, accountId: string): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    const r = await applyRules(actor, accountId);
    return `Rules run: ${r.suggested} line(s) matched a rule, ${r.added} added automatically${r.failed.length ? `, ${r.failed.length} could not be added (${r.failed[0].reason})` : ""}.`;
  });
  if (!state.error) revalidatePath(`/c/${companyId}`, "layout");
  return state;
}
