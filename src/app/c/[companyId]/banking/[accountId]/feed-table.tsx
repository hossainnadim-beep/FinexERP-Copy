"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/form";
import { formatAmount, formatISODate, fromMinorUnits, toMinorUnits, type NumberFormat } from "@/lib/format";
import type { FormState } from "@/lib/form-state";
import type { Candidate } from "@/modules/banking/matching";
import type { FeedRow } from "@/modules/banking/transactions";
import {
  addDepositAction, addExpenseAction, addTransferAction, excludeAction, findMatchesAction, matchAction, restoreAction, undoAddedAction, unmatchAction,
} from "./feed-actions";

interface Line { accountId: string; description: string; amount: string }
export interface Undeposited { id: string; typeLabel: string; docNo: string; date: string; party: string | null; amount: string }

const DOC_PATH: Record<string, string> = {
  BANK_DEPOSIT: "banking/deposits", TRANSFER: "banking/transfers", INVOICE: "sales", SALES_RECEIPT: "sales", PAYMENT: "sales", REFUND: "sales", CREDIT_NOTE: "sales",
  EXPENSE: "purchases", CHEQUE: "purchases", BILL_PAYMENT: "purchases", JOURNAL: "journals",
};

export function FeedTable({
  companyId, accountId, isBank, tab, rows, canManage, numberFormat, dateFormat, lineAccounts, vendors, otherAccounts, undeposited, closingDate,
}: {
  companyId: string;
  accountId: string;
  isBank: boolean;
  tab: "review" | "done" | "excluded";
  rows: FeedRow[];
  canManage: boolean;
  numberFormat: NumberFormat;
  dateFormat: string;
  lineAccounts: { id: string; label: string }[];
  vendors: { id: string; name: string }[];
  otherAccounts: { id: string; label: string }[];
  undeposited: Undeposited[];
  closingDate: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState<{ id: string; mode: "add" | "match" | "exclude" } | null>(null);
  const [error, setError] = useState<{ id: string; text: string; code?: string } | null>(null);
  const [closing, setClosing] = useState({ password: "", reason: "" });
  const fmt = (v: string) => formatAmount(v, numberFormat);

  const act = (id: string, fn: () => Promise<FormState>) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (r.error) setError({ id, text: r.error, code: r.code });
      else { setOpen(null); router.refresh(); }
    });
  const acceptRule = (r: FeedRow): Promise<FormState> => {
    const sr = r.suggestedRule!;
    const co2 = closing.password || closing.reason ? closing : null;
    if (sr.action === "EXPENSE") return addExpenseAction(companyId, { bankTransactionId: r.id, vendorId: sr.vendorId, memo: sr.memo ?? undefined, lines: sr.lines.map((l) => ({ accountId: l.accountId, description: l.description ?? undefined, amount: l.amount })), closingOverride: co2 });
    if (sr.action === "DEPOSIT") return addDepositAction(companyId, { bankTransactionId: r.id, memo: sr.memo ?? undefined, otherLines: sr.lines.map((l) => ({ accountId: l.accountId, description: l.description ?? undefined, amount: l.amount })), closingOverride: co2 });
    return addTransferAction(companyId, { bankTransactionId: r.id, otherAccountId: sr.transferAccountId!, memo: sr.memo ?? undefined, closingOverride: co2 });
  };
  const co = closing.password || closing.reason ? closing : null;

  return (
    <div className="rounded-lg border bg-card" data-testid="feed-table">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="w-28 px-3 py-2">Date</th><th className="px-3 py-2">Description</th>
            <th className="px-3 py-2 text-right">Money in</th><th className="px-3 py-2 text-right">Money out</th><th className="px-3 py-2">{tab === "review" ? "Action" : "Status"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const neg = r.amount.startsWith("-");
            const isOpen = open?.id === r.id;
            const best = r.suggestions[0];
            return (
              <FragmentRow key={r.id}>
                <tr className="border-b align-top last:border-0" data-testid="feed-row">
                  <td className="px-3 py-1.5">{formatISODate(r.date, dateFormat)}</td>
                  <td className="px-3 py-1.5">
                    {r.description}
                    {r.reference ? <span className="ml-2 text-xs text-muted-foreground">Ref {r.reference}</span> : null}
                    {r.suggestedRule ? <div className="text-xs text-muted-foreground">Rule: {r.suggestedRule.name}</div> : null}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{neg ? "" : fmt(r.amount)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{neg ? fmt(r.amount.slice(1)) : ""}</td>
                  <td className="px-3 py-1.5">
                    {tab === "review" && canManage ? (
                      <div className="grid gap-1">
                        {r.suggestedRule && canManage ? (
                          <div className="flex flex-wrap items-center gap-2" data-testid="rule-suggestion">
                            <span className="text-xs">Suggested by rule “{r.suggestedRule.name}”</span>
                            <Button size="xs" disabled={pending} onClick={() => act(r.id, () => acceptRule(r))}>Accept</Button>
                          </div>
                        ) : null}
                        {best ? (
                          <div className="flex flex-wrap items-center gap-2" data-testid="suggestion">
                            <span className="text-xs">{DOC_LABEL(best)}{best.party ? ` · ${best.party}` : ""} · {formatISODate(best.date, dateFormat)}</span>
                            <Button size="xs" disabled={pending} onClick={() => act(r.id, () => matchAction(companyId, r.id, best.documentId))}>Match</Button>
                          </div>
                        ) : null}
                        <div className="flex flex-wrap gap-1">
                          <Button size="xs" variant="outline" onClick={() => { setError(null); setOpen(isOpen && open?.mode === "add" ? null : { id: r.id, mode: "add" }); }}>Add</Button>
                          <Button size="xs" variant="outline" onClick={() => { setError(null); setOpen(isOpen && open?.mode === "match" ? null : { id: r.id, mode: "match" }); }}>Find match</Button>
                          <Button size="xs" variant="ghost" onClick={() => { setError(null); setOpen(isOpen && open?.mode === "exclude" ? null : { id: r.id, mode: "exclude" }); }}>Exclude</Button>
                        </div>
                      </div>
                    ) : null}
                    {tab === "done" && r.document ? (
                      <div className="grid gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="secondary">{r.status === "ADDED" ? "Added" : "Matched"}</Badge>
                          <Link className="text-xs underline" href={`/c/${companyId}/${DOC_PATH[r.document.type] ?? "journals"}/${r.document.id}`}>{r.document.label}</Link>
                        </div>
                        {r.document.differs ? <p className="text-xs text-destructive" data-testid="mismatch">Amount now {fmt(r.document.amount)} — it no longer equals this bank line.</p> : null}
                        {canManage ? (
                          <div><Button size="xs" variant="ghost" disabled={pending} onClick={() => act(r.id, () => (r.status === "ADDED" ? undoAddedAction(companyId, r.id, co) : unmatchAction(companyId, r.id)))}>{r.status === "ADDED" ? "Undo (void)" : "Unmatch"}</Button></div>
                        ) : null}
                      </div>
                    ) : null}
                    {tab === "excluded" ? (
                      <div className="grid gap-1">
                        <span className="text-xs text-muted-foreground">{r.excludedReason}</span>
                        {canManage ? <div><Button size="xs" variant="ghost" disabled={pending} onClick={() => act(r.id, () => restoreAction(companyId, r.id))}>Return to review</Button></div> : null}
                      </div>
                    ) : null}
                    {error?.id === r.id && !isOpen ? <ErrorText text={error.text} code={error.code} closingDate={closingDate} closing={closing} setClosing={setClosing} /> : null}
                  </td>
                </tr>
                {isOpen ? (
                  <tr className="border-b bg-muted/30">
                    <td colSpan={5} className="px-3 py-3">
                      {open.mode === "add" ? (
                        <AddPanel row={r} isBank={isBank} {...{ lineAccounts, vendors, otherAccounts, undeposited, numberFormat, dateFormat, pending }}
                          onSubmit={(fn) => act(r.id, () => fn({ co }))} companyId={companyId} />
                      ) : null}
                      {open.mode === "match" ? <MatchPanel companyId={companyId} row={r} pending={pending} dateFormat={dateFormat} onMatch={(docId) => act(r.id, () => matchAction(companyId, r.id, docId))} /> : null}
                      {open.mode === "exclude" ? <ExcludePanel pending={pending} onExclude={(reason) => act(r.id, () => excludeAction(companyId, r.id, reason))} /> : null}
                      {error?.id === r.id ? <ErrorText text={error.text} code={error.code} closingDate={closingDate} closing={closing} setClosing={setClosing} /> : null}
                    </td>
                  </tr>
                ) : null}
              </FragmentRow>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const FragmentRow = ({ children }: { children: React.ReactNode }) => <>{children}</>;
const DOC_LABEL = (c: Candidate) => `${c.type.replace(/_/g, " ").toLowerCase().replace(/^./, (x) => x.toUpperCase())} ${c.docNo}`;

function ErrorText({ text, code, closingDate, closing, setClosing }: {
  text: string; code?: string; closingDate: string | null; closing: { password: string; reason: string }; setClosing: (v: { password: string; reason: string }) => void;
}) {
  return (
    <div className="mt-2 grid gap-2" role="alert">
      <p className="text-xs text-destructive">{text}</p>
      {code === "CLOSED_PERIOD" ? (
        <div className="grid max-w-md gap-2 rounded border border-amber-500/40 bg-amber-50 p-2 text-xs text-amber-900">
          <span>Books are closed up to {closingDate}. An Admin can enter the closing password and a reason, then try again.</span>
          <Input aria-label="Closing password" type="password" autoComplete="off" placeholder="Closing password" value={closing.password} onChange={(e) => setClosing({ ...closing, password: e.target.value })} />
          <Input aria-label="Reason for the change" placeholder="Reason" value={closing.reason} onChange={(e) => setClosing({ ...closing, reason: e.target.value })} />
        </div>
      ) : null}
    </div>
  );
}

function ExcludePanel({ onExclude, pending }: { onExclude: (reason: string) => void; pending: boolean }) {
  const [reason, setReason] = useState("");
  return (
    <div className="flex max-w-xl items-end gap-2">
      <Input aria-label="Reason for excluding" placeholder="Reason (optional), e.g. personal, duplicate" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
      <Button size="sm" disabled={pending} onClick={() => onExclude(reason)}>Exclude</Button>
    </div>
  );
}

function MatchPanel({ companyId, row, onMatch, pending, dateFormat }: { companyId: string; row: FeedRow; onMatch: (docId: string) => void; pending: boolean; dateFormat: string }) {
  const [found, setFound] = useState<Candidate[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [searching, start] = useTransition();
  const search = () => start(async () => {
    const r = await findMatchesAction(companyId, row.id);
    setErr(r.error ?? null);
    setFound(r.candidates ?? []);
  });
  const list = found ?? row.suggestions;
  return (
    <div className="grid gap-2" data-testid="match-panel">
      <p className="text-xs text-muted-foreground">Transactions with exactly the same amount on this account{found ? " within 60 days" : ""}.</p>
      {list.length === 0 ? <p className="text-sm">No transaction has this exact amount{found ? "" : " within 14 days"}.</p> : (
        <ul className="grid gap-1">
          {list.map((c) => (
            <li key={c.documentId} className="flex flex-wrap items-center gap-2 text-sm">
              <span>{DOC_LABEL(c)}{c.party ? ` · ${c.party}` : ""} · {formatISODate(c.date, dateFormat)} · {c.reasons.join(", ")}</span>
              <Button size="xs" disabled={pending} onClick={() => onMatch(c.documentId)}>Match</Button>
            </li>
          ))}
        </ul>
      )}
      {!found ? <div><Button size="xs" variant="outline" disabled={searching} onClick={search}>Search ±60 days</Button></div> : null}
      {err ? <p className="text-xs text-destructive">{err}</p> : null}
    </div>
  );
}

function AddPanel({
  row, isBank, lineAccounts, vendors, otherAccounts, undeposited, numberFormat, dateFormat, pending, onSubmit, companyId,
}: {
  row: FeedRow; isBank: boolean; lineAccounts: { id: string; label: string }[]; vendors: { id: string; name: string }[]; otherAccounts: { id: string; label: string }[];
  undeposited: Undeposited[]; numberFormat: NumberFormat; dateFormat: string; pending: boolean; companyId: string;
  onSubmit: (fn: (ctx: { co: { password: string; reason: string } | null }) => Promise<FormState>) => void;
}) {
  const incoming = !row.amount.startsWith("-");
  const abs = incoming ? row.amount : row.amount.slice(1);
  const [kind, setKind] = useState<"expense" | "deposit" | "transfer">(incoming ? (isBank ? "deposit" : "transfer") : "expense");
  const [vendorId, setVendorId] = useState("");
  const [lines, setLines] = useState<Line[]>([{ accountId: "", description: "", amount: abs }]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [other, setOther] = useState("");
  const minor = (v: string) => toMinorUnits(v) ?? BigInt(0);
  const show = (v: bigint) => formatAmount(fromMinorUnits(v), numberFormat);
  const setLine = (i: number, p: Partial<Line>) => setLines(lines.map((l, n) => (n === i ? { ...l, ...p } : l)));
  const lineTotal = lines.reduce((a, l) => a + minor(l.amount), BigInt(0));
  const pickedTotal = undeposited.filter((u) => picked.has(u.id)).reduce((a, u) => a + minor(u.amount), BigInt(0));
  const target = minor(abs);
  const kinds: ["expense" | "deposit" | "transfer", string][] = incoming
    ? [...(isBank ? [["deposit", "Deposit"] as ["deposit", string]] : []), ["transfer", "Transfer"]]
    : [["expense", "Expense"], ["transfer", "Transfer"]];

  const lineEditor = (left: bigint) => (
    <div className="grid gap-2">
      {lines.map((l, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_8rem_auto]">
          <NativeSelect aria-label={`Category for line ${i + 1}`} value={l.accountId} onChange={(e) => setLine(i, { accountId: e.target.value })}>
            <option value="">Choose a category…</option>
            {lineAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </NativeSelect>
          <Input aria-label={`Description for line ${i + 1}`} placeholder="Description" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
          <Input aria-label={`Amount for line ${i + 1}`} inputMode="decimal" className="text-right tabular-nums" value={l.amount} onChange={(e) => setLine(i, { amount: e.target.value })} />
          {lines.length > 1 ? <Button type="button" variant="ghost" size="xs" onClick={() => setLines(lines.filter((_, n) => n !== i))}>Remove</Button> : <span />}
        </div>
      ))}
      <div className="flex items-center gap-3 text-xs">
        <Button type="button" variant="outline" size="xs" onClick={() => setLines([...lines, { accountId: "", description: "", amount: "" }])}>Split</Button>
        <span className={left === BigInt(0) ? "text-muted-foreground" : "text-destructive"}>{left === BigInt(0) ? "Lines match the bank amount" : `Left to allocate: ${show(left)}`}</span>
      </div>
    </div>
  );

  return (
    <div className="grid gap-3" data-testid="add-panel">
      <div className="flex gap-1" role="tablist">
        {kinds.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
            className={`rounded-md px-2.5 py-1 text-xs ${kind === k ? "bg-emerald-700 text-white" : "bg-background text-muted-foreground hover:bg-muted"}`}>{label}</button>
        ))}
      </div>

      {kind === "expense" ? (
        <>
          <div className="max-w-sm">
            <NativeSelect aria-label="Payee (optional)" value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
              <option value="">Payee (optional)…</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </NativeSelect>
          </div>
          {lineEditor(target - lineTotal)}
          <div><Button size="sm" disabled={pending} onClick={() => onSubmit(({ co }) => addExpenseAction(companyId, { bankTransactionId: row.id, vendorId: vendorId || null, lines, closingOverride: co }))}>Add as expense</Button></div>
        </>
      ) : null}

      {kind === "deposit" ? (
        <>
          {undeposited.length ? (
            <div className="grid gap-1" data-testid="undeposited-picker">
              <p className="text-xs text-muted-foreground">Payments waiting in Undeposited Funds (tick the ones in this deposit):</p>
              {undeposited.map((u) => (
                <label key={u.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-emerald-700" checked={picked.has(u.id)}
                    onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(u.id); else n.delete(u.id); setPicked(n); }} />
                  {u.typeLabel} {u.docNo} · {u.party} · {formatISODate(u.date, dateFormat)} · {formatAmount(u.amount, numberFormat)}
                </label>
              ))}
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">Other funds (interest, capital introduced, refunds …):</p>
          {lineEditor(target - pickedTotal - lines.filter((l) => l.accountId || l.amount).reduce((a, l) => a + (l.accountId ? minor(l.amount) : BigInt(0)), BigInt(0)))}
          <div><Button size="sm" disabled={pending} onClick={() => onSubmit(({ co }) => addDepositAction(companyId, {
            bankTransactionId: row.id, documentIds: [...picked], otherLines: lines.filter((l) => l.accountId), closingOverride: co,
          }))}>Add as deposit</Button></div>
        </>
      ) : null}

      {kind === "transfer" ? (
        <>
          <div className="max-w-sm">
            <NativeSelect aria-label={incoming ? "Transferred from" : "Transferred to"} value={other} onChange={(e) => setOther(e.target.value)}>
              <option value="">{incoming ? "Transferred from…" : "Transferred to…"}</option>
              {otherAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </NativeSelect>
          </div>
          <div><Button size="sm" disabled={pending} onClick={() => onSubmit(({ co }) => addTransferAction(companyId, { bankTransactionId: row.id, otherAccountId: other, closingOverride: co }))}>Add as transfer</Button></div>
        </>
      ) : null}
    </div>
  );
}
