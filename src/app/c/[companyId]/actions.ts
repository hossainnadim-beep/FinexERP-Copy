"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runAction, text, type FormState } from "@/lib/form-state";
import type { Role } from "@/lib/rbac";
import { requireActor } from "@/lib/session";
import { createAccount, setAccountActive, updateAccount, type AccountInput } from "@/modules/accounts/service";
import { updateCompanySettings, type CompanySettingsInput } from "@/modules/companies/service";
import { setFeature } from "@/modules/features/service";
import { addMember, updateMember } from "@/modules/users/service";
import { setClosingDate } from "@/ledger/closing";
import { createJournal, updateJournal, voidJournal, type JournalInput } from "@/modules/journals/service";

/**
 * Server actions for one company. Every action re-checks the signed-in user's
 * membership (requireActor) and the service re-checks the role permission:
 * the companyId and form values coming from the browser are never trusted.
 */

function accountInputFromForm(form: FormData): AccountInput {
  const isCurrent = text(form, "isCurrent");
  return {
    code: text(form, "code"),
    name: text(form, "name"),
    description: text(form, "description") || null,
    detailTypeCode: text(form, "detailTypeCode"),
    parentId: text(form, "parentId") || null,
    lineItemCode: text(form, "lineItemCode") || undefined,
    isCurrent: isCurrent === "" ? undefined : isCurrent === "true",
    expenseNatureCode: text(form, "expenseNatureCode") || undefined,
    cashflowClass: (text(form, "cashflowClass") || undefined) as AccountInput["cashflowClass"],
    isContra: form.get("isContra") === "on",
  };
}

export async function saveAccountAction(
  companyId: string,
  accountId: string | null,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    const input = accountInputFromForm(form);
    if (accountId) await updateAccount(actor, accountId, input);
    else await createAccount(actor, input);
  });
  if (state.error) return state;
  revalidatePath(`/c/${companyId}/accounts`);
  redirect(`/c/${companyId}/accounts`);
}

export async function setAccountActiveAction(
  companyId: string,
  accountId: string,
  isActive: boolean,
  _prev: FormState,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await setAccountActive(actor, accountId, isActive);
  });
  revalidatePath(`/c/${companyId}/accounts`);
  return state;
}

export async function saveSettingsAction(companyId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    const input = Object.fromEntries(
      [
        "name", "legalName", "address", "phone", "email", "fiscalYearStartMonth", "accountingMethod",
        "numberFormat", "dateFormat", "expenseAnalysis", "ociPresentation", "interestPaidClass",
        "interestReceivedClass", "dividendsReceivedClass", "dividendsPaidClass", "bin", "etin", "rjscNo",
        "tradeLicence", "vatCircle", "taxCircle",
      ].map((k) => [k, text(form, k)]),
    ) as unknown as CompanySettingsInput;
    await updateCompanySettings(actor, input);
    return "Settings saved.";
  });
  revalidatePath(`/c/${companyId}`, "layout");
  return state;
}

export async function addMemberAction(companyId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await addMember(actor, {
      email: text(form, "email"),
      name: text(form, "name") || undefined,
      role: text(form, "role") as Role,
      password: text(form, "password") || undefined,
    });
    return "User added.";
  });
  revalidatePath(`/c/${companyId}/settings/users`);
  return state;
}

export async function updateMemberAction(
  companyId: string,
  membershipId: string,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    const role = text(form, "role");
    const active = text(form, "isActive");
    await updateMember(actor, membershipId, {
      role: role ? (role as Role) : undefined,
      isActive: active === "" ? undefined : active === "true",
    });
  });
  revalidatePath(`/c/${companyId}/settings/users`);
  return state;
}

export async function setFeatureAction(
  companyId: string,
  code: string,
  enabled: boolean,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await setFeature(actor, code, enabled, text(form, "effectiveDate"));
  });
  revalidatePath(`/c/${companyId}`, "layout");
  return state;
}

// ───────────────────────── Phase 2: journals and closing date ─────────────────────────

function closingOverrideFromForm(form: FormData) {
  const password = text(form, "closingPassword");
  const reason = text(form, "closingReason");
  return password || reason ? { password, reason } : null;
}

export async function saveJournalAction(
  companyId: string,
  documentId: string | null,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let savedId = documentId ?? "";
  const state = await runAction(async () => {
    let lines: JournalInput["lines"];
    try {
      lines = JSON.parse(text(form, "lines"));
    } catch {
      lines = [];
    }
    const input: JournalInput = {
      date: text(form, "date"),
      docNo: text(form, "docNo") || undefined,
      memo: text(form, "memo") || undefined,
      lines,
      closingOverride: closingOverrideFromForm(form),
    };
    if (documentId) await updateJournal(actor, documentId, input);
    else savedId = (await createJournal(actor, input)).documentId;
  });
  if (state.error) return state;
  revalidatePath(`/c/${companyId}`, "layout");
  redirect(`/c/${companyId}/journals/${savedId}?saved=1`);
}

export async function voidJournalAction(
  companyId: string,
  documentId: string,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await voidJournal(actor, documentId, closingOverrideFromForm(form));
  });
  if (state.error) return state;
  revalidatePath(`/c/${companyId}`, "layout");
  redirect(`/c/${companyId}/journals/${documentId}?voided=1`);
}

export async function setClosingDateAction(companyId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    const closingDate = form.get("reopen") === "1" ? "" : text(form, "closingDate");
    await setClosingDate(actor, { closingDate, password: text(form, "password") || undefined });
    return closingDate ? "Closing date saved." : "Closing date removed. The books are open.";
  });
  revalidatePath(`/c/${companyId}`, "layout");
  return state;
}
