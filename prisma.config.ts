import "dotenv/config";
import { defineConfig } from "prisma/config";

// Migrations and the seed run as the database OWNER (MIGRATE_DATABASE_URL).
// The running app uses DATABASE_URL, a restricted role subject to Row-Level Security.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed/index.ts",
  },
  datasource: {
    url: process.env["MIGRATE_DATABASE_URL"],
  },
});
