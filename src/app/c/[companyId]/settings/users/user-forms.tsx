"use client";

import { useActionState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { Input } from "@/components/ui/input";
import { ROLE_LABELS, ROLES, type Role } from "@/lib/rbac";
import { addMemberAction, updateMemberAction } from "../../actions";

export function AddUserForm({ companyId }: { companyId: string }) {
  const [state, action] = useActionState(addMemberAction.bind(null, companyId), {});
  return (
    <ActionForm action={action} className="grid gap-4">
      <FormMessage state={state} />
      <Field label="Email" htmlFor="email">
        <Input id="email" name="email" type="email" required />
      </Field>
      <Field label="Role" htmlFor="role">
        <NativeSelect id="role" name="role" defaultValue="STANDARD">
          {ROLES.map((r) => (
            <option key={r} value={r}>{ROLE_LABELS[r]}</option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Name" htmlFor="name" hint="Only needed if this person does not have a login yet.">
        <Input id="name" name="name" />
      </Field>
      <Field label="Temporary password" htmlFor="password" hint="Only for a new login. At least 10 characters; share it with them privately.">
        <Input id="password" name="password" type="password" autoComplete="new-password" />
      </Field>
      <SubmitButton>Add user</SubmitButton>
    </ActionForm>
  );
}

export function MemberControls({
  companyId,
  membershipId,
  role,
  isActive,
}: {
  companyId: string;
  membershipId: string;
  role: Role;
  isActive: boolean;
}) {
  const [state, action] = useActionState(updateMemberAction.bind(null, companyId, membershipId), {});
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {state.error ? <span role="alert" className="text-xs text-destructive">{state.error}</span> : null}
      <form action={action} className="flex items-center gap-1">
        <NativeSelect name="role" defaultValue={role} aria-label="Role" className="h-7 w-32 text-xs">
          {ROLES.map((r) => (
            <option key={r} value={r}>{ROLE_LABELS[r]}</option>
          ))}
        </NativeSelect>
        <SubmitButton variant="outline" size="xs">Change</SubmitButton>
      </form>
      <form action={action}>
        <input type="hidden" name="isActive" value={String(!isActive)} />
        <SubmitButton variant="ghost" size="xs">{isActive ? "Remove access" : "Restore access"}</SubmitButton>
      </form>
    </div>
  );
}
