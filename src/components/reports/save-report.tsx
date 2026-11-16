"use client";

import { useActionState } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/form";
import { Input } from "@/components/ui/input";
import { deleteSavedReportAction, saveReportAction } from "@/app/c/[companyId]/reports/actions";

/**
 * "Save customisation" under a report (CLAUDE.md H2): stores the report's
 * current settings — including Cash/Accrual — under a name. Dates are kept
 * only if asked; otherwise the saved report opens with the current dates.
 */
export function SaveReport({ companyId, reportKey, query, canShare }: { companyId: string; reportKey: string; query: string; canShare: boolean }) {
  const [state, action] = useActionState(saveReportAction.bind(null, companyId, reportKey, query), {});
  return (
    <details className="mt-4 max-w-4xl rounded-lg border bg-card p-4 text-sm" data-testid="save-report">
      <summary className="cursor-pointer font-medium">Save customisation</summary>
      <ActionForm action={action} className="mt-3 grid gap-3">
        <FormMessage state={state} />
        <div className="flex flex-wrap items-end gap-4">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Name of saved report
            <Input name="name" required maxLength={80} className="h-8 w-64" />
          </label>
          <label className="flex h-8 items-center gap-1.5 text-xs">
            <input type="checkbox" name="keepDates" value="1" />
            Keep these dates
          </label>
          {canShare ? (
            <label className="flex h-8 items-center gap-1.5 text-xs">
              <input type="checkbox" name="isShared" value="1" />
              Share with everyone in this company
            </label>
          ) : null}
          <SubmitButton size="sm">Save report</SubmitButton>
        </div>
        <p className="text-xs text-muted-foreground">
          The accounting method, comparison and account filter are saved. Without &quot;Keep these dates&quot;, the saved report opens with the current dates.
        </p>
      </ActionForm>
    </details>
  );
}

export function DeleteSavedReport({ companyId, id }: { companyId: string; id: string }) {
  const [state, action] = useActionState(deleteSavedReportAction.bind(null, companyId, id), {});
  return (
    <ActionForm action={action} className="flex items-center justify-end gap-2">
      <FormMessage state={state} />
      <SubmitButton variant="ghost" size="sm">Delete</SubmitButton>
    </ActionForm>
  );
}
