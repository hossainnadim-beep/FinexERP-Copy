import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["src/**/*.test.ts"],
    globalSetup: "tests/helpers/global-setup.ts",
    setupFiles: ["tests/helpers/env.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
