import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@/generated/prisma/client";

/**
 * Database access.
 *
 * The app connects as the restricted role `finexerp_app`, so Postgres
 * Row-Level Security applies to every query (CLAUDE.md J2).
 *
 * Company-owned tables can ONLY be reached through `withCompany()`, which
 * opens a transaction and tells Postgres which company the request is for.
 * A query for any other company's rows returns nothing and a write fails,
 * even if application code forgets a `where companyId = …` filter.
 */

const globalForPrisma = globalThis as unknown as {
  __finexPrisma?: PrismaClient;
  __finexPgPool?: pg.Pool;
};

function createClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const pool =
    globalForPrisma.__finexPgPool ??
    new pg.Pool({ connectionString, pipeline: true });
  if (process.env.NODE_ENV !== "production") globalForPrisma.__finexPgPool = pool;
  return new PrismaClient({ adapter: new PrismaPg(pool) });
}

export const prisma: PrismaClient = globalForPrisma.__finexPrisma ?? createClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.__finexPrisma = prisma;

/** Transaction client, optionally scoped to one company. */
export type Tx = Prisma.TransactionClient;

/** Scope an already-open transaction to one company (sets the RLS variable). */
export async function setCompanyScope(tx: Tx, companyId: string): Promise<void> {
  await tx.$executeRaw`SELECT set_config('app.company_id', ${companyId}, true)`;
}

/** Run `fn` in a transaction scoped to one company. */
export async function withCompany<T>(companyId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await setCompanyScope(tx, companyId);
      return fn(tx);
    },
    { timeout: 30_000 },
  );
}

export { Prisma };
