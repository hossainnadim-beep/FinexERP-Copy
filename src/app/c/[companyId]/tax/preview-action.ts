"use server";

import { requireActor } from "@/lib/session";
import { previewDocumentTax, type TaxPreview, type TaxPreviewInput } from "@/modules/tax/apply";

/** Live tax figures for a form, from the same engine that posts (never writes). */
export async function previewTaxAction(companyId: string, input: TaxPreviewInput): Promise<TaxPreview> {
  const { actor } = await requireActor(companyId);
  return previewDocumentTax(actor, input);
}
