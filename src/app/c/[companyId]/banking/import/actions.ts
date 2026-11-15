"use server";

import { revalidatePath } from "next/cache";
import { AppError } from "@/lib/errors";
import { requireActor } from "@/lib/session";
import { commitImport, previewImport, type ImportPreview } from "@/modules/banking/import/importer";

export type ImportActionResult = { error?: string; preview?: ImportPreview; imported?: { count: number; duplicates: number; accountId: string } };

async function readInput(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new AppError("VALIDATION", "Choose a statement file (.csv, .ofx or .qfx).");
  const raw = form.get("mapping");
  let mapping: unknown = null;
  if (typeof raw === "string" && raw) {
    try { mapping = JSON.parse(raw); } catch { throw new AppError("VALIDATION", "The column mapping is not valid."); }
  }
  return { accountId: String(form.get("accountId") ?? ""), fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()), mapping };
}

export async function previewImportAction(companyId: string, form: FormData): Promise<ImportActionResult> {
  const { actor } = await requireActor(companyId);
  try {
    const { accountId, bytes, mapping } = await readInput(form);
    return { preview: await previewImport(actor, { accountId, bytes, mapping }) };
  } catch (e) {
    if (e instanceof AppError) return { error: e.message };
    throw e;
  }
}

export async function importAction(companyId: string, form: FormData): Promise<ImportActionResult> {
  const { actor } = await requireActor(companyId);
  try {
    const input = await readInput(form);
    const r = await commitImport(actor, input);
    revalidatePath(`/c/${companyId}`, "layout");
    return { imported: { count: r.imported, duplicates: r.duplicates, accountId: r.accountId } };
  } catch (e) {
    if (e instanceof AppError) return { error: e.message };
    throw e;
  }
}
