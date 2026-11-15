import { z } from "zod";
import { prisma, withCompany, type Tx } from "@/lib/db";
import { conflict, notFound, validation } from "@/lib/errors";
import { assertCan, ROLES, type Actor, type Role } from "@/lib/rbac";
import { firstIssue, hashPassword } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";

/** Users of one company and their roles. Only an Admin can change them. */

const addMemberSchema = z.object({
  email: z.email("Enter a valid email address").trim().toLowerCase(),
  name: z.string().trim().max(120).optional(),
  role: z.enum(ROLES as [Role, ...Role[]]),
  /** Needed only when the email does not have a login yet. */
  password: z.string().max(200).optional(),
});
export type AddMemberInput = z.input<typeof addMemberSchema>;

export async function listMembers(actor: Actor) {
  assertCan(actor, "users.view");
  const rows = await prisma.membership.findMany({
    where: { companyId: actor.companyId },
    include: { user: { select: { id: true, name: true, email: true, isActive: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows;
}

/** A company must always keep at least one active Admin. */
async function assertAnotherAdminRemains(tx: Tx, companyId: string, membershipId: string) {
  const others = await tx.membership.count({
    where: { companyId, role: "ADMIN", isActive: true, id: { not: membershipId } },
  });
  if (others === 0) throw validation("A company must keep at least one active Admin.");
}

export async function addMember(actor: Actor, input: AddMemberInput) {
  assertCan(actor, "users.manage");
  const parsed = addMemberSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const { email, name, role, password } = parsed.data;

  let user = await prisma.user.findUnique({ where: { email } });
  let passwordHash: string | null = null;
  if (!user) {
    if (!name) throw validation("Name is required for a new user.");
    if (!password || password.length < 10) {
      throw validation("Set a temporary password of at least 10 characters for a new user.");
    }
    passwordHash = await hashPassword(password);
  }

  return withCompany(actor.companyId, async (tx) => {
    if (!user) user = await tx.user.create({ data: { email, name: name!, passwordHash: passwordHash! } });
    const existing = await tx.membership.findUnique({
      where: { userId_companyId: { userId: user.id, companyId: actor.companyId } },
    });
    if (existing) throw conflict("This user already has access to the company.");
    const membership = await tx.membership.create({
      data: { userId: user.id, companyId: actor.companyId, role },
    });
    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "user.add",
      entityType: "membership",
      entityId: membership.id,
      summary: `Gave ${email} access as ${role}`,
      newValue: { email, role },
    });
    return membership;
  });
}

export async function updateMember(
  actor: Actor,
  membershipId: string,
  change: { role?: Role; isActive?: boolean },
) {
  assertCan(actor, "users.manage");
  if (change.role && !ROLES.includes(change.role)) throw validation("Unknown role.");
  return withCompany(actor.companyId, async (tx) => {
    const before = await tx.membership.findFirst({
      where: { id: membershipId, companyId: actor.companyId },
      include: { user: true },
    });
    if (!before) throw notFound("User not found in this company.");
    const role = change.role ?? before.role;
    const isActive = change.isActive ?? before.isActive;
    const losesAdmin = before.role === "ADMIN" && before.isActive && (role !== "ADMIN" || !isActive);
    if (losesAdmin) await assertAnotherAdminRemains(tx, actor.companyId, membershipId);
    const after = await tx.membership.update({ where: { id: membershipId }, data: { role, isActive } });
    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "user.update",
      entityType: "membership",
      entityId: membershipId,
      summary: `Changed access for ${before.user.email}`,
      oldValue: { role: before.role, isActive: before.isActive },
      newValue: { role, isActive },
    });
    return after;
  });
}
