import { withCompany } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { toISODate } from "@/ledger/dates";
import { Decimal } from "@/ledger/money";
import { bookBalance, money, statementSign } from "./common";

/** Dashboard of the Banking area: one card per bank / credit card account. */
export async function bankingDashboard(actor: Actor) {
  assertCan(actor, "banking.view");
  return withCompany(actor.companyId, async (tx) => {
    const accounts = await tx.account.findMany({
      where: { companyId: actor.companyId, accountTypeCode: { in: ["BANK", "CREDIT_CARD"] } },
      orderBy: { code: "asc" },
    });
    const cards = [];
    for (const a of accounts) {
      const [balance, pending, lastRec, inProgress] = await Promise.all([
        bookBalance(tx, actor.companyId, a.id),
        tx.bankTransaction.count({ where: { companyId: actor.companyId, accountId: a.id, status: "PENDING" } }),
        tx.reconciliation.findFirst({ where: { companyId: actor.companyId, accountId: a.id, status: "FINISHED" }, orderBy: { statementDate: "desc" } }),
        tx.reconciliation.findFirst({ where: { companyId: actor.companyId, accountId: a.id, status: "IN_PROGRESS" } }),
      ]);
      cards.push({
        id: a.id, code: a.code, name: a.name, type: a.accountTypeCode, isActive: a.isActive,
        bookBalance: money(balance.times(statementSign(a.accountTypeCode))),
        pending,
        lastReconciled: lastRec ? toISODate(lastRec.statementDate) : null,
        reconciliationInProgress: !!inProgress,
      });
    }
    const uf = await tx.account.findFirst({ where: { companyId: actor.companyId, systemRole: "UNDEPOSITED_FUNDS" }, select: { id: true } });
    const undeposited = uf ? await bookBalance(tx, actor.companyId, uf.id) : new Decimal(0);
    return { accounts: cards, undepositedFunds: money(undeposited) };
  });
}
