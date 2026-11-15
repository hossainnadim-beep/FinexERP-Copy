import "server-only";
import type { Actor } from "@/lib/rbac";
import { getClosingSettings } from "@/ledger/closing";
import { listAccounts } from "@/modules/accounts/service";
import { getCompany } from "@/modules/companies/service";

/** Everything the journal form needs besides the journal itself. */
export async function loadJournalFormData(actor: Actor) {
  const [company, accounts, closing] = await Promise.all([getCompany(actor), listAccounts(actor), getClosingSettings(actor)]);
  return {
    company,
    closingDate: closing.closingDate,
    // AR and AP are control accounts: a journal line to them must name a
    // customer / vendor (E1), which the journal form supports from Phase 3.
    accounts: accounts
      .filter((a) => a.accountTypeCode !== "ACCOUNTS_RECEIVABLE" && a.accountTypeCode !== "ACCOUNTS_PAYABLE")
      .map((a) => ({ id: a.id, code: a.code, name: a.name, typeName: a.accountType.name })),
  };
}
