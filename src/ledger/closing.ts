import { z } from "zod";
import { withCompany } from "@/lib/db";
import { validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { hashPassword } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import { parseISODate, toISODate } from "./dates";

/**
 * Closing date (CLAUDE.md I2). Entries dated ON OR BEFORE the closing date
 * are locked: posting, editing or voiding them needs an Admin, the closing
 * password and a reason, and every such override is logged.
 */

const schema = z.object({
  /** "YYYY-MM-DD", or empty to reopen the books. */
  closingDate: z.string().trim(),
  /** Required when a closing date is first set; optional when only the date changes. */
  password: z.string().max(200).optional(),
});

export async function getClosingSettings(actor: Actor) {
  assertCan(actor, "company.view");
  return withCompany(actor.companyId, async (tx) => {
    const c = await tx.company.findUniqueOrThrow({
      where: { id: actor.companyId },
      select: { closingDate: true, closingPasswordHash: true },
    });
    return { closingDate: c.closingDate ? toISODate(c.closingDate) : null, hasPassword: !!c.closingPasswordHash };
  });
}

export async function setClosingDate(actor: Actor, input: z.input<typeof schema>) {
  assertCan(actor, "closing.manage");
  const { closingDate, password } = schema.parse(input);
  const newDate = closingDate ? parseISODate(closingDate, "closing date") : null;
  if (password && password.length < 8) throw validation("The closing password must be at least 8 characters.");
  const passwordHash = password ? await hashPassword(password) : null;

  return withCompany(actor.companyId, async (tx) => {
    const before = await tx.company.findUniqueOrThrow({
      where: { id: actor.companyId },
      select: { closingDate: true, closingPasswordHash: true },
    });
    if (newDate && !passwordHash && !before.closingPasswordHash) {
      throw validation("Set a closing password: it is required to post into a closed period.");
    }
    await tx.company.update({
      where: { id: actor.companyId },
      data: {
        closingDate: newDate,
        ...(passwordHash ? { closingPasswordHash: passwordHash } : {}),
      },
    });
    const oldIso = before.closingDate ? toISODate(before.closingDate) : null;
    const newIso = newDate ? toISODate(newDate) : null;
    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "closing.set",
      entityType: "company",
      entityId: actor.companyId,
      summary: newIso
        ? `Closed the books up to ${newIso}${passwordHash ? " (closing password set)" : ""}`
        : "Removed the closing date (books reopened)",
      oldValue: { closingDate: oldIso },
      newValue: { closingDate: newIso, passwordChanged: !!passwordHash },
    });
  });
}
