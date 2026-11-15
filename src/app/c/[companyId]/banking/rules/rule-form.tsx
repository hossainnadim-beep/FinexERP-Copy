"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ruleAction } from "./actions";

type Cond = { field: "DESCRIPTION" | "REFERENCE" | "AMOUNT"; op: string; value: string; value2: string };
type Line = { accountId: string; percent: string; description: string };

const TEXT_OPS: [string, string][] = [["CONTAINS", "contains"], ["NOT_CONTAINS", "does not contain"], ["EQUALS", "equals"], ["STARTS_WITH", "starts with"], ["ENDS_WITH", "ends with"]];
const AMOUNT_OPS: [string, string][] = [["EQUALS", "equals"], ["GT", "is more than"], ["LT", "is less than"], ["BETWEEN", "is between"]];

export interface RuleFormInitial {
  name: string; priority: string; isActive: boolean; direction: string; accountId: string; matchAll: boolean; action: string; autoAdd: boolean;
  vendorId: string; transferAccountId: string; memo: string; conditions: Cond[]; lines: Line[];
}

export function RuleForm({
  companyId, ruleId, initial, statementAccounts, lineAccounts, vendors,
}: {
  companyId: string; ruleId: string | null; initial: RuleFormInitial;
  statementAccounts: { id: string; label: string }[]; lineAccounts: { id: string; label: string }[]; vendors: { id: string; name: string }[];
}) {
  const [state, action] = useActionState(ruleAction.bind(null, companyId, ruleId), {});
  const [direction, setDirection] = useState(initial.direction);
  const [ruleAct, setRuleAct] = useState(initial.action);
  const [conds, setConds] = useState<Cond[]>(initial.conditions);
  const [lines, setLines] = useState<Line[]>(initial.lines);
  const [autoAdd, setAutoAdd] = useState(initial.autoAdd);
  const setCond = (i: number, p: Partial<Cond>) => setConds(conds.map((c, n) => (n === i ? { ...c, ...p } : c)));
  const setLine = (i: number, p: Partial<Line>) => setLines(lines.map((l, n) => (n === i ? { ...l, ...p } : l)));
  const total = lines.reduce((a, l) => a + (Number(l.percent) || 0), 0);
  const onAction = (a: string) => { setRuleAct(a); setDirection(a === "EXPENSE" ? "MONEY_OUT" : a === "DEPOSIT" ? "MONEY_IN" : direction); };

  return (
    <ActionForm action={action} className="grid max-w-4xl gap-4">
      <FormMessage state={state} />
      <input type="hidden" name="conditions" value={JSON.stringify(conds)} />
      <input type="hidden" name="lines" value={JSON.stringify(lines.filter((l) => l.accountId || l.percent))} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Rule name" htmlFor="name" className="sm:col-span-2"><Input id="name" name="name" defaultValue={initial.name} maxLength={100} required /></Field>
        <Field label="Order (lowest runs first)" htmlFor="priority"><Input id="priority" name="priority" type="number" min={1} defaultValue={initial.priority} placeholder="Last" /></Field>
        <Field label="When money is" htmlFor="direction">
          <NativeSelect id="direction" name="direction" value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="MONEY_OUT">going out</option><option value="MONEY_IN">coming in</option><option value="ANY">either way</option>
          </NativeSelect>
        </Field>
        <Field label="In account" htmlFor="accountId">
          <NativeSelect id="accountId" name="accountId" defaultValue={initial.accountId}>
            <option value="">All bank and card accounts</option>
            {statementAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Apply when" htmlFor="matchAll">
          <NativeSelect id="matchAll" name="matchAll" defaultValue={initial.matchAll ? "all" : "any"}>
            <option value="all">All conditions are met</option><option value="any">Any condition is met</option>
          </NativeSelect>
        </Field>
      </div>

      <div className="grid gap-2 rounded-lg border bg-card p-3">
        <h3 className="text-sm font-medium">Conditions</h3>
        {conds.map((c, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-[9rem_10rem_1fr_1fr_auto]" data-testid={`condition-${i + 1}`}>
            <NativeSelect aria-label={`Field of condition ${i + 1}`} value={c.field} onChange={(e) => { const f = e.target.value as Cond["field"]; setCond(i, { field: f, op: f === "AMOUNT" ? "GT" : "CONTAINS" }); }}>
              <option value="DESCRIPTION">Description</option><option value="REFERENCE">Reference</option><option value="AMOUNT">Amount</option>
            </NativeSelect>
            <NativeSelect aria-label={`Operator of condition ${i + 1}`} value={c.op} onChange={(e) => setCond(i, { op: e.target.value })}>
              {(c.field === "AMOUNT" ? AMOUNT_OPS : TEXT_OPS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </NativeSelect>
            <Input aria-label={`Value of condition ${i + 1}`} value={c.value} onChange={(e) => setCond(i, { value: e.target.value })} />
            {c.op === "BETWEEN" ? <Input aria-label={`Second value of condition ${i + 1}`} value={c.value2} onChange={(e) => setCond(i, { value2: e.target.value })} /> : <span />}
            {conds.length > 1 ? <Button type="button" variant="ghost" size="xs" onClick={() => setConds(conds.filter((_, n) => n !== i))}>Remove</Button> : <span />}
          </div>
        ))}
        <div><Button type="button" variant="outline" size="xs" onClick={() => setConds([...conds, { field: "DESCRIPTION", op: "CONTAINS", value: "", value2: "" }])}>Add condition</Button></div>
      </div>

      <div className="grid gap-3 rounded-lg border bg-card p-3">
        <h3 className="text-sm font-medium">Then</h3>
        <Field label="Record it as" htmlFor="action">
          <NativeSelect id="action" name="action" value={ruleAct} onChange={(e) => onAction(e.target.value)}>
            <option value="EXPENSE">An expense (money out)</option><option value="DEPOSIT">A deposit (money in)</option><option value="TRANSFER">A transfer between my accounts</option>
          </NativeSelect>
        </Field>
        {ruleAct === "TRANSFER" ? (
          <Field label="Other account" htmlFor="transferAccountId" hint="Money in comes from this account; money out goes to it.">
            <NativeSelect id="transferAccountId" name="transferAccountId" defaultValue={initial.transferAccountId}>
              <option value="">Choose an account…</option>
              {statementAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </NativeSelect>
          </Field>
        ) : (
          <>
            {ruleAct === "EXPENSE" ? (
              <Field label="Payee (optional)" htmlFor="vendorId">
                <NativeSelect id="vendorId" name="vendorId" defaultValue={initial.vendorId}>
                  <option value="">—</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </NativeSelect>
              </Field>
            ) : null}
            <div className="grid gap-2">
              <p className="text-xs text-muted-foreground">Category split — the last line takes any rounding remainder so the lines add up to the bank amount exactly.</p>
              {lines.map((l, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_7rem_auto]" data-testid={`rule-line-${i + 1}`}>
                  <NativeSelect aria-label={`Account of line ${i + 1}`} value={l.accountId} onChange={(e) => setLine(i, { accountId: e.target.value })}>
                    <option value="">Choose a category…</option>{lineAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                  </NativeSelect>
                  <Input aria-label={`Description of line ${i + 1}`} placeholder="Description" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
                  <Input aria-label={`Percent of line ${i + 1}`} inputMode="decimal" className="text-right tabular-nums" placeholder="%" value={l.percent} onChange={(e) => setLine(i, { percent: e.target.value })} />
                  {lines.length > 1 ? <Button type="button" variant="ghost" size="xs" onClick={() => setLines(lines.filter((_, n) => n !== i))}>Remove</Button> : <span />}
                </div>
              ))}
              <div className="flex items-center gap-3 text-xs">
                <Button type="button" variant="outline" size="xs" onClick={() => setLines([...lines, { accountId: "", percent: "", description: "" }])}>Add line</Button>
                <span className={Math.abs(total - 100) < 0.00005 ? "text-muted-foreground" : "text-destructive"}>Total {total}%</span>
              </div>
            </div>
          </>
        )}
        <Field label="Memo (optional)" htmlFor="memo"><Input id="memo" name="memo" defaultValue={initial.memo} maxLength={1000} /></Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="autoAdd" className="mt-0.5 size-4 accent-emerald-700" checked={autoAdd} onChange={(e) => setAutoAdd(e.target.checked)} />
          <span>Add automatically when a statement is imported<br /><span className="text-xs text-muted-foreground">{autoAdd ? "Matching lines are posted to the ledger without review. If a line cannot be posted (closed period, inactive account …) it stays in review." : "Off: the rule only suggests a category and you confirm each line."}</span></span>
        </label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isActive" className="size-4 accent-emerald-700" defaultChecked={initial.isActive} /> Rule is active</label>
      </div>

      <div className="flex flex-wrap gap-2">
        <SubmitButton>Save rule</SubmitButton>
        {ruleId ? <Button type="submit" name="intent" value="delete" variant="destructive">Delete</Button> : null}
        <Link href={`/c/${companyId}/banking/rules`} className={buttonVariants({ variant: "outline" })}>Cancel</Link>
      </div>
    </ActionForm>
  );
}
