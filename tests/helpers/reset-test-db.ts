// Empties and re-seeds the TEST database. Run via: npx tsx tests/helpers/reset-test-db.ts
import "dotenv/config";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client";
import { seedReferenceData } from "../../prisma/seed/index";

async function main() {
  const ownerUrl = process.env.TEST_MIGRATE_DATABASE_URL;
  if (!ownerUrl) throw new Error("TEST_MIGRATE_DATABASE_URL is not set (run scripts/db-setup.sh)");
  if (!/finexerp(_copy)?_test(\?|$)/.test(ownerUrl)) throw new Error("Refusing to reset: not the finexerp_test database");
  const pool = new pg.Pool({ connectionString: ownerUrl, pipeline: true });
  const db = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    // TRUNCATE is used (as owner) because audit_log rejects row deletes by design.
    await db.$executeRawUnsafe(
      `TRUNCATE "exchange_rates", "inventory_movements", "inventory_layers", "treasury_challans", "tax_period_settlements", "budgets", "budget_lines", "classes", "locations", "report_notes", "saved_reports", "applications", "document_lines", "items", "payment_terms", "journal_lines", "journal_entries", "closing_overrides", "documents", "sequences",
                "customers", "vendors", "audit_log", "accounts", "company_features", "memberships", "companies",
                "org_memberships", "organizations", "sessions", "users" CASCADE`,
    );
    await seedReferenceData(db);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
