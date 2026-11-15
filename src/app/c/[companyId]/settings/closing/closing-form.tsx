"use client";

import { useActionState } from "react";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { setClosingDateAction } from "../../actions";

export function ClosingForm({ companyId, closingDate, hasPassword }: { companyId: string; closingDate: string | null; hasPassword: boolean }) {
  const [state, action] = useActionState(setClosingDateAction.bind(null, companyId), {});
  return (
    <ActionForm action={action} className="grid max-w-md gap-4">
      <FormMessage state={state} />
      <Field label="Closing date" htmlFor="closingDate" hint="Entries dated on or before this date are locked.">
        <Input key={closingDate ?? "open"} id="closingDate" name="closingDate" type="date" defaultValue={closingDate ?? ""} />
      </Field>
      <Field
        label={hasPassword ? "New closing password" : "Closing password"}
        htmlFor="password"
        hint={hasPassword ? "Leave blank to keep the current password." : "At least 8 characters. An Admin must enter it to post into the closed period."}
      >
        <Input id="password" name="password" type="password" autoComplete="new-password" />
      </Field>
      <div className="flex gap-2">
        <SubmitButton>Save closing date</SubmitButton>
        {closingDate ? (
          <Button type="submit" name="reopen" value="1" variant="outline">Remove closing date</Button>
        ) : null}
      </div>
    </ActionForm>
  );
}
