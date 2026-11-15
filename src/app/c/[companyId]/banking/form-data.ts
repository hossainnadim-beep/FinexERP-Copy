import "server-only";
import type { Actor } from "@/lib/rbac";
import { getClosingSettings } from "@/ledger/closing";
import { listAccounts } from "@/modules/accounts/service";
import { getCompany } from "@/modules/companies/service";

/** Lists the banking forms need. Inactive accounts already used by a document stay selectable. */
export async function loadBankingFormData(actor: Actor, keepAccountIds: string[] = []) {
  const [company, accounts, closing] = await Promise.all([
    getCompany(actor),
    listAccounts(actor, { includeInactive: true }),
    getClosingSettings(actor),
  ]);
  const keep = new Set(keepAccountIds);
  const usable = accounts.filter((a) => a.isActive || keep.has(a.id));
  const label = (a: { code: string; name: string }) => `${a.code} ${a.name}`;
  return {
    company,
    closingDate: closing.closingDate,
    bankAccounts: usable.filter((a) => a.accountTypeCode === "BANK").map((a) => ({ id: a.id, label: label(a) })),
    statementAccounts: usable
      .filter((a) => a.accountTypeCode === "BANK" || a.accountTypeCode === "CREDIT_CARD")
      .map((a) => ({ id: a.id, label: label(a), creditCard: a.accountTypeCode === "CREDIT_CARD" })),
    /** "Other funds" lines: any account except AR / AP / Undeposited Funds. */
    lineAccounts: usable
      .filter((a) => a.accountTypeCode !== "ACCOUNTS_RECEIVABLE" && a.accountTypeCode !== "ACCOUNTS_PAYABLE" && a.systemRole !== "UNDEPOSITED_FUNDS")
      .map((a) => ({ id: a.id, label: label(a) })),
  };
}
