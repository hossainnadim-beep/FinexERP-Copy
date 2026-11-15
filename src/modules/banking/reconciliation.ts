import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, toISODate, type ISODate } from "@/ledger/dates";
import { Decimal, ZERO } from "@/ledger/money";
import { checkClosingDate, type ClosingOverrideInput } from "@/ledger/postTransaction";
import { writeAudit } from "@/modules/audit/service";
import { DOC_LABEL } from "@/modules/sales/common";
import { bookBalance, isoDate, loadStatementAccount, money, netItemsForAccount, statementSign } from "./common";

/**
 * Bank reconciliation. An item is the NET effect of one document on the account, so edits and
 * voids never appear as extra lines. Amounts are stored debit-positive and shown in STATEMENT sign
 * (bank: money in is +; credit card: charges are +).
 *
 * A reconciliation finishes only when the difference is exactly nil (C3: never plug a difference).
 * Ticked documents are locked against edit and void (database trigger); undo the reconciliation to change them.
 */

const signedAmount = z.string().trim().transform((v, ctx) => {
  const c = v.replace(/,/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(c)) { ctx.addIssue({ code: "custom", message: "Enter the statement ending balance as a number." }); return z.NEVER; }
  return new Decimal(c);
});

async function loadRec(tx: Tx, actor: Actor, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound("Reconciliation not found.");
  const r = await tx.reconciliation.findFirst({ where: { id, companyId: actor.companyId }, include: { account: true } });
  if (!r) throw notFound("Reconciliation not found.");
  return r;
}

const sign = (r: { account: { accountTypeCode: string } }) => statementSign(r.account.accountTypeCode);

/** Everything already reconciled on this account, in statement sign. */
async function reconciledBalance(tx: Tx, companyId: string, accountId: string, accountType: string, excludeRecId?: string) {
  const rows = await tx.reconciliationItem.findMany({
    where: { companyId, accountId, reconciliation: { status: "FINISHED", ...(excludeRecId ? { id: { not: excludeRecId } } : {}) } },
    select: { amount: true },
  });
  return rows.reduce((a, r) => a.plus(r.amount), ZERO).times(statementSign(accountType));
}

export async function startReconciliation(actor: Actor, input: { accountId: string; statementDate: string; endingBalance: string }) {
  assertCan(actor, "banking.reconcile");
  const date = isoDate(input.statementDate, "statement date");
  const parsed = signedAmount.safeParse(input.endingBalance);
  if (!parsed.success) throw validation(parsed.error.issues[0].message);
  return withCompany(actor.companyId, async (tx) => {
    const account = await loadStatementAccount(tx, actor.companyId, input.accountId, { allowInactive: true });
    const open = await tx.reconciliation.findFirst({ where: { companyId: actor.companyId, accountId: account.id, status: "IN_PROGRESS" } });
    if (open) throw conflict("A reconciliation of this account is already in progress. Finish or cancel it first.");
    const last = await tx.reconciliation.findFirst({ where: { companyId: actor.companyId, accountId: account.id, status: "FINISHED" }, orderBy: [{ statementDate: "desc" }, { finishedAt: "desc" }] });
    if (last && date <= toISODate(last.statementDate)) throw validation(`The statement date must be after the last reconciliation (${toISODate(last.statementDate)}).`);
    const beginning = await reconciledBalance(tx, actor.companyId, account.id, account.accountTypeCode);
    const rec = await tx.reconciliation.create({
      data: { companyId: actor.companyId, accountId: account.id, statementDate: parseISODate(date), statementEndingBalance: parsed.data, beginningBalance: beginning, startedBy: actor.userId },
    });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "reconciliation.start", entityType: "reconciliation", entityId: rec.id,
      summary: `Started reconciling ${account.code} ${account.name} to ${date}, statement balance ${money(parsed.data)}`,
    });
    return { id: rec.id };
  });
}

export interface WorkItem {
  documentId: string;
  type: string;
  label: string;
  party: string | null;
  referenceNo: string | null;
  date: string;
  /** Statement sign. */
  amount: string;
  ticked: boolean;
  matchedToFeed: boolean;
}

export async function getReconciliation(actor: Actor, id: string) {
  assertCan(actor, "banking.view");
  return withCompany(actor.companyId, async (tx) => {
    const rec = await loadRec(tx, actor, id);
    const sg = sign(rec);
    const statementDate = toISODate(rec.statementDate);
    const ticked = await tx.reconciliationItem.findMany({ where: { companyId: actor.companyId, reconciliationId: rec.id } });
    const tickedIds = new Set(ticked.map((t) => t.documentId));
    const items = await netItemsForAccount(tx, actor.companyId, rec.accountId, { upTo: statementDate });
    // Items reconciled in OTHER reconciliations are not offered.
    const others = await tx.reconciliationItem.findMany({
      where: { companyId: actor.companyId, accountId: rec.accountId, reconciliationId: { not: rec.id } }, select: { documentId: true },
    });
    const taken = new Set(others.map((o) => o.documentId));
    const matched = new Set(
      (await tx.bankTransaction.findMany({ where: { companyId: actor.companyId, accountId: rec.accountId, matchedDocumentId: { not: null } }, select: { matchedDocumentId: true } })).map((m) => m.matchedDocumentId!),
    );
    const work: WorkItem[] = items.filter((i) => !taken.has(i.documentId)).map((i) => ({
      documentId: i.documentId, type: i.type, label: `${DOC_LABEL[i.type] ?? i.type} ${i.docNo}`, party: i.party, referenceNo: i.referenceNo,
      date: i.date, amount: money(i.amount.times(sg)), ticked: tickedIds.has(i.documentId), matchedToFeed: matched.has(i.documentId),
    }));
    const clearedNow = ticked.reduce((a, t) => a.plus(t.amount), ZERO).times(sg);
    const difference = rec.statementEndingBalance.minus(rec.beginningBalance.plus(clearedNow));
    const dep = work.filter((w) => w.ticked && !w.amount.startsWith("-"));
    const pay = work.filter((w) => w.ticked && w.amount.startsWith("-"));
    const total = (xs: WorkItem[]) => xs.reduce((a, w) => a.plus(w.amount), ZERO);
    return {
      id: rec.id, status: rec.status,
      account: { id: rec.accountId, code: rec.account.code, name: rec.account.name, type: rec.account.accountTypeCode, isCard: rec.account.accountTypeCode === "CREDIT_CARD" },
      statementDate, endingBalance: money(rec.statementEndingBalance), beginningBalance: money(rec.beginningBalance),
      cleared: money(clearedNow), difference: money(difference),
      positive: { count: dep.length, total: money(total(dep)) }, negative: { count: pay.length, total: money(total(pay).abs()) },
      items: work,
    };
  });
}

/** Tick or untick documents. Amounts and dates are read from the ledger here, never from the browser. */
export async function setTicked(actor: Actor, recId: string, documentIds: string[], ticked: boolean) {
  assertCan(actor, "banking.reconcile");
  const ids = z.array(z.uuid()).max(2000).parse(documentIds);
  return withCompany(actor.companyId, async (tx) => {
    const rec = await loadRec(tx, actor, recId);
    if (rec.status !== "IN_PROGRESS") throw validation("This reconciliation is finished. Undo it to change it.");
    if (!ticked) {
      await tx.reconciliationItem.deleteMany({ where: { companyId: actor.companyId, reconciliationId: rec.id, documentId: { in: ids } } });
      return { changed: ids.length };
    }
    const items = await netItemsForAccount(tx, actor.companyId, rec.accountId, { documentIds: ids, upTo: toISODate(rec.statementDate) });
    const have = new Set((await tx.reconciliationItem.findMany({ where: { companyId: actor.companyId, reconciliationId: rec.id, documentId: { in: ids } }, select: { documentId: true } })).map((x) => x.documentId));
    const fresh = items.filter((i) => !have.has(i.documentId));
    if (items.length !== ids.length) throw validation("One of the selected items is dated after the statement date or no longer affects this account.");
    const elsewhere = await tx.reconciliationItem.findFirst({ where: { companyId: actor.companyId, accountId: rec.accountId, documentId: { in: fresh.map((f) => f.documentId) } }, include: { document: { select: { docNo: true } } } });
    if (elsewhere) throw validation(`${elsewhere.document.docNo} is already part of another reconciliation.`);
    await tx.reconciliationItem.createMany({
      data: fresh.map((i) => ({ companyId: actor.companyId, reconciliationId: rec.id, accountId: rec.accountId, documentId: i.documentId, amount: i.amount, itemDate: parseISODate(i.date) })),
    });
    return { changed: fresh.length };
  });
}

/** Convenience: tick everything that was matched to an imported bank line (dated up to the statement date). */
export async function tickMatched(actor: Actor, recId: string) {
  const ws = await getReconciliation(actor, recId);
  const ids = ws.items.filter((i) => i.matchedToFeed && !i.ticked).map((i) => i.documentId);
  if (ids.length) await setTicked(actor, recId, ids, true);
  return { ticked: ids.length };
}

export async function finishReconciliation(actor: Actor, recId: string) {
  assertCan(actor, "banking.reconcile");
  return withCompany(actor.companyId, async (tx) => {
    const rec = await loadRec(tx, actor, recId);
    if (rec.status !== "IN_PROGRESS") throw validation("This reconciliation is already finished.");
    const items = await tx.reconciliationItem.findMany({ where: { companyId: actor.companyId, reconciliationId: rec.id } });
    const cleared = items.reduce((a, t) => a.plus(t.amount), ZERO).times(sign(rec));
    const difference = rec.statementEndingBalance.minus(rec.beginningBalance.plus(cleared));
    if (!difference.isZero()) {
      throw validation(`The difference is ${money(difference)}, not 0.00. Tick the items that appear on the statement, or add the transaction that is missing. A difference is never adjusted automatically.`);
    }
    await tx.reconciliation.update({ where: { id: rec.id }, data: { status: "FINISHED", finishedBy: actor.userId, finishedAt: new Date() } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "reconciliation.finish", entityType: "reconciliation", entityId: rec.id,
      summary: `Finished reconciling ${rec.account.code} ${rec.account.name} to ${toISODate(rec.statementDate)}: ${items.length} item(s), statement balance ${money(rec.statementEndingBalance)}`,
      newValue: { items: items.length, statementDate: toISODate(rec.statementDate), endingBalance: money(rec.statementEndingBalance) },
    });
    return { id: rec.id };
  });
}

export async function cancelReconciliation(actor: Actor, recId: string) {
  assertCan(actor, "banking.reconcile");
  return withCompany(actor.companyId, async (tx) => {
    const rec = await loadRec(tx, actor, recId);
    if (rec.status !== "IN_PROGRESS") throw validation("Only a reconciliation in progress can be cancelled. Use Undo for a finished one.");
    await tx.reconciliation.delete({ where: { id: rec.id } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "reconciliation.cancel", entityType: "reconciliation", entityId: rec.id,
      summary: `Cancelled the reconciliation of ${rec.account.code} ${rec.account.name} to ${toISODate(rec.statementDate)}`,
    });
  });
}

/** Undo the LATEST finished reconciliation of an account. Needs a reason; a closed period also needs the Admin override. */
export async function undoReconciliation(actor: Actor, recId: string, input: { reason: string; closingOverride?: ClosingOverrideInput | null }) {
  assertCan(actor, "banking.reconcile");
  const reason = input.reason?.trim();
  if (!reason) throw validation("Give a reason for undoing the reconciliation.");
  return withCompany(actor.companyId, async (tx) => {
    const rec = await loadRec(tx, actor, recId);
    if (rec.status !== "FINISHED") throw validation("This reconciliation is not finished.");
    const later = await tx.reconciliation.findFirst({
      where: { companyId: actor.companyId, accountId: rec.accountId, status: "FINISHED", OR: [{ statementDate: { gt: rec.statementDate } }, { statementDate: rec.statementDate, finishedAt: { gt: rec.finishedAt! } }] },
    });
    if (later) throw validation(`Undo the later reconciliation (to ${toISODate(later.statementDate)}) first. Reconciliations are undone newest first.`);
    const date = toISODate(rec.statementDate) as ISODate;
    const overrideId = await checkClosingDate(tx, actor, date, input.closingOverride);
    const n = await tx.reconciliationItem.count({ where: { companyId: actor.companyId, reconciliationId: rec.id } });
    await tx.reconciliation.delete({ where: { id: rec.id } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "reconciliation.undo", entityType: "reconciliation", entityId: rec.id,
      summary: `Undid the reconciliation of ${rec.account.code} ${rec.account.name} to ${date} (${n} item(s) released). Reason: ${reason}`,
      oldValue: { statementDate: date, endingBalance: money(rec.statementEndingBalance), items: n, closingOverrideId: overrideId },
    });
  });
}

export async function getReconciliationHome(actor: Actor, accountId: string) {
  assertCan(actor, "banking.view");
  return withCompany(actor.companyId, async (tx) => {
    const account = await loadStatementAccount(tx, actor.companyId, accountId, { allowInactive: true });
    const recs = await tx.reconciliation.findMany({ where: { companyId: actor.companyId, accountId }, orderBy: [{ statementDate: "desc" }, { startedAt: "desc" }], take: 50, include: { _count: { select: { items: true } } } });
    const lastFinished = recs.find((r) => r.status === "FINISHED");
    const book = await bookBalance(tx, actor.companyId, accountId);
    return {
      account: { id: account.id, code: account.code, name: account.name, isCard: account.accountTypeCode === "CREDIT_CARD" },
      bookBalance: money(book.times(statementSign(account.accountTypeCode))),
      inProgressId: recs.find((r) => r.status === "IN_PROGRESS")?.id ?? null,
      latestFinishedId: lastFinished?.id ?? null,
      history: recs.map((r) => ({
        id: r.id, status: r.status, statementDate: toISODate(r.statementDate), endingBalance: money(r.statementEndingBalance), items: r._count.items,
        finishedAt: r.finishedAt ? r.finishedAt.toISOString().slice(0, 10) : null,
      })),
    };
  });
}
