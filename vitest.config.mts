import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

/**
 * Windows: started from a working directory with a lowercase drive letter (VS Code opens this
 * workspace as "d:\…"), Vite resolves vitest under two ids ("d:/…" and "D:/…"), loads it twice,
 * and every suite fails with "Vitest failed to find the current suite". Pin the root to the
 * upper-case spelling. No effect elsewhere.
 */
const root = fileURLToPath(new URL(".", import.meta.url)).replace(/^[a-z]:/, (d) =>
  d.toUpperCase(),
);

export default defineConfig({
  root,
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Next.js aliases "server-only" in app builds; tests run on the server, so it is a no-op here.
      "server-only": "next/dist/compiled/server-only/empty.js",
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    // Live Supabase checks need credentials: `npm run test:supabase` (vitest.supabase.config.mts).
    exclude: [...configDefaults.exclude, "tests/supabase/**"],
    // Clears inherited CMS / Supabase / admin variables so unit tests never use real credentials.
    setupFiles: ["tests/setup/hermetic-env.ts"],
  },
});
