import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Real Supabase integration tests (Phase 10.2): `npm run test:supabase`.
 * DISPOSABLE project only: TEST_SUPABASE_* from the shell (src/lib/cms/disposable-target.ts —
 * production refused, .env files never read; docs/operations/runbook.md §9).
 * Kept out of `npm test`, which must run without credentials.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": "next/dist/compiled/server-only/empty.js",
    },
  },
  test: {
    environment: "node",
    include: ["tests/supabase/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
