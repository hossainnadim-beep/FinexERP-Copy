"use server";

import { revalidatePath } from "next/cache";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import { deleteSavedReport, saveReport, type ReportKey } from "@/modules/reports/saved";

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
