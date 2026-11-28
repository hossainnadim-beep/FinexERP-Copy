"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import {
  createPurchaseDocument,
  updatePurchaseDocument,
  voidPurchaseDocument,
  type PurchaseFormType,
} from "@/modules/purchases/documents";
import type { PurchaseLineInput } from "@/modules/purchases/common";
import { applyVendorCredits, payBills, updateBillPayment, voidBillPayment } from "@/modules/purchases/payments";
import { createVendor, setVendorActive, updateVendor } from "@/modules/purchases/vendors";

/**
 * Server actions for Purchases. Each re-checks the signed-in user's
 * membership; the services re-check permissions. Browser input is never trusted.
 */

const orNull = (v: string) => (v ? v : null);
const json = <T,>(form: FormData, key: string): T[] => {
  try {
    const v = JSON.parse(text(form, key));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
function closingOverride(form: FormData) {
  const password = text(form, "closingPassword");
  const reason = text(form, "closingReason");
  return password || reason ? { password, reason } : null;
}
function refresh(companyId: string) {
  revalidatePath(`/c/${companyId}`, "layout");
}

export async function savePurchaseDocAction(
  companyId: string,
  type: PurchaseFormType,
  documentId: string | null,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = documentId ?? "";
  const intent = text(form, "intent");
  const state = await runAction(async () => {
    if (intent === "void" && documentId) {
      await voidPurchaseDocument(actor, type, documentId, closingOverride(form));
      return;
    }
    const input = {
      vendorId: orNull(text(form, "vendorId")),
      date: text(form, "date"),
      docNo: text(form, "docNo") || undefined,
      dueDate: text(form, "dueDate") || undefined,
      termsId: orNull(text(form, "termsId")),
      paymentAccountId: orNull(text(form, "paymentAccountId")),
      paymentMethod: text(form, "paymentMethod"),
      currency: orNull(text(form, "currency")) || undefined,
      exchangeRate: orNull(text(form, "exchangeRate")) || undefined,
      referenceNo: text(form, "referenceNo"),
      memo: text(form, "memo"),
      // Blank when the company does not use tax: the service then ignores it.
      priceMode: (text(form, "priceMode") || null) as "EXCLUSIVE" | "INCLUSIVE" | null,
      // Validated by the service (zod); the cast only describes the expected shape.
      lines: json<PurchaseLineInput>(form, "lines"),
      closingOverride: closingOverride(form),
    };
    if (documentId) await updatePurchaseDocument(actor, type, documentId, input);
    else id = (await createPurchaseDocument(actor, type, input)).documentId;
  });
  if (state.error) return state;
  refresh(companyId);
  redirect(`/c/${companyId}/purchases/${id}?${intent === "void" ? "voided" : "saved"}=1`);
}

export async function billPaymentAction(companyId: string, documentId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = documentId ?? "";
  const intent = text(form, "intent");
  const state = await runAction(async () => {
    if (intent === "void" && documentId) {
      await voidBillPayment(actor, documentId, closingOverride(form));
      return;
    }
    const input = {
      vendorId: text(form, "vendorId"),
      date: text(form, "date"),
      docNo: text(form, "docNo") || undefined,
      amount: text(form, "amount"),
      currency: orNull(text(form, "currency")) || undefined,
      exchangeRate: orNull(text(form, "exchangeRate")) || undefined,
      paymentAccountId: text(form, "paymentAccountId"),
      paymentMethod: text(form, "paymentMethod"),
      referenceNo: text(form, "referenceNo"),
      memo: text(form, "memo"),
      applications: json<{ billId: string; amount: string }>(form, "applications"),
      // Empty unless VDS / TDS are switched on; the service re-checks everything.
      deductions: form.has("deductions") ? json<{ documentId: string; kind: "VDS" | "TDS"; categoryId?: string | null; amount?: string }>(form, "deductions") : [],
      closingOverride: closingOverride(form),
    };
    if (documentId) await updateBillPayment(actor, documentId, input);
    else id = (await payBills(actor, input)).documentId;
  });
  if (state.error) return state;
  refresh(companyId);
  redirect(`/c/${companyId}/purchases/${id}?${intent === "void" ? "voided" : "saved"}=1`);
}

export async function applyVendorCreditsAction(companyId: string, billId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await applyVendorCredits(actor, {
      billId,
      date: text(form, "date"),
      credits: json<{ documentId: string; amount: string }>(form, "credits"),
      closingOverride: closingOverride(form),
    });
    return "Credits applied.";
  });
  refresh(companyId);
  return state;
}

export async function vendorAction(companyId: string, vendorId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = vendorId ?? "";
  const state = await runAction(async () => {
    const vat = text(form, "isVatRegistered");
    const input = {
      name: text(form, "name"),
      email: text(form, "email"),
      phone: text(form, "phone"),
      address: text(form, "address"),
      notes: text(form, "notes"),
      termsId: orNull(text(form, "termsId")),
      currency: orNull(text(form, "currency")),
      bin: text(form, "bin"),
      tin: text(form, "tin"),
      isVatRegistered: vat === "" ? null : vat === "yes",
      // Only sent when the withholding fields are on the form; otherwise left as they are.
      ...(form.has("tdsCategoryId") ? { tdsCategoryId: orNull(text(form, "tdsCategoryId")) } : {}),
      ...(form.has("vdsCategoryId") ? { vdsCategoryId: orNull(text(form, "vdsCategoryId")) } : {}),
      ...(form.has("hasReturnProof") ? { hasReturnProof: text(form, "hasReturnProof") !== "no" } : {}),
    };
    if (vendorId) {
      await updateVendor(actor, vendorId, input);
      return "Vendor saved.";
    }
    id = (await createVendor(actor, input)).id;
  });
  refresh(companyId);
  if (state.error || vendorId) return state;
  redirect(`/c/${companyId}/vendors/${id}`);
}

export async function vendorActiveAction(companyId: string, vendorId: string, isActive: boolean, _prev: FormState): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await setVendorActive(actor, vendorId, isActive);
  });
  refresh(companyId);
  return state;
}
