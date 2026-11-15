import { Field } from "@/components/form";
import { Input } from "@/components/ui/input";

/** Closing password + reason, shown when a change touches the closed period (I2). */
export function ClosingOverrideFields({ closingDate }: { closingDate: string | null }) {
  return (
    <div className="grid max-w-3xl gap-3 rounded-lg border border-amber-500/40 bg-amber-50 p-4">
      <p className="text-sm text-amber-900">
        The books are closed up to <b>{closingDate}</b>. Changing the closed period needs an Admin, the closing password and a reason. The override is recorded in the audit log.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Closing password" htmlFor="closingPassword">
          <Input id="closingPassword" name="closingPassword" type="password" autoComplete="off" />
        </Field>
        <Field label="Reason for the change" htmlFor="closingReason">
          <Input id="closingReason" name="closingReason" maxLength={300} />
        </Field>
      </div>
    </div>
  );
}
