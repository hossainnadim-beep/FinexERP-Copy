"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/form";
import { Input } from "@/components/ui/input";
import { setFeatureAction } from "../../actions";

export function FeatureSwitch({
  companyId,
  code,
  name,
  enabled,
  today,
}: {
  companyId: string;
  code: string;
  name: string;
  enabled: boolean;
  today: string;
}) {
  const [state, action] = useActionState(setFeatureAction.bind(null, companyId, code, !enabled), {});
  return (
    <form action={action} className="grid justify-items-end gap-1.5">
      <div className="flex items-center gap-2">
        <label className="text-xs text-muted-foreground" htmlFor={`date-${code}`}>
          {enabled ? "Off from" : "On from"}
        </label>
        <Input id={`date-${code}`} name="effectiveDate" type="date" defaultValue={today} required className="h-7 w-36 text-xs" />
        <SubmitButton variant={enabled ? "outline" : "default"} size="sm">
          {enabled ? `Switch off ${name}` : `Switch on ${name}`}
        </SubmitButton>
      </div>
      {state.error ? <span role="alert" className="text-xs text-destructive">{state.error}</span> : null}
    </form>
  );
}
