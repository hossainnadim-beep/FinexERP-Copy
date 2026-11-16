import { Prisma, withCompany, type Tx } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";

/**
 * Audit trail (CLAUDE.md A7): who, when, what changed, old value, new value.
 * The table is append-only — the database rejects UPDATE and DELETE.
 */
export interface AuditEntry {
  companyId: string;
  userId: string | null;
  action: string; // e.g. "account.create"
  entityType: string; // e.g. "account"
  entityId: string;
  summary: string; // human-readable one-liner
  oldValue?: unknown;
  newValue?: unknown;
}

const json = (v: unknown) =>
  v === undefined || v === null ? Prisma.DbNull : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue);

/** Must be called inside the same transaction as the change it records. */
export async function writeAudit(tx: Tx, e: AuditEntry): Promise<void> {
  await tx.auditLog.create({
    data: {
      companyId: e.companyId,
      userId: e.userId,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
      summary: e.summary,
      oldValue: json(e.oldValue),
      newValue: json(e.newValue),
    },
  });
}

/** Keep only the fields that actually changed, for a compact old/new record. */
export function diff<T extends Record<string, unknown>>(before: T, after: T) {
  const oldValue: Record<string, unknown> = {};
  const newValue: Record<string, unknown> = {};
  for (const key of Object.keys(after)) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      oldValue[key] = before[key];
      newValue[key] = after[key];
    }
  }
  return { oldValue, newValue, changed: Object.keys(newValue).length > 0 };
}

export interface AuditLogFilter {
  from?: string;
  to?: string;
  userId?: string;
  action?: string;
  entityType?: string;
  limit?: number;
}

export async function listAuditLog(actor: Actor, opts: AuditLogFilter = {}) {
  assertCan(actor, "audit.view");
  return withCompany(actor.companyId, async (tx) => {
    const where: Prisma.AuditLogWhereInput = {
      companyId: actor.companyId,
    };
    if (opts.userId) {
      where.userId = opts.userId;
    }
    if (opts.action) {
      where.action = opts.action.includes("%")
        ? { contains: opts.action.replace(/%/g, "") }
        : opts.action;
    }
    if (opts.entityType) {
      where.entityType = opts.entityType;
    }
    if (opts.from || opts.to) {
      where.at = {
        ...(opts.from ? { gte: new Date(`${opts.from}T00:00:00.000Z`) } : {}),
        ...(opts.to ? { lte: new Date(`${opts.to}T23:59:59.999Z`) } : {}),
      };
    }

    const rows = await tx.auditLog.findMany({
      where,
      orderBy: [{ at: "desc" }, { id: "desc" }],
      take: Math.min(opts.limit ?? 200, 500),
    });
    return rows;
  });
}
