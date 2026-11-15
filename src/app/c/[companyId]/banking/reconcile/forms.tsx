"use client";

import { useActionState } from "react";
import { ClosingOverrideFields } from "@/components/closing-override";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/form";
import { Input } from "@/components/ui/input";
import { startAction, undoAction } from "./actions";

export function StartForm({ companyId, accountId, isCard, defaultDate }: { companyId: string; accountId: string; isCard: boolean; defaultDate: string }) {
  const [state, action] = useActionState(startAction.bind(null, companyId, accountId), {});
  return (
    <ActionForm action={action} className="grid max-w-xl gap-4 rounded-lg border bg-card p-4">
      <h2 className="text-sm font-medium">Start a reconciliation</h2>
      <FormMessage state={state} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Statement ending date" htmlFor="statementDate"><Input id="statementDate" name="statementDate" type="date" defaultValue={defaultDate} required /></Field>
        <Field label={isCard ? "Statement ending balance (amount owed)" : "Statement ending balance"} htmlFor="endingBalance" hint="Exactly as printed on the statement. Use a minus sign for an overdrawn balance.">
          <Input id="endingBalance" name="endingBalance" inputMode="decimal" className="text-right tabular-nums" required />
        </Field>
      </div>
      <div><SubmitButton>Start reconciling</SubmitButton></div>
    </ActionForm>
  );
}

export function UndoForm({ companyId, accountId, recId, closingDate, statementDate }: { companyId: string; accountId: string; recId: string; closingDate: string | null; statementDate: string }) {
  const [state, action] = useActionState(undoAction.bind(null, companyId, accountId, recId), {});
  const closed = !!closingDate && statementDate <= closingDate;
  return (
    <ActionForm action={action} className="grid max-w-xl gap-3 rounded-lg border bg-card p-4">
      <h2 className="text-sm font-medium">Undo the latest reconciliation</h2>
      <p className="text-xs text-muted-foreground">Its items become editable again. Undoing is recorded in the audit log with your reason.</p>
      <FormMessage state={state} />
      <Field label="Reason" htmlFor="reason"><Input id="reason" name="reason" maxLength={300} required /></Field>
      {closed || state.code === "CLOSED_PERIOD" ? <ClosingOverrideFields closingDate={closingDate} /> : null}
      <div><SubmitButton variant="destructive">Undo reconciliation</SubmitButton></div>
    </ActionForm>
  );
}
