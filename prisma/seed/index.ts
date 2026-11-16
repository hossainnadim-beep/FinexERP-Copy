/**
 * Seeds the GLOBAL reference data (account types, detail types, statement
 * line items, expense natures). Idempotent: safe to run again after edits.
 * Runs as the database owner:  npm run db:seed
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client";
import {
  ACCOUNT_TYPES,
  DETAIL_TYPES,
  EXPENSE_NATURES,
  STATEMENT_LINE_ITEMS,
} from "../../src/modules/accounts/reference-data";

export async function seedReferenceData(db: PrismaClient): Promise<void> {
  await db.$transaction(async (tx) => {
    for (const [i, t] of ACCOUNT_TYPES.entries()) {
      const data = { ...t, sortOrder: i + 1 };
      await tx.accountType.upsert({ where: { code: t.code }, create: data, update: data });
    }
    for (const [i, l] of STATEMENT_LINE_ITEMS.entries()) {
      const data = { plGroup: null, ociReclassifiable: null, equityComponent: null, closesToLineItemCode: null, ...l, sortOrder: i + 1 };
      await tx.statementLineItem.upsert({ where: { code: l.code }, create: data, update: data });
    }
    for (const [i, n] of EXPENSE_NATURES.entries()) {
      const data = { ...n, sortOrder: i + 1 };
      await tx.expenseNature.upsert({ where: { code: n.code }, create: data, update: data });
    }
    for (const [i, d] of DETAIL_TYPES.entries()) {
      const data = { ...d, sortOrder: i + 1 };
      await tx.detailType.upsert({ where: { code: d.code }, create: data, update: data });
    }
  }, { timeout: 60_000 });
}

async function main() {
  const url = process.env.SEED_DATABASE_URL ?? process.env.MIGRATE_DATABASE_URL;
  if (!url) throw new Error("MIGRATE_DATABASE_URL is not set");
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    await seedReferenceData(db);
    console.log("Reference data seeded.");
  } finally {
    await db.$disconnect();
  }
}

// Only run when called directly (tests import seedReferenceData instead).
if (process.argv[1] && process.argv[1].endsWith("seed/index.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
