"use client";

import { useActionState } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/form";
import { Input } from "@/components/ui/input";
import { todayISO } from "@/lib/format";
import { estimateAction } from "../actions";

export function EstimateActions({ companyId, estimateId, status }: { companyId: string; estimateId: string; status: string }) {
  const [state, action] = useActionState(estimateAction.bind(null, companyId, estimateId), {});
  return (
    <ActionForm action={action} className="grid max-w-3xl gap-3 rounded-lg border bg-card p-4">
      <FormMessage state={state} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">Status:</span>
        {(["PENDING", "ACCEPTED", "REJECTED"] as const).map((s) => (
          <SubmitButton key={s} variant={status === s ? "default" : "outline"} size="sm" name="intent" value={s}>
            {s === "PENDING" ? "Pending" : s === "ACCEPTED" ? "Accepted" : "Rejected"}
          </SubmitButton>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm" htmlFor="convertDate">Invoice date</label>
        <Input id="convertDate" name="convertDate" type="date" defaultValue={todayISO()} className="h-8 w-40" />
        <SubmitButton size="sm" name="intent" value="convert">Convert to invoice</SubmitButton>
      </div>
    </ActionForm>
  );
}
