import { z } from "zod";
import { withCompany } from "@/lib/db";
import { conflict, isUniqueViolation, notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { writeAudit } from "@/modules/audit/service";

const schema = z.object({
  name: z.string().trim().min(1, "Class name is required.").max(80, "Class name can have at most 80 characters."),
  parentId: z.string().uuid("Invalid parent class.").nullable().optional(),
});

export type CreateClassInput = z.input<typeof schema>;
export type UpdateClassInput = z.input<typeof schema>;

export interface ClassRow {
  id: string;
  name: string;
  parentId: string | null;
  parentName: string | null;
  depth: number;
  fullName: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export async function listClasses(actor: Actor, includeInactive = false): Promise<ClassRow[]> {
  assertCan(actor, "accounts.view");
  const rows = await withCompany(actor.companyId, (tx) =>
    tx.class.findMany({
      where: {
        companyId: actor.companyId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      orderBy: [{ name: "asc" }],
    }),
  );

  const byId = new Map(rows.map((r) => [r.id, r]));

  function getPath(r: typeof rows[0]): string[] {
    const path: string[] = [r.name];
    let curr = r;
    const visited = new Set<string>([curr.id]);
    while (curr.parentId && byId.has(curr.parentId)) {
      if (visited.has(curr.parentId)) break; // cycle guard
      visited.add(curr.parentId);
      curr = byId.get(curr.parentId)!;
      path.unshift(curr.name);
    }
    return path;
  }

  const result: ClassRow[] = rows.map((r) => {
    const path = getPath(r);
    const parent = r.parentId ? byId.get(r.parentId) : null;
    return {
      id: r.id,
      name: r.name,
      parentId: r.parentId,
      parentName: parent?.name ?? null,
      depth: path.length - 1,
      fullName: path.join(" : "),
      isActive: r.isActive,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  });

  // Sort by full hierarchical path
  return result.sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export async function getClass(actor: Actor, id: string): Promise<ClassRow> {
  assertCan(actor, "accounts.view");
  const classes = await listClasses(actor, true);
  const found = classes.find((c) => c.id === id);
  if (!found) throw notFound("Class not found.");
  return found;
}

export async function createClass(actor: Actor, input: CreateClassInput): Promise<{ id: string }> {
  assertCan(actor, "accounts.manage");
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw validation(parsed.error.issues[0].message);
  const { name, parentId } = parsed.data;

  try {
    return await withCompany(actor.companyId, async (tx) => {
      if (parentId) {
        const parent = await tx.class.findFirst({
          where: { id: parentId, companyId: actor.companyId },
        });
        if (!parent) throw notFound("Parent class not found.");
      }

      const duplicate = await tx.class.findFirst({
        where: {
          companyId: actor.companyId,
          name,
          parentId: parentId || null,
        },
      });
      if (duplicate) throw conflict(`A class called "${name}" already exists in this hierarchy.`);

      const created = await tx.class.create({
        data: {
          companyId: actor.companyId,
          name,
          parentId: parentId || null,
        },
      });

      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "class.create",
        entityType: "class",
        entityId: created.id,
        summary: `Created tracking class "${name}"`,
        newValue: { name, parentId },
      });

      return { id: created.id };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A class called "${name}" already exists in this hierarchy.`);
    throw e;
  }
}

export async function updateClass(actor: Actor, id: string, input: UpdateClassInput): Promise<void> {
  assertCan(actor, "accounts.manage");
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw validation(parsed.error.issues[0].message);
  const { name, parentId } = parsed.data;

  if (parentId === id) throw validation("A class cannot be its own parent.");

  try {
    await withCompany(actor.companyId, async (tx) => {
      const existing = await tx.class.findFirst({
        where: { id, companyId: actor.companyId },
      });
      if (!existing) throw notFound("Class not found.");

      if (parentId) {
        // Prevent cycle
        const all = await tx.class.findMany({ where: { companyId: actor.companyId } });
        const byId = new Map(all.map((c) => [c.id, c]));
        let curr = byId.get(parentId);
        while (curr) {
          if (curr.id === id) throw validation("Cannot set a descendant as the parent class.");
          curr = curr.parentId ? byId.get(curr.parentId) : undefined;
        }
      }

      const duplicate = await tx.class.findFirst({
        where: {
          companyId: actor.companyId,
          name,
          parentId: parentId || null,
          id: { not: id },
        },
      });
      if (duplicate) throw conflict(`A class called "${name}" already exists in this hierarchy.`);

      const updated = await tx.class.update({
        where: { id },
        data: {
          name,
          parentId: parentId || null,
        },
      });

      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "class.update",
        entityType: "class",
        entityId: updated.id,
        summary: `Updated tracking class "${name}"`,
        oldValue: { name: existing.name, parentId: existing.parentId },
        newValue: { name, parentId },
      });
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`A class called "${name}" already exists in this hierarchy.`);
    throw e;
  }
}

export async function setClassActive(actor: Actor, id: string, isActive: boolean): Promise<void> {
  assertCan(actor, "accounts.manage");
  await withCompany(actor.companyId, async (tx) => {
    const existing = await tx.class.findFirst({
      where: { id, companyId: actor.companyId },
    });
    if (!existing) throw notFound("Class not found.");

    await tx.class.update({
      where: { id },
      data: { isActive },
    });

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: isActive ? "class.activate" : "class.deactivate",
      entityType: "class",
      entityId: id,
      summary: `${isActive ? "Activated" : "Deactivated"} class "${existing.name}"`,
    });
  });
}
