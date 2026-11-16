import { guardBankLocked } from "@/modules/banking/common";
import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, toISODate } from "@/ledger/dates";
import { postTransaction, type ClosingOverrideInput, type PostingLine } from "@/ledger/postTransaction";
import { reverseEntry } from "@/ledger/reverseEntry";
import { nextSequence } from "@/ledger/sequences";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";

/**
 * Manual journal entries (source document type JOURNAL).
 *
 * The document row holds the header; the accounting lives in journal entries
 * written by postTransaction(). Editing never changes a posted entry: it
 * reverses the current entry and posts a new one (A7). Voiding posts a
 * reversal and marks the document VOID. Nothing is ever deleted.
 */

const lineSchema = z.object({
  accountId: z.uuid("Choose an account on every line"),
  debit: z.string().trim().optional(),
  credit: z.string().trim().optional(),
  description: z.string().trim().max(500).optional(),
  customerId: z.uuid().nullish(),
  vendorId: z.uuid().nullish(),
  classId: z.uuid().nullish(),
  locationId: z.uuid().nullish(),
});

const journalSchema = z.object({
  date: z.string(),
  /** Journal number; the next number is used when left blank. */
  docNo: z.string().trim().max(30).optional(),
  memo: z.string().trim().max(1000).optional(),
  lines: z.array(lineSchema).min(2, "A journal needs at least two lines").max(500),
  closingOverride: z.object({ password: z.string(), reason: z.string() }).nullish(),
});
export type JournalInput = z.input<typeof journalSchema>;

function toPostingLines(lines: z.output<typeof lineSchema>[]): PostingLine[] {
  return lines.map((l) => ({
    accountId: l.accountId,
    debit: l.debit || null,
    credit: l.credit || null,
    description: l.description || null,
    customerId: l.customerId ?? null,
    vendorId: l.vendorId ?? null,
    classId: l.classId ?? null,
    locationId: l.locationId ?? null,
  }));
}

async function nextJournalNo(tx: Tx, companyId: string): Promise<string> {
  // Skip numbers the user has already typed in by hand.
  for (;;) {
    const candidate = String(await nextSequence(tx, companyId, "DOC_JOURNAL"));
    const taken = await tx.document.count({ where: { companyId, type: "JOURNAL", docNo: candidate } });
    if (taken === 0) return candidate;
  }
}

/** Compact description of an entry's lines for the audit log. */
async function describeEntry(tx: Tx, entryId: string) {
  const lines = await tx.journalLine.findMany({
    where: { journalEntryId: entryId },
    orderBy: { lineNo: "asc" },
    include: { account: { select: { code: true, name: true } } },
  });
  return lines.map((l) => ({
    account: `${l.account.code} ${l.account.name}`,
    debit: l.debit.toFixed(2),
    credit: l.credit.toFixed(2),
    ...(l.description ? { description: l.description } : {}),
  }));
}

export async function createJournal(actor: Actor, input: JournalInput) {
  assertCan(actor, "journals.manage");
  const parsed = journalSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parsed.data;
  const docDate = parseISODate(data.date, "journal date");
  try {
    return await withCompany(actor.companyId, async (tx) => {
      const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
      const docNo = data.docNo || (await nextJournalNo(tx, actor.companyId));
      const doc = await tx.document.create({
        data: {
          companyId: actor.companyId,
          type: "JOURNAL",
          docNo,
          docDate,
          currency: company.homeCurrency,
          memo: data.memo || null,
          createdBy: actor.userId,
        },
      });
      const entry = await postTransaction(tx, {
        actor,
        source: { type: "JOURNAL", id: doc.id, version: 1 },
        date: data.date,
        memo: data.memo,
        lines: toPostingLines(data.lines),
        closingOverride: data.closingOverride,
      });
      await tx.document.update({ where: { id: doc.id }, data: { currentJournalEntryId: entry.id } });
      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "journal.create",
        entityType: "document",
        entityId: doc.id,
        summary: `Posted journal ${docNo} dated ${data.date} (ledger entry ${entry.entryNo})`,
        newValue: { date: data.date, memo: data.memo || null, lines: await describeEntry(tx, entry.id) },
      });
      return { documentId: doc.id, docNo, entryId: entry.id, entryNo: entry.entryNo };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`Journal number ${data.docNo} is already in use.`);
    throw e;
  }
}

async function loadPostedJournal(tx: Tx, actor: Actor, documentId: string) {
  if (!z.uuid().safeParse(documentId).success) throw notFound("Journal not found.");
  const doc = await tx.document.findFirst({ where: { id: documentId, companyId: actor.companyId, type: "JOURNAL" } });
  if (!doc) throw notFound("Journal not found.");
  if (doc.status === "VOID") throw validation("This journal has been voided and can no longer be changed.");
  if (!doc.currentJournalEntryId) throw new Error(`Journal ${doc.id} has no ledger entry`);
  return { ...doc, currentJournalEntryId: doc.currentJournalEntryId };
}

/** Edit = reverse the current entry + post a new one. The old entry stays in the ledger. */
export async function updateJournal(actor: Actor, documentId: string, input: JournalInput) {
  assertCan(actor, "journals.manage");
  const parsed = journalSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parsed.data;
  const docDate = parseISODate(data.date, "journal date");
  try {
    return await withCompany(actor.companyId, async (tx) => {
      const doc = await loadPostedJournal(tx, actor, documentId);
      await guardBankLocked(tx, actor.companyId, doc, "edit");
      const before = {
        date: toISODate(doc.docDate),
        docNo: doc.docNo,
        memo: doc.memo,
        lines: await describeEntry(tx, doc.currentJournalEntryId),
      };
      const reversal = await reverseEntry(tx, {
        actor,
        entryId: doc.currentJournalEntryId,
        closingOverride: data.closingOverride,
        memo: `Reversal: journal ${doc.docNo} edited`,
      });
      const version = doc.version + 1;
      const entry = await postTransaction(tx, {
        actor,
        source: { type: "JOURNAL", id: doc.id, version },
        date: data.date,
        memo: data.memo,
        lines: toPostingLines(data.lines),
        closingOverride: data.closingOverride,
      });
      const docNo = data.docNo || doc.docNo;
      await tx.document.update({
        where: { id: doc.id },
        data: { docNo, docDate, memo: data.memo || null, version, currentJournalEntryId: entry.id },
      });
      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "journal.update",
        entityType: "document",
        entityId: doc.id,
        summary: `Edited journal ${docNo}: reversed entry by entry ${reversal.entryNo}, posted new entry ${entry.entryNo}`,
        oldValue: before,
        newValue: { date: data.date, docNo, memo: data.memo || null, lines: await describeEntry(tx, entry.id) },
      });
      return { documentId: doc.id, docNo, entryId: entry.id, entryNo: entry.entryNo, version };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`Journal number ${data.docNo} is already in use.`);
    throw e;
  }
}

/** Void = post a reversing entry and mark the document VOID. */
export async function voidJournal(actor: Actor, documentId: string, closingOverride?: ClosingOverrideInput | null) {
  assertCan(actor, "journals.manage");
  return withCompany(actor.companyId, async (tx) => {
    const doc = await loadPostedJournal(tx, actor, documentId);
      await guardBankLocked(tx, actor.companyId, doc, "void");
    const reversal = await reverseEntry(tx, {
      actor,
      entryId: doc.currentJournalEntryId,
      closingOverride,
      memo: `Reversal: journal ${doc.docNo} voided`,
    });
    await tx.document.update({
      where: { id: doc.id },
      data: { status: "VOID", voidedAt: new Date(), voidedBy: actor.userId },
    });
    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "journal.void",
      entityType: "document",
      entityId: doc.id,
      summary: `Voided journal ${doc.docNo} (reversing entry ${reversal.entryNo})`,
      oldValue: { status: "POSTED" },
      newValue: { status: "VOID" },
    });
    return { documentId: doc.id, reversalEntryNo: reversal.entryNo };
  });
}

export async function listJournals(actor: Actor) {
  assertCan(actor, "journals.view");
  return withCompany(actor.companyId, async (tx) => {
    const docs = await tx.document.findMany({
      where: { companyId: actor.companyId, type: "JOURNAL" },
      orderBy: [{ docDate: "desc" }, { createdAt: "desc" }],
      take: 500,
    });
    const entryIds = docs.map((d) => d.currentJournalEntryId).filter((x): x is string => !!x);
    const totals = entryIds.length
      ? await tx.journalLine.groupBy({
          by: ["journalEntryId"],
          where: { companyId: actor.companyId, journalEntryId: { in: entryIds } },
          _sum: { homeDebit: true },
        })
      : [];
    const totalByEntry = new Map(totals.map((t) => [t.journalEntryId, t._sum.homeDebit?.toFixed(2) ?? "0.00"]));
    return docs.map((d) => ({
      id: d.id,
      docNo: d.docNo,
      date: toISODate(d.docDate),
      memo: d.memo,
      status: d.status,
      total: d.currentJournalEntryId ? (totalByEntry.get(d.currentJournalEntryId) ?? "0.00") : "0.00",
    }));
  });
}

/** A journal with its current lines and the full chain of ledger entries (drill-down, A6). */
export async function getJournal(actor: Actor, documentId: string) {
  assertCan(actor, "journals.view");
  if (!z.uuid().safeParse(documentId).success) throw notFound("Journal not found.");
  return withCompany(actor.companyId, async (tx) => {
    const doc = await tx.document.findFirst({ where: { id: documentId, companyId: actor.companyId, type: "JOURNAL" } });
    if (!doc) throw notFound("Journal not found.");
    const entries = await tx.journalEntry.findMany({
      where: { companyId: actor.companyId, sourceId: doc.id },
      orderBy: { entryNo: "asc" },
      include: {
        lines: { orderBy: { lineNo: "asc" }, include: { account: { select: { code: true, name: true } } } },
        reversedBy: { select: { entryNo: true } },
        reverses: { select: { entryNo: true } },
      },
    });
    const current = entries.find((e) => e.id === doc.currentJournalEntryId);
    return {
      id: doc.id,
      docNo: doc.docNo,
      date: toISODate(doc.docDate),
      memo: doc.memo,
      status: doc.status,
      version: doc.version,
      lines: (current?.lines ?? []).map((l) => ({
        accountId: l.accountId,
        account: `${l.account.code} ${l.account.name}`,
        debit: l.debit.isZero() ? "" : l.debit.toFixed(2),
        credit: l.credit.isZero() ? "" : l.credit.toFixed(2),
        description: l.description ?? "",
        customerId: l.customerId,
        vendorId: l.vendorId,
        classId: l.classId,
        locationId: l.locationId,
      })),
      entries: entries.map((e) => ({
        id: e.id,
        entryNo: e.entryNo,
        date: toISODate(e.entryDate),
        version: e.sourceVersion,
        isReversal: e.isReversal,
        reversesEntryNo: e.reverses?.entryNo ?? null,
        reversedByEntryNo: e.reversedBy?.entryNo ?? null,
        postedAt: e.postedAt,
        memo: e.memo,
        lines: e.lines.map((l) => ({
          account: `${l.account.code} ${l.account.name}`,
          debit: l.homeDebit.toFixed(2),
          credit: l.homeCredit.toFixed(2),
          description: l.description,
        })),
      })),
    };
  });
}
