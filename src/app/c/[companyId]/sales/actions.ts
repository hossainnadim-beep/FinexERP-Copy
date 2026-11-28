"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import { createCustomer, setCustomerActive, updateCustomer } from "@/modules/sales/customers";
import {
  convertEstimateToInvoice,
  createSalesDocument,
  setEstimateStatus,
  updateSalesDocument,
  voidSalesDocument,
  type SalesFormType,
} from "@/modules/sales/documents";
import { createItem, setItemActive, updateItem } from "@/modules/sales/items";
import type { SalesLineInput } from "@/modules/sales/common";
import { applyCredits, createRefund, receivePayment, updatePayment, voidPayment, voidRefund } from "@/modules/sales/payments";

/**
 * Server actions for Sales. Each re-checks the signed-in user's membership;
 * the services re-check permissions. Browser input is never trusted.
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

export async function saveSalesDocAction(
  companyId: string,
  type: SalesFormType,
  documentId: string | null,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = documentId ?? "";
  const intent = text(form, "intent");
  const state = await runAction(async () => {
    if (intent === "void" && documentId && type !== "ESTIMATE") {
      await voidSalesDocument(actor, type, documentId, closingOverride(form));
      return;
    }
    const input = {
      customerId: orNull(text(form, "customerId")),
      date: text(form, "date"),
      docNo: text(form, "docNo") || undefined,
      dueDate: text(form, "dueDate") || undefined,
      termsId: orNull(text(form, "termsId")),
      depositAccountId: orNull(text(form, "depositAccountId")),
      paymentMethod: text(form, "paymentMethod"),
      currency: orNull(text(form, "currency")) || undefined,
      exchangeRate: orNull(text(form, "exchangeRate")) || undefined,
      referenceNo: text(form, "referenceNo"),
      billingAddress: text(form, "billingAddress"),
      message: text(form, "message"),
      memo: text(form, "memo"),
      // Blank when the company does not use tax: the service then ignores it.
      priceMode: (text(form, "priceMode") || null) as "EXCLUSIVE" | "INCLUSIVE" | null,
      // Validated by the service (zod); the cast only describes the expected shape.
      lines: json<SalesLineInput>(form, "lines"),
      closingOverride: closingOverride(form),
    };
    if (documentId) await updateSalesDocument(actor, type, documentId, input);
    else id = (await createSalesDocument(actor, type, input)).documentId;
  });
  if (state.error) return state;
  refresh(companyId);
  redirect(`/c/${companyId}/sales/${id}?${intent === "void" ? "voided" : "saved"}=1`);
}

export async function paymentAction(companyId: string, documentId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = documentId ?? "";
  const intent = text(form, "intent");
  const state = await runAction(async () => {
    if (intent === "void" && documentId) {
      await voidPayment(actor, documentId, closingOverride(form));
      return;
    }
    const input = {
      customerId: text(form, "customerId"),
      date: text(form, "date"),
      docNo: text(form, "docNo") || undefined,
      amount: text(form, "amount"),
      depositAccountId: text(form, "depositAccountId"),
      paymentMethod: text(form, "paymentMethod"),
      currency: orNull(text(form, "currency")) || undefined,
      exchangeRate: orNull(text(form, "exchangeRate")) || undefined,
      referenceNo: text(form, "referenceNo"),
      memo: text(form, "memo"),
      applications: json<{ invoiceId: string; amount: string }>(form, "applications"),
      // Empty unless VDS / AIT are switched on; the service re-checks everything.
      deductions: form.has("deductions") ? json<{ documentId: string; kind: "VDS" | "TDS"; categoryId?: string | null; amount?: string }>(form, "deductions") : [],
      closingOverride: closingOverride(form),
    };
    if (documentId) await updatePayment(actor, documentId, input);
    else id = (await receivePayment(actor, input)).documentId;
  });
  if (state.error) return state;
  refresh(companyId);
  redirect(`/c/${companyId}/sales/${id}?${intent === "void" ? "voided" : "saved"}=1`);
}

export async function refundAction(companyId: string, documentId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = documentId ?? "";
  const state = await runAction(async () => {
    if (documentId) {
      await voidRefund(actor, documentId, closingOverride(form));
      return;
    }
    id = (
      await createRefund(actor, {
        customerId: text(form, "customerId"),
        date: text(form, "date"),
        docNo: text(form, "docNo") || undefined,
        depositAccountId: text(form, "depositAccountId"),
        paymentMethod: text(form, "paymentMethod"),
        referenceNo: text(form, "referenceNo"),
        memo: text(form, "memo"),
        credits: json<{ documentId: string; amount: string }>(form, "credits"),
        closingOverride: closingOverride(form),
      })
    ).documentId;
  });
  if (state.error) return state;
  refresh(companyId);
  redirect(`/c/${companyId}/sales/${id}?${documentId ? "voided" : "saved"}=1`);
}

export async function applyCreditsAction(companyId: string, invoiceId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await applyCredits(actor, {
      invoiceId,
      date: text(form, "date"),
      credits: json<{ documentId: string; amount: string }>(form, "credits"),
      closingOverride: closingOverride(form),
    });
    return "Credits applied.";
  });
  refresh(companyId);
  return state;
}

export async function estimateAction(companyId: string, estimateId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const intent = text(form, "intent");
  let invoiceId = "";
  const state = await runAction(async () => {
    if (intent === "convert") {
      invoiceId = (await convertEstimateToInvoice(actor, estimateId, { date: text(form, "convertDate") })).documentId;
      return;
    }
    await setEstimateStatus(actor, estimateId, intent as "PENDING" | "ACCEPTED" | "REJECTED");
    return "Estimate status updated.";
  });
  refresh(companyId);
  if (state.error || !invoiceId) return state;
  redirect(`/c/${companyId}/sales/${invoiceId}?converted=1`);
}

export async function customerAction(companyId: string, customerId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let id = customerId ?? "";
  const state = await runAction(async () => {
    const vat = text(form, "isVatRegistered");
    const input = {
      name: text(form, "name"),
      email: text(form, "email"),
      phone: text(form, "phone"),
      billingAddress: text(form, "billingAddress"),
      notes: text(form, "notes"),
      termsId: orNull(text(form, "termsId")),
      currency: orNull(text(form, "currency")),
      bin: text(form, "bin"),
      tin: text(form, "tin"),
      isVatRegistered: vat === "" ? null : vat === "yes",
    };
    if (customerId) {
      await updateCustomer(actor, customerId, input);
      return "Customer saved.";
    }
    id = (await createCustomer(actor, input)).id;
  });
  if (state.error || customerId) {
    refresh(companyId);
    return state;
  }
  refresh(companyId);
  redirect(`/c/${companyId}/customers/${id}`);
}

export async function customerActiveAction(companyId: string, customerId: string, isActive: boolean, _prev: FormState): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await setCustomerActive(actor, customerId, isActive);
  });
  refresh(companyId);
  return state;
}

export async function itemAction(companyId: string, itemId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    const input = {
      type: text(form, "type") as "SERVICE" | "NON_INVENTORY" | "INVENTORY",
      name: text(form, "name"),
      sku: text(form, "sku"),
      description: text(form, "description"),
      salesPrice: text(form, "salesPrice"),
      incomeAccountId: text(form, "incomeAccountId"),
      costingMethod: (text(form, "costingMethod") || undefined) as "WEIGHTED_AVERAGE" | "FIFO" | undefined,
      purchaseCost: text(form, "purchaseCost") || undefined,
      assetAccountId: text(form, "assetAccountId") || undefined,
      cogsAccountId: text(form, "cogsAccountId") || undefined,
      reorderPoint: text(form, "reorderPoint") || undefined,
      unit: text(form, "unit") || undefined,
    };
    if (itemId) await updateItem(actor, itemId, input);
    else await createItem(actor, input);
  });
  if (state.error) return state;
  refresh(companyId);
  redirect(`/c/${companyId}/items`);
}

export async function itemActiveAction(companyId: string, itemId: string, isActive: boolean, _prev: FormState): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await setItemActive(actor, itemId, isActive);
  });
  refresh(companyId);
  return state;
}
