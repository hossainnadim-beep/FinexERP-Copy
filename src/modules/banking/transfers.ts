import { z } from "zod";
import { withCompany } from "@/lib/db";
import { conflict, isUniqueViolation, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, toISODate } from "@/ledger/dates";
import { parseAmount } from "@/ledger/money";
import { postTransaction, type ClosingOverrideInput } from "@/ledger/postTransaction";
import { reverseEntry } from "@/ledger/reverseEntry";
import { nextDocNo } from "@/ledger/sequences";
import { writeAudit } from "@/modules/audit/service";
import { firstIssue } from "@/modules/auth/service";
import { entryHistory, loadDocument } from "@/modules/sales/common";
import { assertNotReconciled, closingOverrideSchema, isoDate, loadStatementAccount, money, optionalText, releaseBankMatches } from "./common";

/**
 * Transfer between bank / credit card accounts (including paying a credit card from a bank):
 *   Dr "to" account   Cr "from" account
 */

const transferSchema = z.object({
  fromAccountId: z.uuid("Choose the account the money comes from"),
  toAccountId: z.uuid("Choose the account the money goes to"),
  date: z.string(),
  docNo: z.string().trim().max(30).optional(),
  amount: z.string().trim().min(1, "Enter the amount"),
  referenceNo: optionalText(60),
  memo: optionalText(1000),
  closingOverride: closingOverrideSchema,
});
export type TransferInput = z.input<typeof transferSchema>;

export function parseTransferInput(input: TransferInput) {
  const p = transferSchema.safeParse(input);
  if (!p.success) throw validation(firstIssue(p.error));
  return p.data;
}

async function withDocNoConflict<T>(docNo: string | undefined, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`Number ${docNo} is already in use.`);
    throw e;
  }
}

type Tx = Parameters<Parameters<typeof withCompany>[1]>[0];
export type Parsed = ReturnType<typeof parseTransferInput>;

async function resolve(tx: Tx, actor: Actor, data: ReturnType<typeof parseTransferInput>) {
  const date = isoDate(data.date, "transfer date");
  if (data.fromAccountId === data.toAccountId) throw validation("Choose two different accounts.");
  const from = await loadStatementAccount(tx, actor.companyId, data.fromAccountId);
  const to = await loadStatementAccount(tx, actor.companyId, data.toAccountId);
  const amount = parseAmount(data.amount, { maxDecimals: 2, label: "Amount" });
  if (amount.isZero()) throw validation("Enter the amount to transfer.");
  return { date, from, to, amount };
}

async function post(tx: Tx, actor: Actor, doc: { id: string; docNo: string }, r: Awaited<ReturnType<typeof resolve>>, version: number, co: ClosingOverrideInput | null | undefined) {
  return postTransaction(tx, {
    actor, source: { type: "TRANSFER", id: doc.id, version }, date: r.date,
    memo: `Transfer ${doc.docNo}: ${r.from.name} → ${r.to.name}`,
    lines: [{ accountId: r.to.id, debit: r.amount }, { accountId: r.from.id, credit: r.amount }],
    closingOverride: co,
  });
}

/** Create and post a transfer inside an open company transaction (used by the bank feed too). */
export async function createTransferTx(tx: Tx, actor: Actor, data: Parsed) {
  const r = await resolve(tx, actor, data);
  const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
  const docNo = data.docNo || (await nextDocNo(tx, actor.companyId, "TRANSFER"));
  const doc = await tx.document.create({
    data: {
      companyId: actor.companyId, type: "TRANSFER", docNo, docDate: parseISODate(r.date), status: "POSTED",
      currency: company.homeCurrency, depositAccountId: r.to.id, fromAccountId: r.from.id,
      referenceNo: data.referenceNo, memo: data.memo, total: r.amount, balance: 0, createdBy: actor.userId,
    },
  });
  const entry = await post(tx, actor, { id: doc.id, docNo }, r, 1, data.closingOverride);
  await tx.document.update({ where: { id: doc.id }, data: { currentJournalEntryId: entry.id } });
  await writeAudit(tx, {
    companyId: actor.companyId, userId: actor.userId, action: "transfer.create", entityType: "document", entityId: doc.id,
    summary: `Transferred ${money(r.amount)} from ${r.from.name} to ${r.to.name} (transfer ${docNo}, ledger entry ${entry.entryNo})`,
    newValue: { date: r.date, from: r.from.name, to: r.to.name, amount: money(r.amount) },
  });
  return { documentId: doc.id, docNo, entryNo: entry.entryNo };
}

export async function createTransfer(actor: Actor, input: TransferInput) {
  assertCan(actor, "banking.manage");
  const data = parseTransferInput(input);
  return withDocNoConflict(data.docNo, () => withCompany(actor.companyId, (tx) => createTransferTx(tx, actor, data)));
}

export async function updateTransfer(actor: Actor, id: string, input: TransferInput) {
  assertCan(actor, "banking.manage");
  const data = parseTransferInput(input);
  return withDocNoConflict(data.docNo, () =>
    withCompany(actor.companyId, async (tx) => {
      const doc = await loadDocument(tx, actor, id, ["TRANSFER"]);
      if (doc.status === "VOID") throw validation("This transfer has been voided and can no longer be changed.");
      await assertNotReconciled(tx, actor.companyId, id, `Transfer ${doc.docNo}`);
      const r = await resolve(tx, actor, data);
      const before = { date: toISODate(doc.docDate), amount: money(doc.total), from: doc.fromAccountId, to: doc.depositAccountId };
      const reversal = await reverseEntry(tx, { actor, entryId: doc.currentJournalEntryId!, closingOverride: data.closingOverride, memo: `Reversal: transfer ${doc.docNo} edited` });
      const version = doc.version + 1;
      const docNo = data.docNo || doc.docNo;
      await tx.document.update({
        where: { id },
        data: { docNo, docDate: parseISODate(r.date), depositAccountId: r.to.id, fromAccountId: r.from.id, referenceNo: data.referenceNo, memo: data.memo, total: r.amount, version },
      });
      const entry = await post(tx, actor, { id, docNo }, r, version, data.closingOverride);
      await tx.document.update({ where: { id }, data: { currentJournalEntryId: entry.id } });
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "transfer.update", entityType: "document", entityId: id,
        summary: `Edited transfer ${docNo}: reversed by entry ${reversal.entryNo}, new entry ${entry.entryNo}`,
        oldValue: before, newValue: { date: r.date, amount: money(r.amount), from: r.from.name, to: r.to.name },
      });
      return { documentId: id, docNo, entryNo: entry.entryNo, version };
    }),
  );
}

export async function voidTransfer(actor: Actor, id: string, closingOverride?: ClosingOverrideInput | null) {
  assertCan(actor, "banking.manage");
  return withCompany(actor.companyId, async (tx) => {
    const doc = await loadDocument(tx, actor, id, ["TRANSFER"]);
    if (doc.status === "VOID") throw validation("This transfer has already been voided.");
    await assertNotReconciled(tx, actor.companyId, id, `Transfer ${doc.docNo}`);
    const reversal = await reverseEntry(tx, { actor, entryId: doc.currentJournalEntryId!, closingOverride, memo: `Reversal: transfer ${doc.docNo} voided` });
    await tx.document.update({ where: { id }, data: { status: "VOID", voidedAt: new Date(), voidedBy: actor.userId } });
    await releaseBankMatches(tx, actor.companyId, id);
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "transfer.void", entityType: "document", entityId: id,
      summary: `Voided transfer ${doc.docNo} (reversing entry ${reversal.entryNo})`,
      oldValue: { status: "POSTED" }, newValue: { status: "VOID" },
    });
    return { documentId: id, reversalEntryNo: reversal.entryNo };
  });
}

export async function getTransfer(actor: Actor, id: string) {
  assertCan(actor, "banking.view");
  if (!z.uuid().safeParse(id).success) throw validation("Transfer not found.");
  return withCompany(actor.companyId, async (tx) => {
    const d = await loadDocument(tx, actor, id, ["TRANSFER"]);
    const accounts = await tx.account.findMany({ where: { companyId: actor.companyId, id: { in: [d.fromAccountId!, d.depositAccountId!] } }, select: { id: true, code: true, name: true } });
    const label = (aid: string) => { const a = accounts.find((x) => x.id === aid); return a ? `${a.code} ${a.name}` : ""; };
    const reconciled = (await tx.reconciliationItem.count({ where: { companyId: actor.companyId, documentId: id } })) > 0;
    return {
      id: d.id, docNo: d.docNo, date: toISODate(d.docDate), status: d.status, amount: money(d.total),
      referenceNo: d.referenceNo, memo: d.memo, fromAccountId: d.fromAccountId!, toAccountId: d.depositAccountId!,
      from: label(d.fromAccountId!), to: label(d.depositAccountId!), reconciled,
      entries: await entryHistory(tx, actor.companyId, id),
    };
  });
}
