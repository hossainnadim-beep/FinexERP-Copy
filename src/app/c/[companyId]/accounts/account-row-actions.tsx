"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/form";
import { setAccountActiveAction } from "../actions";

export function ToggleActiveButton({
  companyId,
  accountId,
  isActive,
}: {
  companyId: string;
  accountId: string;
  isActive: boolean;
}) {
  const [state, action] = useActionState(setAccountActiveAction.bind(null, companyId, accountId, !isActive), {});
  return (
    <form action={action} className="inline-flex items-center gap-2">
      {state.error ? <span role="alert" className="text-xs text-destructive">{state.error}</span> : null}
      <SubmitButton variant="ghost" size="xs">{isActive ? "Make inactive" : "Make active"}</SubmitButton>
    </form>
  );
}
