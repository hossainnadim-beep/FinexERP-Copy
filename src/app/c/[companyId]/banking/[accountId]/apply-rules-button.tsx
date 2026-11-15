"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { applyRulesAction } from "../rules/actions";

export function ApplyRulesButton({ companyId, accountId }: { companyId: string; accountId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { const r = await applyRulesAction(companyId, accountId); setMsg(r.error ?? r.ok ?? null); router.refresh(); })}>
        {pending ? "Running…" : "Apply rules"}
      </Button>
      {msg ? <span role="status" className="text-xs text-muted-foreground">{msg}</span> : null}
    </>
  );
}
