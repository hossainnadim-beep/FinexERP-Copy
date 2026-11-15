import { z } from "zod";
import { withCompany } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { assertLedgerIntegrity } from "@/ledger/integrity";
import { toISODate } from "@/ledger/dates";
import { Decimal, ZERO } from "@/ledger/money";
import { bookBalance, money, netItemsForAccount, statementSign } from "@/modules/banking/common";
import { DOC_LABEL } from "@/modules/sales/common";

export interface ReconRow { date: string; label: string; party: string | null; referenceNo: string | null; amount: string }

/**
 * Reconciliation report (as in QBO): summary, cleared detail, and what is uncleared AS AT the statement date.
 * Accrual-independent: a bank register view. Amounts are in statement sign. Blocked if the ledger does not tie.
 */
export async function getReconciliationReport(actor: Actor, id: string) {
  assertCan(actor, "reports.view");
  if (!z.uuid().safeParse(id).success) throw notFound("Reconciliation not found.");
  return withCompany(actor.companyId, async (tx) => {
    const rec = await tx.reconciliation.findFirst({ where: { id, companyId: actor.companyId }, include: { account: true, items: { include: { document: { select: { docNo: true, type: true, customer: { select: { name: true } }, vendor: { select: { name: true } }, referenceNo: true } } } } } });
    if (!rec) throw notFound("Reconciliation not found.");
    const statementDate = toISODate(rec.statementDate);
    await assertLedgerIntegrity(tx, actor.companyId, statementDate);
    const sg = statementSign(rec.account.accountTypeCode);
    const row = (docNo: string, type: string, date: string, amountDebit: Decimal, party: string | null, ref: string | null): ReconRow => ({
      date, label: `${DOC_LABEL[type] ?? type} ${docNo}`, party, referenceNo: ref, amount: money(amountDebit.times(sg)),
    });
    const cleared = rec.items
      .map((i) => row(i.document.docNo, i.document.type, toISODate(i.itemDate), i.amount, i.document.customer?.name ?? i.document.vendor?.name ?? null, i.document.referenceNo))
      .sort((a, b) => a.date.localeCompare(b.date));

    // Uncleared as at the statement date: everything in the ledger up to that date not reconciled in this or an earlier finished reconciliation.
    const earlier = await tx.reconciliationItem.findMany({
      where: { companyId: actor.companyId, accountId: rec.accountId, reconciliation: { status: "FINISHED", OR: [{ statementDate: { lt: rec.statementDate } }, { id: rec.id }] } },
      select: { documentId: true },
    });
    const done = new Set(earlier.map((e) => e.documentId));
    const all = await netItemsForAccount(tx, actor.companyId, rec.accountId, { upTo: statementDate });
    const uncleared = all.filter((i) => !done.has(i.documentId)).map((i) => row(i.docNo, i.type, i.date, i.amount, i.party, i.referenceNo));
    const sum = (rows: ReconRow[]) => rows.reduce((a, r) => a.plus(r.amount), ZERO);
    const positive = (xs: ReconRow[]) => xs.filter((r) => !r.amount.startsWith("-"));
    const negative = (xs: ReconRow[]) => xs.filter((r) => r.amount.startsWith("-"));
    const register = (await bookBalance(tx, actor.companyId, rec.accountId, statementDate)).times(sg);
    const clearedTotal = sum(cleared);
    const unclearedTotal = sum(uncleared);
    return {
      status: rec.status,
      account: { id: rec.accountId, label: `${rec.account.code} ${rec.account.name}`, isCard: sg === -1 },
      statementDate, finishedAt: rec.finishedAt ? rec.finishedAt.toISOString().slice(0, 10) : null,
      beginningBalance: money(rec.beginningBalance),
      clearedPositive: { count: positive(cleared).length, total: money(sum(positive(cleared))) },
      clearedNegative: { count: negative(cleared).length, total: money(sum(negative(cleared)).abs()) },
      clearedBalance: money(rec.beginningBalance.plus(clearedTotal)),
      statementEndingBalance: money(rec.statementEndingBalance),
      difference: money(rec.statementEndingBalance.minus(rec.beginningBalance.plus(clearedTotal))),
      unclearedTotal: money(unclearedTotal),
      registerBalance: money(register),
      cleared, uncleared,
    };
  });
}
