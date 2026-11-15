"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ClosingOverrideFields } from "@/components/closing-override";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { transferAction } from "./actions";

export function TransferForm({
  companyId, documentId, initial, accounts, closingDate, currency, canEdit, isVoid, lockedReason,
}: {
  companyId: string;
  documentId: string | null;
  initial: { fromAccountId: string; toAccountId: string; date: string; docNo: string; amount: string; referenceNo: string; memo: string };
  accounts: { id: string; label: string }[];
  closingDate: string | null;
  currency: string;
  canEdit: boolean;
  isVoid: boolean;
  lockedReason?: string | null;
}) {
  const [state, action] = useActionState(transferAction.bind(null, companyId, documentId), {});
  const readOnly = !canEdit || isVoid || !!lockedReason;
  const [date, setDate] = useState(initial.date);
  const touchesClosed = !!closingDate && (date <= closingDate || (!!documentId && initial.date <= closingDate));
  return (
    <ActionForm action={action} className="grid gap-4">
      <FormMessage state={state} />
      {lockedReason ? <p role="status" className="max-w-3xl rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-sm text-amber-900">{lockedReason}</p> : null}
      <fieldset disabled={readOnly} className="grid gap-4">
        <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
          <Field label="Transfer from" htmlFor="fromAccountId">
            <NativeSelect id="fromAccountId" name="fromAccountId" defaultValue={initial.fromAccountId} required>
              <option value="">Choose an account…</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Transfer to" htmlFor="toAccountId" hint="Choose a credit card to record a card payment.">
            <NativeSelect id="toAccountId" name="toAccountId" defaultValue={initial.toAccountId} required>
              <option value="">Choose an account…</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Date" htmlFor="date">
            <Input id="date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label={`Amount (${currency})`} htmlFor="amount">
            <Input id="amount" name="amount" inputMode="decimal" className="text-right tabular-nums" defaultValue={initial.amount} required />
          </Field>
          <Field label="No." htmlFor="docNo">
            <Input id="docNo" name="docNo" defaultValue={initial.docNo} placeholder="Auto" maxLength={30} />
          </Field>
          <Field label="Reference" htmlFor="referenceNo">
            <Input id="referenceNo" name="referenceNo" defaultValue={initial.referenceNo} maxLength={60} />
          </Field>
          <Field label="Memo" htmlFor="memo" className="sm:col-span-2">
            <Input id="memo" name="memo" defaultValue={initial.memo} maxLength={1000} />
          </Field>
        </div>
        {!readOnly && (touchesClosed || state.code === "CLOSED_PERIOD") ? <ClosingOverrideFields closingDate={closingDate} /> : null}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        {!readOnly ? <SubmitButton>Save transfer</SubmitButton> : null}
        {!readOnly && documentId ? <Button type="submit" name="intent" value="void" variant="destructive">Void</Button> : null}
        <Link href={`/c/${companyId}/banking`} className={buttonVariants({ variant: "outline" })}>{readOnly ? "Back to banking" : "Cancel"}</Link>
      </div>
    </ActionForm>
  );
}
