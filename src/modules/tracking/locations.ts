import { z } from "zod";
import { withCompany } from "@/lib/db";
import { conflict, isUniqueViolation, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { writeAudit } from "@/modules/audit/service";

const schema = z.object({
  name: z.string().trim().min(1, "Location name is required.").max(80, "Location name can have at most 80 characters."),
});

export type CreateLocationInput = z.input<typeof schema>;
export type UpdateLocationInput = z.input<typeof schema>;

export interface LocationRow {
  id: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export async function listLocations(actor: Actor, includeInactive = false): Promise<LocationRow[]> {
  assertCan(actor, "accounts.view");
  const rows = await withCompany(actor.companyId, (tx) =>
    tx.location.findMany({
      where: {
        companyId: actor.companyId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      orderBy: [{ name: "asc" }],
    }),
  );

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    isActive: r.isActive,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function getLocation(actor: Actor, id: string): Promise<LocationRow> {
  assertCan(actor, "accounts.view");
  const row = await withCompany(actor.companyId, (tx) =>
    tx.location.findFirst({
      where: { id, companyId: actor.companyId },
    }),
  );
  if (!row) throw notFound("Location not found.");
  return {
    id: row.id,
    name: row.name,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function createLocation(actor: Actor, input: CreateLocationInput): Promise<{ id: string }> {
  assertCan(actor, "accounts.manage");
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw validation(parsed.error.issues[0].message);
  const { name } = parsed.data;

  try {
    return await withCompany(actor.companyId, async (tx) => {
      const created = await tx.location.create({
        data: {
          companyId: actor.companyId,
          name,
        },
      });

      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "location.create",
        entityType: "location",
        entityId: created.id,
        summary: `Created tracking location "${name}"`,
        newValue: { name },
      });

      return { id: created.id };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A location called "${name}" already exists.`);
    throw e;
  }
}

export async function updateLocation(actor: Actor, id: string, input: UpdateLocationInput): Promise<void> {
  assertCan(actor, "accounts.manage");
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw validation(parsed.error.issues[0].message);
  const { name } = parsed.data;

  try {
    await withCompany(actor.companyId, async (tx) => {
      const existing = await tx.location.findFirst({
        where: { id, companyId: actor.companyId },
      });
      if (!existing) throw notFound("Location not found.");

      const updated = await tx.location.update({
        where: { id },
        data: { name },
      });

      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "location.update",
        entityType: "location",
        entityId: updated.id,
        summary: `Updated tracking location "${name}"`,
        oldValue: { name: existing.name },
        newValue: { name },
      });
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A location called "${name}" already exists.`);
    throw e;
  }
}

export async function setLocationActive(actor: Actor, id: string, isActive: boolean): Promise<void> {
  assertCan(actor, "accounts.manage");
  await withCompany(actor.companyId, async (tx) => {
    const existing = await tx.location.findFirst({
      where: { id, companyId: actor.companyId },
    });
    if (!existing) throw notFound("Location not found.");

    await tx.location.update({
      where: { id },
      data: { isActive },
    });

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: isActive ? "location.activate" : "location.deactivate",
      entityType: "location",
      entityId: id,
      summary: `${isActive ? "Activated" : "Deactivated"} location "${existing.name}"`,
    });
  });
}
