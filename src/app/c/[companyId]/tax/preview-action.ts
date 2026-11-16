"use server";

import { requireActor } from "@/lib/session";
import { previewDocumentTax, type TaxPreview, type TaxPreviewInput } from "@/modules/tax/apply";

/** Live tax figures for a form, from the same engine that posts (never writes). */
export async function previewTaxAction(companyId: string, input: TaxPreviewInput): Promise<TaxPreview> {
  const { actor } = await requireActor(companyId);
  return previewDocumentTax(actor, input);
}

import { previewBillDeductions, type PreviewDeductionsInput } from "@/modules/tax/withholding/preview";

/** Suggested VDS / TDS for a bill payment (the form lets the user adjust the amounts). */
export async function previewDeductionsAction(companyId: string, input: PreviewDeductionsInput) {
  const { actor } = await requireActor(companyId);
  return previewBillDeductions(actor, input);
}
