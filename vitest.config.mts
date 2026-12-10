import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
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
