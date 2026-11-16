import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, toISODate } from "@/ledger/dates";
import { Decimal, parseAmount, sum } from "@/ledger/money";
import { postTransaction, type ClosingOverrideInput, type PostingLine } from "@/ledger/postTransaction";
import { reverseEntry } from "@/ledger/reverseEntry";
import { nextDocNo } from "@/ledger/sequences";
import { writeAudit } from "@/modules/audit/service";
import { firstIssue } from "@/modules/auth/service";
import { DOC_LABEL, entryHistory, loadDocument } from "@/modules/sales/common";
import {
  assertNotReconciled,
  closingOverrideSchema,
  isoDate,
  loadStatementAccount,
  money,
  optionalText,
  releaseBankMatches,
  systemAccountId,
} from "./common";

/**
 * Bank Deposit — moves money out of Undeposited Funds (and/or other sources) into a bank account.
 *
 *   Dr Bank (total)
 *   Cr Undeposited Funds   one line per payment / sales receipt deposited
 *   Cr other account       one line per "other funds" line (interest, owner's capital, …)
 *
 * No income is recognised here: payments and receipts were recognised when received.
 * Edit = reverse + repost; void = reverse and release the payments back to Undeposited Funds.
 */

const depositSchema = z.object({
  accountId: z.uuid("Choose the bank account the money was deposited to"),
  date: z.string(),
  docNo: z.string().trim().max(30).optional(),
  referenceNo: optionalText(60),
  memo: optionalText(1000),
  /** Payments / sales receipts in Undeposited Funds. */
  documentIds: z.array(z.uuid()).max(500).default([]),
  otherLines: z
    .array(z.object({ accountId: z.uuid("Choose an account on every line"), description: z.string().trim().max(1000).optional(), amount: z.string().trim() }))
    .max(200)
    .default([]),
  closingOverride: closingOverrideSchema,
});
export type DepositInput = z.input<typeof depositSchema>;
export type Parsed = z.output<typeof depositSchema>;

export function parseDepositInput(input: DepositInput): Parsed {
  const p = depositSchema.safeParse(input);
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

/** Payments and sales receipts waiting in Undeposited Funds (optionally including those of one deposit). */
export async function undepositedWhere(tx: Tx, companyId: string, ownDepositId?: string) {
  const uf = await systemAccountId(tx, companyId, "UNDEPOSITED_FUNDS");
  const docs = await tx.document.findMany({
    where: {
      companyId, type: { in: ["PAYMENT", "SALES_RECEIPT"] }, status: "POSTED", depositAccountId: uf,
    },
    include: { customer: { select: { name: true } } },
    orderBy: [{ docDate: "asc" }, { docNo: "asc" }],
  });
  const taken = await tx.depositItem.findMany({
    where: { companyId, sourceDocumentId: { in: docs.map((d) => d.id) } },
    select: { sourceDocumentId: true, depositId: true },
  });
  const takenElsewhere = new Set(taken.filter((t) => t.depositId !== ownDepositId).map((t) => t.sourceDocumentId));
  return docs.filter((d) => !takenElsewhere.has(d.id));
}

export async function listUndepositedFunds(actor: Actor, ownDepositId?: string) {
  assertCan(actor, "banking.view");
  return withCompany(actor.companyId, async (tx) => {
    const docs = await undepositedWhere(tx, actor.companyId, ownDepositId);
    return docs.map((d) => ({
      id: d.id, type: d.type, typeLabel: DOC_LABEL[d.type], docNo: d.docNo, date: toISODate(d.docDate),
      party: d.customer?.name ?? null, method: d.paymentMethod, referenceNo: d.referenceNo, amount: money(d.total.minus(d.withholdingTotal)),
    }));
  });
}

interface Resolved {
  date: string;
  account: { id: string; name: string };
  items: { doc: Awaited<ReturnType<typeof undepositedWhere>>[number]; amount: Decimal }[];
  other: { accountId: string; description: string | null; amount: Decimal }[];
  total: Decimal;
}

async function resolve(tx: Tx, actor: Actor, data: Parsed, ownDepositId?: string): Promise<Resolved> {
  const date = isoDate(data.date, "deposit date");
  const account = await loadStatementAccount(tx, actor.companyId, data.accountId);
  if (account.accountTypeCode !== "BANK") throw validation("Choose a bank account to deposit into.");

  if (new Set(data.documentIds).size !== data.documentIds.length) throw validation("The same payment is listed twice.");
  const available = await undepositedWhere(tx, actor.companyId, ownDepositId);
  const items = data.documentIds.map((id) => {
    const doc = available.find((d) => d.id === id);
    if (!doc) throw validation("A selected payment is not in Undeposited Funds (it may already be deposited, or it is void).");
    if (toISODate(doc.docDate) > date) {
      throw validation(`${DOC_LABEL[doc.type]} ${doc.docNo} is dated after the deposit date.`);
    }
    // What reached Undeposited Funds: the payment less any VDS / AIT the customer deducted.
    return { doc, amount: doc.total.minus(doc.withholdingTotal) };
  });

  const otherAccounts = data.otherLines.length
    ? await tx.account.findMany({ where: { companyId: actor.companyId, id: { in: data.otherLines.map((l) => l.accountId) } } })
    : [];
  const other = data.otherLines.map((l, i) => {
    const n = `Line ${i + 1}`;
    const a = otherAccounts.find((x) => x.id === l.accountId);
    if (!a) throw validation(`${n}: account not found.`);
    if (!a.isActive) throw validation(`${n}: account ${a.code} ${a.name} is inactive.`);
    if (a.accountTypeCode === "ACCOUNTS_RECEIVABLE" || a.accountTypeCode === "ACCOUNTS_PAYABLE") {
      throw validation(`${n}: record customer payments with Receive payment and vendor refunds with a vendor credit, not on a deposit line.`);
    }
    if (a.systemRole === "UNDEPOSITED_FUNDS") throw validation(`${n}: choose the payments to deposit instead of the Undeposited Funds account.`);
    if (a.id === account.id) throw validation(`${n}: a deposit line cannot use the account being deposited to.`);
    const amount = parseAmount(l.amount, { maxDecimals: 2, label: `${n} amount` });
    if (amount.isZero()) throw validation(`${n}: enter an amount.`);
    return { accountId: a.id, description: l.description?.trim() || null, amount };
  });

  const total = sum([...items.map((i) => i.amount), ...other.map((o) => o.amount)]);
  if (!total.greaterThan(0)) throw validation("Choose payments to deposit or add a line.");
  return { date, account: { id: account.id, name: account.name }, items, other, total };
}

async function postDeposit(
  tx: Tx, actor: Actor, doc: { id: string; docNo: string }, r: Resolved, version: number,
  closingOverride: ClosingOverrideInput | null | undefined,
) {
  const uf = r.items.length ? await systemAccountId(tx, actor.companyId, "UNDEPOSITED_FUNDS") : null;
  const lines: PostingLine[] = [
    { accountId: r.account.id, debit: r.total },
    ...r.items.map((i) => ({
      accountId: uf!, credit: i.amount,
      description: `${DOC_LABEL[i.doc.type]} ${i.doc.docNo}${i.doc.customer ? ` – ${i.doc.customer.name}` : ""}`,
    })),
    ...r.other.map((o) => ({ accountId: o.accountId, credit: o.amount, description: o.description })),
  ];
  return postTransaction(tx, {
    actor, source: { type: "BANK_DEPOSIT", id: doc.id, version }, date: r.date,
    memo: `Bank deposit ${doc.docNo} – ${r.account.name}`, lines, closingOverride,
  });
}

async function writeDepositRows(tx: Tx, companyId: string, depositId: string, r: Resolved) {
  await tx.depositItem.deleteMany({ where: { companyId, depositId } });
  await tx.documentLine.deleteMany({ where: { companyId, documentId: depositId } });
  for (const i of r.items) {
    await tx.depositItem.create({ data: { companyId, depositId, sourceDocumentId: i.doc.id, amount: i.amount } });
  }
  if (r.other.length) {
    await tx.documentLine.createMany({
      data: r.other.map((o, idx) => ({
        companyId, documentId: depositId, lineNo: idx + 1, itemId: null, accountId: o.accountId,
        description: o.description, quantity: 1, unitPrice: o.amount, amount: o.amount,
      })),
    });
  }
}

const snapshot = (r: Resolved, docNo: string) => ({
  docNo, date: r.date, account: r.account.name, total: money(r.total),
  payments: r.items.map((i) => `${DOC_LABEL[i.doc.type]} ${i.doc.docNo}: ${money(i.amount)}`),
  otherLines: r.other.map((o) => ({ accountId: o.accountId, amount: money(o.amount) })),
});

/** Create and post a deposit inside an open company transaction (used by the bank feed too). */
export async function createDepositTx(tx: Tx, actor: Actor, data: Parsed) {
  const r = await resolve(tx, actor, data);
  const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
  const docNo = data.docNo || (await nextDocNo(tx, actor.companyId, "BANK_DEPOSIT"));
  const doc = await tx.document.create({
    data: {
      companyId: actor.companyId, type: "BANK_DEPOSIT", docNo, docDate: parseISODate(r.date), status: "POSTED",
      currency: company.homeCurrency, depositAccountId: r.account.id, referenceNo: data.referenceNo, memo: data.memo,
      total: r.total, balance: 0, createdBy: actor.userId,
    },
  });
  const entry = await postDeposit(tx, actor, { id: doc.id, docNo }, r, 1, data.closingOverride);
  await tx.document.update({ where: { id: doc.id }, data: { currentJournalEntryId: entry.id } });
  await writeDepositRows(tx, actor.companyId, doc.id, r);
  await writeAudit(tx, {
    companyId: actor.companyId, userId: actor.userId, action: "deposit.create", entityType: "document", entityId: doc.id,
    summary: `Created bank deposit ${docNo} of ${money(r.total)} into ${r.account.name} (ledger entry ${entry.entryNo})`,
    newValue: snapshot(r, docNo),
  });
  return { documentId: doc.id, docNo, entryNo: entry.entryNo, total: money(r.total) };
}

export async function createDeposit(actor: Actor, input: DepositInput) {
  assertCan(actor, "banking.manage");
  const data = parseDepositInput(input);
  return withDocNoConflict(data.docNo, () => withCompany(actor.companyId, (tx) => createDepositTx(tx, actor, data)));
}

export async function updateDeposit(actor: Actor, id: string, input: DepositInput) {
  assertCan(actor, "banking.manage");
  const data = parseDepositInput(input);
  return withDocNoConflict(data.docNo, () =>
    withCompany(actor.companyId, async (tx) => {
      const doc = await loadDocument(tx, actor, id, ["BANK_DEPOSIT"]);
      if (doc.status === "VOID") throw validation("This deposit has been voided and can no longer be changed.");
      await assertNotReconciled(tx, actor.companyId, id, `Deposit ${doc.docNo}`);
      const r = await resolve(tx, actor, data, id);
      const oldItems = await tx.depositItem.findMany({ where: { companyId: actor.companyId, depositId: id }, include: { source: { select: { docNo: true, type: true } } } });
      const before = { date: toISODate(doc.docDate), total: money(doc.total), payments: oldItems.map((i) => `${DOC_LABEL[i.source.type]} ${i.source.docNo}`) };
      const reversal = await reverseEntry(tx, {
        actor, entryId: doc.currentJournalEntryId!, closingOverride: data.closingOverride,
        memo: `Reversal: bank deposit ${doc.docNo} edited`,
      });
      const version = doc.version + 1;
      const docNo = data.docNo || doc.docNo;
      await tx.document.update({
        where: { id },
        data: { docNo, docDate: parseISODate(r.date), depositAccountId: r.account.id, referenceNo: data.referenceNo, memo: data.memo, total: r.total, version },
      });
      await writeDepositRows(tx, actor.companyId, id, r);
      const entry = await postDeposit(tx, actor, { id, docNo }, r, version, data.closingOverride);
      await tx.document.update({ where: { id }, data: { currentJournalEntryId: entry.id } });
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "deposit.update", entityType: "document", entityId: id,
        summary: `Edited bank deposit ${docNo}: reversed by entry ${reversal.entryNo}, new entry ${entry.entryNo}`,
        oldValue: before, newValue: snapshot(r, docNo),
      });
      return { documentId: id, docNo, entryNo: entry.entryNo, version };
    }),
  );
}

export async function voidDeposit(actor: Actor, id: string, closingOverride?: ClosingOverrideInput | null) {
  assertCan(actor, "banking.manage");
  return withCompany(actor.companyId, async (tx) => {
    const doc = await loadDocument(tx, actor, id, ["BANK_DEPOSIT"]);
    if (doc.status === "VOID") throw validation("This deposit has already been voided.");
    await assertNotReconciled(tx, actor.companyId, id, `Deposit ${doc.docNo}`);
    const items = await tx.depositItem.findMany({ where: { companyId: actor.companyId, depositId: id }, include: { source: { select: { docNo: true, type: true } } } });
    await tx.depositItem.deleteMany({ where: { companyId: actor.companyId, depositId: id } });
    const reversal = await reverseEntry(tx, { actor, entryId: doc.currentJournalEntryId!, closingOverride, memo: `Reversal: bank deposit ${doc.docNo} voided` });
    await tx.document.update({ where: { id }, data: { status: "VOID", voidedAt: new Date(), voidedBy: actor.userId } });
    await releaseBankMatches(tx, actor.companyId, id);
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "deposit.void", entityType: "document", entityId: id,
      summary: `Voided bank deposit ${doc.docNo} (reversing entry ${reversal.entryNo})${items.length ? `; ${items.length} payment(s) are back in Undeposited Funds` : ""}`,
      oldValue: { status: "POSTED", payments: items.map((i) => `${DOC_LABEL[i.source.type]} ${i.source.docNo}`) },
      newValue: { status: "VOID" },
    });
    return { documentId: id, reversalEntryNo: reversal.entryNo };
  });
}

export async function getDeposit(actor: Actor, id: string) {
  assertCan(actor, "banking.view");
  if (!z.uuid().safeParse(id).success) throw validation("Deposit not found.");
  return withCompany(actor.companyId, async (tx) => {
    const d = await loadDocument(tx, actor, id, ["BANK_DEPOSIT"]);
    const [account, items, lines, entries] = await Promise.all([
      tx.account.findFirst({ where: { id: d.depositAccountId!, companyId: actor.companyId }, select: { code: true, name: true } }),
      tx.depositItem.findMany({
        where: { companyId: actor.companyId, depositId: id },
        include: { source: { include: { customer: { select: { name: true } } } } },
      }),
      tx.documentLine.findMany({ where: { companyId: actor.companyId, documentId: id }, orderBy: { lineNo: "asc" }, include: { account: { select: { code: true, name: true } } } }),
      entryHistory(tx, actor.companyId, id),
    ]);
    const reconciled = (await tx.reconciliationItem.count({ where: { companyId: actor.companyId, documentId: id } })) > 0;
    return {
      id: d.id, docNo: d.docNo, date: toISODate(d.docDate), status: d.status, total: money(d.total),
      referenceNo: d.referenceNo, memo: d.memo, accountId: d.depositAccountId!, account: account ? `${account.code} ${account.name}` : "",
      reconciled,
      payments: items.map((i) => ({
        id: i.sourceDocumentId, label: `${DOC_LABEL[i.source.type]} ${i.source.docNo}`, party: i.source.customer?.name ?? null,
        date: toISODate(i.source.docDate), amount: money(i.amount),
      })),
      otherLines: lines.map((l) => ({ accountId: l.accountId, account: `${l.account.code} ${l.account.name}`, description: l.description, amount: money(l.amount) })),
      entries,
    };
  });
}
