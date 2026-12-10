/**
 * Hermetic unit tests: runs before every unit test file (vitest.config.mts `setupFiles`).
 *
 * Removes the CMS, Supabase and admin variables a shell may have inherited (e.g. a terminal that
 * loads `.env`), so `npm test` behaves as documented — repository mode, no credentials, no network —
 * whatever the shell contains. Tests that need a value set it with `vi.stubEnv`, and
 * `vi.unstubAllEnvs()` returns to this cleared state. Not used by `npm run test:supabase`
 * (vitest.supabase.config.mts), which needs the real credentials.
 */
const INHERITED_SECRETS_AND_MODES = [
  "CMS_CONTENT_SOURCE",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "ADMIN_USERNAME",
  "ADMIN_PASSWORD_HASH",
  "ADMIN_SESSION_SECRET",
] as const;

for (const key of INHERITED_SECRETS_AND_MODES) delete process.env[key];
