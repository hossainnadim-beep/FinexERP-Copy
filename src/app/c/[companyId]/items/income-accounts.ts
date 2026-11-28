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

/** Active asset accounts for inventory items (keeping the current one even if inactive). */
export async function assetAccountOptions(actor: Actor, keepId?: string) {
  const accounts = await listAccounts(actor, { includeInactive: true });
  return accounts
    .filter((a) => (a.accountType.class === "ASSET" || a.systemRole === "INVENTORY") && (a.isActive || a.id === keepId))
    .map((a) => ({ id: a.id, label: `${a.code} ${a.name}` }));
}

/** Active COGS accounts for inventory items (keeping the current one even if inactive). */
export async function cogsAccountOptions(actor: Actor, keepId?: string) {
  const accounts = await listAccounts(actor, { includeInactive: true });
  return accounts
    .filter((a) => (a.accountType.class === "EXPENSE" || a.detailTypeCode === "COST_OF_GOODS_SOLD") && (a.isActive || a.id === keepId))
    .map((a) => ({ id: a.id, label: `${a.code} ${a.name}` }));
}
