import type { NextConfig } from "next";

// Cache Components is deliberately OFF: every screen in an accounting system
// is per-user and must always show the current ledger, never a cached copy.
const nextConfig: NextConfig = {
  // Playwright runs its own dev server in a separate build folder (see playwright.config.ts).
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
