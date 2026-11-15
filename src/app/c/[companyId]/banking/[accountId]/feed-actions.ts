"use server";

import { revalidatePath } from "next/cache";
import { runAction, type FormState } from "@/lib/form-state";
import { requireActor } from "@/lib/session";
import { withCompany } from "@/lib/db";
import { assertCan } from "@/lib/rbac";
import { toISODate } from "@/ledger/dates";
import { type Candidate, suggestForLines } from "@/modules/banking/matching";
import {
  addDepositFromTxn, addExpenseFromTxn, addTransferFromTxn, confirmMatch, excludeTransaction, restoreExcluded, undoAdded, unmatch,
  type AddDepositInput, type AddExpenseInput, type AddTransferInput,
} from "@/modules/banking/transactions";

/** Server actions for the bank feed. Each re-checks membership; the services re-check permissions. */

async function run(companyId: string, fn: (actor: Awaited<ReturnType<typeof requireActor>>["actor"]) => Promise<unknown>): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => { await fn(actor); });
  if (!state.error) revalidatePath(`/c/${companyId}`, "layout");
  return state;
}

export async function matchAction(companyId: string, bankTransactionId: string, documentId: string) {
  return run(companyId, (a) => confirmMatch(a, { bankTransactionId, documentId }));
}
export async function unmatchAction(companyId: string, bankTransactionId: string) {
  return run(companyId, (a) => unmatch(a, bankTransactionId));
}
export async function undoAddedAction(companyId: string, bankTransactionId: string, closingOverride?: { password: string; reason: string } | null) {
  return run(companyId, (a) => undoAdded(a, bankTransactionId, closingOverride));
}
export async function excludeAction(companyId: string, bankTransactionId: string, reason: string) {
  return run(companyId, (a) => excludeTransaction(a, bankTransactionId, reason));
}
export async function restoreAction(companyId: string, bankTransactionId: string) {
  return run(companyId, (a) => restoreExcluded(a, bankTransactionId));
}
export async function addExpenseAction(companyId: string, input: AddExpenseInput) {
  return run(companyId, (a) => addExpenseFromTxn(a, input));
}
export async function addDepositAction(companyId: string, input: AddDepositInput) {
  return run(companyId, (a) => addDepositFromTxn(a, input));
}
export async function addTransferAction(companyId: string, input: AddTransferInput) {
  return run(companyId, (a) => addTransferFromTxn(a, input));
}

/** "Find match": a wider search than the inline suggestions (±60 days). */
export async function findMatchesAction(companyId: string, bankTransactionId: string): Promise<{ error?: string; candidates?: Candidate[] }> {
  const { actor } = await requireActor(companyId);
  try {
    assertCan(actor, "banking.view");
  } catch {
    return { error: "You do not have permission to do this." };
  }
  return withCompany(actor.companyId, async (tx) => {
    const t = await tx.bankTransaction.findFirst({ where: { id: bankTransactionId, companyId: actor.companyId } });
    if (!t) return { error: "Bank transaction not found." };
    const found = await suggestForLines(tx, actor.companyId, t.accountId,
      [{ id: t.id, date: toISODate(t.txnDate), description: t.description, reference: t.reference, amount: t.amount }],
      { limit: 10, windowDays: 60 });
    return { candidates: found.get(t.id) ?? [] };
  });
}
