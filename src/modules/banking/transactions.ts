import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { toISODate, type ISODate } from "@/ledger/dates";
import { Decimal, parseAmount, sum } from "@/ledger/money";
import { writeAudit } from "@/modules/audit/service";
import { firstIssue } from "@/modules/auth/service";
import { createPurchaseDocumentTx, parsePurchaseDocInput, voidPurchaseDocument } from "@/modules/purchases/documents";
import { DOC_LABEL } from "@/modules/sales/common";
import { assertNotReconciled, closingOverrideSchema, loadStatementAccount, money, netItemsForAccount } from "./common";
import { createDepositTx, voidDeposit, parseDepositInput } from "./deposits";
import { allocateSplit } from "./rule-engine";
import { suggestForLines, type Candidate } from "./matching";
import { createTransferTx, parseTransferInput, voidTransfer } from "./transfers";

export type FeedTab = "review" | "done" | "excluded";

export interface FeedRow {
  id: string;
  date: string;
  description: string;
  reference: string | null;
  /** Debit-positive: money in = +, money out = −. */
  amount: string;
  status: "PENDING" | "MATCHED" | "ADDED" | "EXCLUDED";
  excludedReason: string | null;
  /** For review: best matches. */
  suggestions: Candidate[];
  /** The rule that suggested a category, with what it would add. */
  suggestedRule: {
    id: string; name: string; action: "EXPENSE" | "DEPOSIT" | "TRANSFER"; autoAdd: boolean; vendorId: string | null;
    transferAccountId: string | null; memo: string | null; lines: { accountId: string; description: string | null; amount: string }[];
  } | null;
  /** MATCHED / ADDED: the linked document. */
  document: { id: string; type: string; label: string; amount: string; differs: boolean } | null;
}

/** The bank feed of one account, by tab: For review / Categorised and matched / Excluded. */
export async function listBankTransactions(actor: Actor, accountId: string, tab: FeedTab) {
  assertCan(actor, "banking.view");
  return withCompany(actor.companyId, async (tx) => {
    const account = await loadStatementAccount(tx, actor.companyId, accountId, { allowInactive: true });
    const status = tab === "review" ? ["PENDING" as const] : tab === "done" ? ["MATCHED" as const, "ADDED" as const] : ["EXCLUDED" as const];
    const [rows, counts] = await Promise.all([
      tx.bankTransaction.findMany({
        where: { companyId: actor.companyId, accountId, status: { in: status } },
        orderBy: [{ txnDate: "desc" }, { externalId: "asc" }],
        take: 1000,
        include: { suggestedRule: { include: { lines: { orderBy: { lineNo: "asc" } } } } },
      }),
      tx.bankTransaction.groupBy({ by: ["status"], where: { companyId: actor.companyId, accountId }, _count: true }),
    ]);
    const n = (...s: string[]) => counts.filter((c) => s.includes(c.status)).reduce((a, c) => a + c._count, 0);

    const suggestions =
      tab === "review"
        ? await suggestForLines(tx, actor.companyId, accountId, rows.map((r) => ({
            id: r.id, date: toISODate(r.txnDate), description: r.description, reference: r.reference, amount: r.amount,
          })))
        : new Map<string, Candidate[]>();

    const docIds = rows.map((r) => r.matchedDocumentId).filter((x): x is string => !!x);
    const docs = docIds.length ? await tx.document.findMany({ where: { companyId: actor.companyId, id: { in: docIds } }, select: { id: true, type: true, docNo: true } }) : [];
    const net = docIds.length ? await netItemsForAccount(tx, actor.companyId, accountId, { documentIds: docIds }) : [];

    return {
      account: { id: account.id, code: account.code, name: account.name, type: account.accountTypeCode },
      counts: { review: n("PENDING"), done: n("MATCHED", "ADDED"), excluded: n("EXCLUDED") },
      rows: rows.map<FeedRow>((r) => {
        const d = docs.find((x) => x.id === r.matchedDocumentId);
        const item = net.find((x) => x.documentId === r.matchedDocumentId);
        return {
          id: r.id, date: toISODate(r.txnDate), description: r.description, reference: r.reference,
          amount: money(r.amount), status: r.status, excludedReason: r.excludedReason,
          suggestions: suggestions.get(r.id) ?? [],
          suggestedRule: r.suggestedRule
            ? {
                id: r.suggestedRule.id, name: r.suggestedRule.name, action: r.suggestedRule.action, autoAdd: r.suggestedRule.autoAdd,
                vendorId: r.suggestedRule.vendorId, transferAccountId: r.suggestedRule.transferAccountId, memo: r.suggestedRule.memo,
                lines: (() => {
                  const shares = allocateSplit(r.amount.abs(), r.suggestedRule.lines.map((l) => l.percent));
                  return r.suggestedRule.lines.map((l, i) => ({ accountId: l.accountId, description: l.description, amount: shares[i].toFixed(2) }));
                })(),
              }
            : null,
          document: d
            ? { id: d.id, type: d.type, label: `${DOC_LABEL[d.type] ?? d.type} ${d.docNo}`, amount: item ? money(item.amount) : "0.00", differs: !item || !item.amount.equals(r.amount) }
            : null,
        };
      }),
    };
  });
}

// ───────────────────────── Resolving a line ─────────────────────────

async function loadPending(tx: Tx, actor: Actor, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound("Bank transaction not found.");
  const t = await tx.bankTransaction.findFirst({ where: { id, companyId: actor.companyId }, include: { account: { select: { name: true, accountTypeCode: true } } } });
  if (!t) throw notFound("Bank transaction not found.");
  return t;
}

/** Claim a PENDING line so two people cannot resolve it twice. */
async function claim(tx: Tx, actor: Actor, id: string, to: "MATCHED" | "ADDED" | "EXCLUDED") {
  const r = await tx.bankTransaction.updateMany({
    where: { id, companyId: actor.companyId, status: "PENDING" },
    data: { status: to, resolvedBy: actor.userId, resolvedAt: new Date() },
  });
  if (r.count !== 1) throw conflict("This bank transaction has already been matched, added or excluded. Refresh the page.");
}

const describeTxn = (t: { txnDate: Date; description: string; amount: Decimal }) => `${toISODate(t.txnDate)} ${t.description} (${money(t.amount)})`;

/** Link a bank line to an existing ledger transaction whose effect on the account is exactly the same amount. */
export async function confirmMatch(actor: Actor, input: { bankTransactionId: string; documentId: string }) {
  assertCan(actor, "banking.manage");
  if (!z.uuid().safeParse(input.documentId).success) throw validation("Choose a transaction to match.");
  return withCompany(actor.companyId, async (tx) => {
    const t = await loadPending(tx, actor, input.bankTransactionId);
    if (t.status !== "PENDING") throw conflict("This bank transaction has already been matched, added or excluded. Refresh the page.");
    const [item] = await netItemsForAccount(tx, actor.companyId, t.accountId, { documentIds: [input.documentId] });
    if (!item) throw validation("That transaction has no effect on this account (it may be void).");
    if (!item.amount.equals(t.amount)) {
      throw validation(`The amounts differ: the bank line is ${money(t.amount)} and ${DOC_LABEL[item.type] ?? item.type} ${item.docNo} is ${money(item.amount)} on this account. Edit the transaction first, or add the bank line as a new one.`);
    }
    const taken = await tx.bankTransaction.findFirst({ where: { companyId: actor.companyId, accountId: t.accountId, matchedDocumentId: input.documentId } });
    if (taken) throw validation(`${DOC_LABEL[item.type] ?? item.type} ${item.docNo} is already matched to another bank line.`);
    await claim(tx, actor, t.id, "MATCHED");
    await tx.bankTransaction.update({ where: { id: t.id }, data: { matchedDocumentId: item.documentId } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "bank.match", entityType: "bank_transaction", entityId: t.id,
      summary: `Matched bank line ${describeTxn(t)} to ${DOC_LABEL[item.type] ?? item.type} ${item.docNo}`,
      newValue: { documentId: item.documentId },
    });
    return { documentId: item.documentId };
  });
}

/** Undo a match. A line that created its own document must have that document voided instead. */
export async function unmatch(actor: Actor, bankTransactionId: string) {
  assertCan(actor, "banking.manage");
  return withCompany(actor.companyId, async (tx) => {
    const t = await loadPending(tx, actor, bankTransactionId);
    if (t.status !== "MATCHED") throw validation(t.status === "ADDED" ? "This line created its own transaction. Use Undo to void that transaction." : "This line is not matched.");
    await tx.bankTransaction.update({ where: { id: t.id }, data: { status: "PENDING", matchedDocumentId: null, appliedRuleId: null, resolvedBy: null, resolvedAt: null } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "bank.unmatch", entityType: "bank_transaction", entityId: t.id,
      summary: `Removed the match of bank line ${describeTxn(t)}`, oldValue: { documentId: t.matchedDocumentId },
    });
  });
}

/** Undo "added from the feed": voids the document it created, which returns the line to review. */
export async function undoAdded(actor: Actor, bankTransactionId: string, closingOverride?: z.input<typeof closingOverrideSchema>) {
  assertCan(actor, "banking.manage");
  const info = await withCompany(actor.companyId, async (tx) => {
    const t = await loadPending(tx, actor, bankTransactionId);
    if (t.status !== "ADDED" || !t.matchedDocumentId) throw validation("This line did not create a transaction.");
    const d = await tx.document.findFirstOrThrow({ where: { id: t.matchedDocumentId, companyId: actor.companyId } });
    await assertNotReconciled(tx, actor.companyId, d.id, `${DOC_LABEL[d.type] ?? d.type} ${d.docNo}`);
    return { docId: d.id, type: d.type };
  });
  // Voiding goes through the normal void service; it releases the bank line (see guardBankLocked).
  if (info.type === "EXPENSE") await voidPurchaseDocument(actor, "EXPENSE", info.docId, closingOverride);
  else if (info.type === "BANK_DEPOSIT") await voidDeposit(actor, info.docId, closingOverride);
  else if (info.type === "TRANSFER") await voidTransfer(actor, info.docId, closingOverride);
  else throw validation("This transaction cannot be undone from the bank feed.");
}

export async function excludeTransaction(actor: Actor, bankTransactionId: string, reason?: string) {
  assertCan(actor, "banking.manage");
  return withCompany(actor.companyId, async (tx) => {
    const t = await loadPending(tx, actor, bankTransactionId);
    await claim(tx, actor, t.id, "EXCLUDED");
    await tx.bankTransaction.update({ where: { id: t.id }, data: { excludedReason: reason?.trim().slice(0, 300) || null } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "bank.exclude", entityType: "bank_transaction", entityId: t.id,
      summary: `Excluded bank line ${describeTxn(t)}${reason?.trim() ? `: ${reason.trim()}` : ""}`,
    });
  });
}

export async function restoreExcluded(actor: Actor, bankTransactionId: string) {
  assertCan(actor, "banking.manage");
  return withCompany(actor.companyId, async (tx) => {
    const t = await loadPending(tx, actor, bankTransactionId);
    if (t.status !== "EXCLUDED") throw validation("This line is not excluded.");
    await tx.bankTransaction.update({ where: { id: t.id }, data: { status: "PENDING", excludedReason: null, resolvedBy: null, resolvedAt: null } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "bank.restore", entityType: "bank_transaction", entityId: t.id,
      summary: `Returned bank line ${describeTxn(t)} to review`,
    });
  });
}

// ───────────────────────── Adding from the feed ─────────────────────────

const lineSchema = z.object({ accountId: z.uuid("Choose an account on every line"), description: z.string().trim().max(1000).optional(), amount: z.string().trim() });

const addExpenseSchema = z.object({
  bankTransactionId: z.uuid(),
  vendorId: z.uuid().nullish(),
  lines: z.array(lineSchema).min(1, "Add at least one line").max(200),
  memo: z.string().trim().max(1000).optional(),
  closingOverride: closingOverrideSchema,
});
export type AddExpenseInput = z.input<typeof addExpenseSchema>;

const addDepositSchema = z.object({
  bankTransactionId: z.uuid(),
  documentIds: z.array(z.uuid()).max(500).default([]),
  otherLines: z.array(lineSchema).max(200).default([]),
  memo: z.string().trim().max(1000).optional(),
  closingOverride: closingOverrideSchema,
});
export type AddDepositInput = z.input<typeof addDepositSchema>;

const addTransferSchema = z.object({
  bankTransactionId: z.uuid(),
  otherAccountId: z.uuid("Choose the other account"),
  memo: z.string().trim().max(1000).optional(),
  closingOverride: closingOverrideSchema,
});
export type AddTransferInput = z.input<typeof addTransferSchema>;

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const p = schema.safeParse(input);
  if (!p.success) throw validation(firstIssue(p.error));
  return p.data;
}

async function finishAdd(tx: Tx, actor: Actor, t: { id: string; txnDate: Date; description: string; amount: Decimal }, documentId: string, label: string, ruleId?: string | null) {
  await tx.bankTransaction.update({ where: { id: t.id }, data: { matchedDocumentId: documentId, appliedRuleId: ruleId ?? null } });
  await writeAudit(tx, {
    companyId: actor.companyId, userId: actor.userId, action: "bank.add", entityType: "bank_transaction", entityId: t.id,
    summary: `Added bank line ${describeTxn(t)} as ${label}`, newValue: { documentId, ruleId: ruleId ?? null },
  });
}

/** The lines must add up to the bank line exactly (the feed never creates a different amount). */
function assertLinesEqual(lines: { amount: string }[], target: Decimal) {
  const total = sum(lines.map((l) => parseAmount(l.amount, { maxDecimals: 2, label: "Line amount" })));
  if (!total.equals(target)) throw validation(`The lines add up to ${money(total)} but the bank line is ${money(target)}.`);
}

/** Money out of a bank or credit card account → an Expense in the books. */
export async function addExpenseFromTxnTx(tx: Tx, actor: Actor, input: AddExpenseInput, ruleId?: string | null) {
  const data = parse(addExpenseSchema, input);
  const t = await loadPending(tx, actor, data.bankTransactionId);
  if (!t.amount.isNegative()) throw validation("An expense is money going out. For money coming in, add a deposit or a transfer.");
  assertLinesEqual(data.lines, t.amount.abs());
  await claim(tx, actor, t.id, "ADDED");
  const doc = await createPurchaseDocumentTx(tx, actor, "EXPENSE", parsePurchaseDocInput({
    vendorId: data.vendorId ?? null, date: toISODate(t.txnDate), paymentAccountId: t.accountId, referenceNo: t.reference,
    memo: data.memo ?? t.description, lines: data.lines, closingOverride: data.closingOverride ?? null,
  }));
  await finishAdd(tx, actor, t, doc.documentId, `expense ${doc.docNo}`, ruleId);
  return doc;
}
export async function addExpenseFromTxn(actor: Actor, input: AddExpenseInput) {
  assertCan(actor, "banking.manage");
  assertCan(actor, "purchases.manage");
  return withCompany(actor.companyId, (tx) => addExpenseFromTxnTx(tx, actor, input));
}

/** Money into a bank account → a Bank Deposit (other funds and / or payments waiting in Undeposited Funds). */
export async function addDepositFromTxnTx(tx: Tx, actor: Actor, input: AddDepositInput, ruleId?: string | null) {
  const data = parse(addDepositSchema, input);
  const t = await loadPending(tx, actor, data.bankTransactionId);
  if (t.account.accountTypeCode !== "BANK") throw validation("A deposit goes into a bank account. For a credit card, record the payment as a transfer from your bank.");
  if (!t.amount.isPositive()) throw validation("A deposit is money coming in. For money going out, add an expense or a transfer.");
  await claim(tx, actor, t.id, "ADDED");
  const dep = parseDepositInput({
    accountId: t.accountId, date: toISODate(t.txnDate), referenceNo: t.reference, memo: data.memo ?? t.description,
    documentIds: data.documentIds, otherLines: data.otherLines, closingOverride: data.closingOverride,
  });
  const doc = await createDepositTx(tx, actor, dep);
  if (!new Decimal(doc.total).equals(t.amount)) {
    throw validation(`The deposit adds up to ${doc.total} but the bank line is ${money(t.amount)}. Adjust the payments or lines.`);
  }
  await finishAdd(tx, actor, t, doc.documentId, `bank deposit ${doc.docNo}`, ruleId);
  return doc;
}
export async function addDepositFromTxn(actor: Actor, input: AddDepositInput) {
  assertCan(actor, "banking.manage");
  return withCompany(actor.companyId, (tx) => addDepositFromTxnTx(tx, actor, input));
}

/** A line that is really a move between your own accounts → a Transfer. */
export async function addTransferFromTxnTx(tx: Tx, actor: Actor, input: AddTransferInput, ruleId?: string | null) {
  const data = parse(addTransferSchema, input);
  const t = await loadPending(tx, actor, data.bankTransactionId);
  await claim(tx, actor, t.id, "ADDED");
  const incoming = t.amount.isPositive();
  const doc = await createTransferTx(tx, actor, parseTransferInput({
    fromAccountId: incoming ? data.otherAccountId : t.accountId,
    toAccountId: incoming ? t.accountId : data.otherAccountId,
    date: toISODate(t.txnDate), amount: t.amount.abs().toFixed(2), referenceNo: t.reference, memo: data.memo ?? t.description,
    closingOverride: data.closingOverride,
  }));
  await finishAdd(tx, actor, t, doc.documentId, `transfer ${doc.docNo}`, ruleId);
  return doc;
}
export async function addTransferFromTxn(actor: Actor, input: AddTransferInput) {
  assertCan(actor, "banking.manage");
  return withCompany(actor.companyId, (tx) => addTransferFromTxnTx(tx, actor, input));
}

export type { ISODate };
