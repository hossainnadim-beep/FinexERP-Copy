"use server";

import { revalidatePath } from "next/cache";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import { deleteSavedReport, saveReport, type ReportKey } from "@/modules/reports/saved";
import { deleteReportNote, saveReportNote, type NoteKind } from "@/modules/reports/notes";

/** Save the current settings of a report under a name (H2). `query` is the report's current query string. */
export async function saveReportAction(companyId: string, reportKey: string, query: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  return runAction(async () => {
    const name = text(form, "name");
    await saveReport(actor, {
      reportKey: reportKey as ReportKey,
      name,
      params: Object.fromEntries(new URLSearchParams(query)),
      keepDates: form.get("keepDates") === "1",
      isShared: form.get("isShared") === "1",
    });
    revalidatePath(`/c/${companyId}/reports/saved`);
    return `Saved as "${name.trim()}". Find it under Saved reports.`;
  });
}

export async function deleteSavedReportAction(companyId: string, id: string, _prev: FormState, _form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  return runAction(async () => {
    await deleteSavedReport(actor, id);
    revalidatePath(`/c/${companyId}/reports/saved`);
    return "Saved report deleted.";
  });
}

export async function saveReportNoteAction(companyId: string, _prev: FormState | null, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  return runAction(async () => {
    const id = text(form, "id");
    const fiscalYearEnd = text(form, "fiscalYearEnd");
    const kind = text(form, "kind") as NoteKind;
    const title = text(form, "title");
    const body = text(form, "body");

    await saveReportNote(actor, {
      id: id || undefined,
      fiscalYearEnd,
      kind,
      title,
      body,
    });

    revalidatePath(`/c/${companyId}/reports/ifrs/notes`);
    revalidatePath(`/c/${companyId}/reports/auditor-pack`);
    return `Saved note "${title}".`;
  });
}

export async function deleteReportNoteAction(companyId: string, id: string): Promise<void> {
  const { actor } = await requireActor(companyId);
  await deleteReportNote(actor, id);
  revalidatePath(`/c/${companyId}/reports/ifrs/notes`);
  revalidatePath(`/c/${companyId}/reports/auditor-pack`);
}
