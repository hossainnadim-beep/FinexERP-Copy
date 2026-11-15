import "server-only";
import type { Actor } from "@/lib/rbac";
import { listAccounts } from "@/modules/accounts/service";

/** Active income accounts for the item form (keeping the current one even if inactive). */
export async function incomeAccountOptions(actor: Actor, keepId?: string) {
  const accounts = await listAccounts(actor, { includeInactive: true });
  return accounts
    .filter((a) => a.accountType.class === "INCOME" && (a.isActive || a.id === keepId))
    .map((a) => ({ id: a.id, label: `${a.code} ${a.name}` }));
}
