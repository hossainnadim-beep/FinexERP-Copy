import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseAmount } from "@/ledger/money";
import { firstIssue } from "@/modules/auth/service";
import { diff, writeAudit } from "@/modules/audit/service";

/** Products and services (service and non-inventory; inventory items arrive in Phase 8). */

const itemSchema = z.object({
  type: z.enum(["SERVICE", "NON_INVENTORY"]),
  name: z.string().trim().min(1, "Name is required").max(160),
  sku: z.string().trim().max(60).nullish().transform((v) => (v ? v : null)),
  description: z.string().trim().max(1000).nullish().transform((v) => (v ? v : null)),
  /** Default selling price; can be changed on each document. */
  salesPrice: z.string().trim().nullish(),
  incomeAccountId: z.uuid("Choose an income account"),
});
export type ItemInput = z.input<typeof itemSchema>;

async function assertIncomeAccount(tx: Tx, companyId: string, accountId: string) {
  const account = await tx.account.findFirst({ where: { id: accountId, companyId }, include: { accountType: true } });
  if (!account) throw validation("Income account not found in this company.");
  if (!account.isActive) throw validation("The income account is inactive.");
  if (account.accountType.class !== "INCOME") throw validation("Choose an income account for the item.");
}

const price = (v: string | null | undefined) => (v ? parseAmount(v, { maxDecimals: 4, label: "Sales price" }) : null);

export async function listItems(actor: Actor, opts: { includeInactive?: boolean } = {}) {
  assertCan(actor, "sales.view");
  return withCompany(actor.companyId, (tx) =>
    tx.item.findMany({
      where: { companyId: actor.companyId, ...(opts.includeInactive ? {} : { isActive: true }) },
      include: { incomeAccount: { select: { code: true, name: true } } },
      orderBy: { name: "asc" },
    }),
  );
}

export async function getItem(actor: Actor, id: string) {
  assertCan(actor, "sales.view");
  if (!z.uuid().safeParse(id).success) throw notFound("Item not found.");
  const item = await withCompany(actor.companyId, (tx) => tx.item.findFirst({ where: { id, companyId: actor.companyId } }));
  if (!item) throw notFound("Item not found.");
  return item;
}

export async function createItem(actor: Actor, input: ItemInput) {
  assertCan(actor, "sales.manage");
  const parsed = itemSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = { ...parsed.data, salesPrice: price(parsed.data.salesPrice) };
  try {
    return await withCompany(actor.companyId, async (tx) => {
      await assertIncomeAccount(tx, actor.companyId, data.incomeAccountId);
      const item = await tx.item.create({ data: { companyId: actor.companyId, ...data } });
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "item.create", entityType: "item",
        entityId: item.id, summary: `Created ${item.type === "SERVICE" ? "service" : "product"} ${item.name}`, newValue: item,
      });
      return item;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`An item named "${data.name}" already exists.`);
    throw e;
  }
}

export async function updateItem(actor: Actor, id: string, input: ItemInput) {
  assertCan(actor, "sales.manage");
  const parsed = itemSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = { ...parsed.data, salesPrice: price(parsed.data.salesPrice) };
  try {
    return await withCompany(actor.companyId, async (tx) => {
      const before = await tx.item.findFirst({ where: { id, companyId: actor.companyId } });
      if (!before) throw notFound("Item not found.");
      await assertIncomeAccount(tx, actor.companyId, data.incomeAccountId);
      const after = await tx.item.update({ where: { id }, data });
      const d = diff(before, after);
      delete d.oldValue.updatedAt;
      delete d.newValue.updatedAt;
      if (Object.keys(d.newValue).length > 0) {
        await writeAudit(tx, {
          companyId: actor.companyId, userId: actor.userId, action: "item.update", entityType: "item",
          entityId: id, summary: `Edited item ${after.name}`, oldValue: d.oldValue, newValue: d.newValue,
        });
      }
      return after;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`An item named "${data.name}" already exists.`);
    throw e;
  }
}

export async function setItemActive(actor: Actor, id: string, isActive: boolean) {
  assertCan(actor, "sales.manage");
  return withCompany(actor.companyId, async (tx) => {
    const before = await tx.item.findFirst({ where: { id, companyId: actor.companyId } });
    if (!before) throw notFound("Item not found.");
    if (before.isActive === isActive) return before;
    const after = await tx.item.update({ where: { id }, data: { isActive } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: isActive ? "item.activate" : "item.deactivate",
      entityType: "item", entityId: id, summary: `${isActive ? "Reactivated" : "Made inactive"} item ${after.name}`,
      oldValue: { isActive: before.isActive }, newValue: { isActive },
    });
    return after;
  });
}
