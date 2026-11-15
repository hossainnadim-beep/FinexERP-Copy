// Runs once before a test run (Vitest and Playwright): migrate, empty and
// re-seed the TEST database. Only shell commands here, so both runners can load it.
import "dotenv/config";
import { execSync } from "node:child_process";

export default async function setup() {
  const ownerUrl = process.env.TEST_MIGRATE_DATABASE_URL;
  if (!ownerUrl) throw new Error("TEST_MIGRATE_DATABASE_URL is not set (run scripts/db-setup.sh)");
  execSync("npx prisma migrate deploy", {
    env: { ...process.env, MIGRATE_DATABASE_URL: ownerUrl },
    stdio: "pipe",
  });
  execSync("npx tsx tests/helpers/reset-test-db.ts", { stdio: "pipe" });
}
