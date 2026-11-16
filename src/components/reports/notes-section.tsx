"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/form";
import type { ReportNoteRow } from "@/modules/reports/notes";
import { deleteReportNoteAction, saveReportNoteAction } from "@/app/c/[companyId]/reports/actions";

interface NotesSectionProps {
  companyId: string;
  fiscalYearEnd: string;
  notes: ReportNoteRow[];
  canManage: boolean;
}

export function NotesSection({ companyId, fiscalYearEnd, notes, canManage }: NotesSectionProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [state, formAction, isPending] = useActionState(
    saveReportNoteAction.bind(null, companyId),
    null,
  );

  return (
    <div className="rounded-lg border bg-card p-5" data-testid="policy-notes-section">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-base font-semibold text-foreground">Accounting Policies & Statutory Notes</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Board-approved accounting policies and statutory notes for the fiscal year ended {fiscalYearEnd}.
          </p>
        </div>
        {canManage && !isAdding && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="add-note-btn"
            onClick={() => setIsAdding(true)}
          >
            Add Note
          </Button>
        )}
      </div>

      {isAdding && (
        <form
          action={async (formData) => {
            await formAction(formData);
            setIsAdding(false);
          }}
          className="mb-6 rounded-md border bg-muted/30 p-4 space-y-3"
        >
          <input type="hidden" name="fiscalYearEnd" value={fiscalYearEnd} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="grid gap-1 text-xs font-medium">
              Note Category
              <NativeSelect name="kind" defaultValue="ACCOUNTING_POLICIES">
                <option value="ACCOUNTING_POLICIES">Accounting policies</option>
                <option value="GENERAL_NOTE">General note</option>
              </NativeSelect>
            </label>
            <label className="grid gap-1 text-xs font-medium">
              Title
              <Input name="title" placeholder="e.g. Note 1: Basis of Preparation" required className="h-8" />
            </label>
          </div>
          <label className="grid gap-1 text-xs font-medium">
            Note Content
            <textarea
              name="body"
              rows={4}
              placeholder="Enter accounting policy or explanatory note details..."
              required
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </label>
          <div className="flex items-center gap-2 justify-end pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setIsAdding(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isPending} data-testid="save-note-btn">
              {isPending ? "Saving..." : "Save Note"}
            </Button>
          </div>
          {state?.error && (
            <p className="text-xs text-destructive mt-1">{state.error}</p>
          )}
        </form>
      )}

      {notes.length === 0 ? (
        <p className="text-xs text-muted-foreground italic py-2">
          No accounting policies or notes saved for this fiscal year yet.
        </p>
      ) : (
        <div className="space-y-4">
          {notes.map((n) => (
            <div key={n.id} className="rounded-md border p-3 bg-background" data-testid={`note-card-${n.id}`}>
              <div className="flex items-start justify-between gap-2 mb-1.5">
                <div>
                  <span className="inline-block text-[10px] uppercase font-semibold tracking-wider text-emerald-700 bg-emerald-50 rounded px-1.5 py-0.5 mb-1">
                    {n.kindLabel}
                  </span>
                  <h4 className="text-sm font-medium text-foreground">{n.title}</h4>
                </div>
                {canManage && (
                  <form action={deleteReportNoteAction.bind(null, companyId, n.id)}>
                    <Button
                      type="submit"
                      variant="ghost"
                      size="sm"
                      className="text-xs text-muted-foreground hover:text-destructive h-7 px-2"
                      data-testid={`delete-note-${n.id}`}
                    >
                      Delete
                    </Button>
                  </form>
                )}
              </div>
              <p className="text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed">
                {n.body}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
