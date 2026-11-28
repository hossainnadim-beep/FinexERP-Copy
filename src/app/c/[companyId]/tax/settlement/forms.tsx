"use client";

import { useActionState } from "react";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/form";
import { saveDraftSettlementAction, finalizeSettlementAction } from "./actions";

interface SettlementFormProps {
  companyId: string;
  taxPeriod: string;
  initialNotes?: string | null;
  status: string;
}

export function SettlementActionsForm({
  companyId,
  taxPeriod,
  initialNotes,
  status,
}: SettlementFormProps) {
  const [draftState, draftAction] = useActionState(
    saveDraftSettlementAction.bind(null, companyId, taxPeriod),
    {},
  );
  const [finalizeState, finalizeAction] = useActionState(
    finalizeSettlementAction.bind(null, companyId, taxPeriod),
    {},
  );

  const isFinal = status === "FINALIZED" || status === "SETTLED";

  return (
    <div className="space-y-4">
      {draftState.error ? <FormMessage state={draftState} /> : null}
      {finalizeState.error ? <FormMessage state={finalizeState} /> : null}

      {!isFinal ? (
        <div className="flex flex-col gap-4">
          <form
            action={finalizeAction}
            className="space-y-4"
            onSubmit={(e) => {
              if (
                !confirm(
                  `Are you sure you want to finalize the VAT settlement for ${taxPeriod}? This will post the clearing journal entry into the General Ledger.`,
                )
              ) {
                e.preventDefault();
              }
            }}
          >
            <Field label="Settlement Notes / Remarks (optional)" htmlFor="finalizeNotes">
              <textarea
                id="finalizeNotes"
                name="notes"
                className="flex min-h-16 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                defaultValue={initialNotes || ""}
                placeholder="Notes for the period settlement and audit file..."
                rows={2}
              />
            </Field>

            <div className="flex flex-wrap gap-2">
              <SubmitButton variant="default">
                Finalize Settlement &amp; Post Journal
              </SubmitButton>
            </div>
          </form>

          <ActionForm action={draftAction} className="inline-block">
            <SubmitButton variant="outline" size="sm">
              Save Calculation as Draft
            </SubmitButton>
          </ActionForm>
        </div>
      ) : (
        <div className="rounded-lg border bg-muted/40 p-4 text-sm">
          <p className="font-medium text-emerald-700">
            ✓ Period settlement for {taxPeriod} is {status.toLowerCase()}.
          </p>
          {initialNotes ? (
            <p className="mt-1 text-xs text-muted-foreground">Notes: {initialNotes}</p>
          ) : null}
        </div>
      )}
    </div>
  );
}
