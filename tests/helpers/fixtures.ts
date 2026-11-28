import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import type { Actor, Role } from "@/lib/rbac";
import { registerUser } from "@/modules/auth/service";
import { createCompany, getActor } from "@/modules/companies/service";
import { addMember } from "@/modules/users/service";

export const TEST_PASSWORD = "correct-horse-battery";

const ownerPool = new pg.Pool({
  connectionString: process.env.TEST_MIGRATE_DATABASE_URL!,
  pipeline: true,
});

/** Database OWNER connection: bypasses Row-Level Security. For assertions only. */
export const ownerDb = new PrismaClient({
  adapter: new PrismaPg(ownerPool),
});

export const uniqueEmail = (prefix = "user") => `${prefix}-${randomUUID()}@example.test`;

/** A fresh firm owner with one company (they are its Admin). */
export async function makeCompany(opts: { pack?: string; name?: string } = {}) {
  const email = uniqueEmail("owner");
  const { userId } = await registerUser({
    name: "Owner",
    email,
    password: TEST_PASSWORD,
    organizationName: "Test Firm",
  });
  const company = await createCompany(userId, {
    name: opts.name ?? `Company ${randomUUID().slice(0, 8)}`,
    countryPack: opts.pack ?? "BD",
  });
  const actor = await getActor(userId, company.id);
  return { userId, email, company, actor };
}

/** Add a brand-new user to the company with the given role and return their Actor. */
export async function makeMember(admin: Actor, role: Role): Promise<Actor> {
  const email = uniqueEmail(role.toLowerCase());
  const membership = await addMember(admin, { email, name: `${role} user`, role, password: TEST_PASSWORD });
  return getActor(membership.userId, admin.companyId);
}

/** Assert that a promise rejects with an AppError of the given code. */
export async function expectAppError(p: Promise<unknown>, code: string, messagePart?: string) {
  let error: unknown;
  try {
    await p;
  } catch (e) {
    error = e;
  }
  if (!error) throw new Error(`Expected AppError ${code}, but the call succeeded`);
  const e = error as { name?: string; code?: string; message?: string };
  if (e.name !== "AppError" || e.code !== code) {
    throw new Error(`Expected AppError ${code}, got ${e.name} ${e.code}: ${e.message}`);
  }
  if (messagePart && !e.message?.includes(messagePart)) {
    throw new Error(`Expected message to include "${messagePart}", got "${e.message}"`);
  }
}

// ───────────────────────── Ledger helpers (Phase 2) ─────────────────────────

/** Account ids by code for a company, e.g. acc["1100"]. */
export async function accountIds(companyId: string): Promise<Record<string, string>> {
  const rows = await ownerDb.account.findMany({ where: { companyId }, select: { id: true, code: true } });
  return Object.fromEntries(rows.map((r) => [r.code, r.id]));
}

/**
 * The lines of a ledger entry as compact, comparable tuples:
 * [account code, debit, credit] in home currency.
 */
export async function entryLines(entryId: string): Promise<[string, string, string][]> {
  const lines = await ownerDb.journalLine.findMany({
    where: { journalEntryId: entryId },
    orderBy: { lineNo: "asc" },
    include: { account: { select: { code: true } } },
  });
  return lines.map((l) => [l.account.code, l.homeDebit.toFixed(2), l.homeCredit.toFixed(2)]);
}
