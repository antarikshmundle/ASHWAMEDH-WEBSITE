/**
 * CMS configuration (Phase 10.2). Server-side environment only — no NEXT_PUBLIC_ variables.
 *
 * CMS_CONTENT_SOURCE decides where the public site reads event content from:
 *   - "repository" (default): src/data/events/details.ts, exactly as before. No credentials needed,
 *     so local development, unit tests and builds work without Supabase.
 *   - "database": Supabase PostgreSQL. Credentials are then required, and a missing or invalid
 *     value fails loudly instead of silently publishing repository content.
 *   - "local-memory": LOCAL DEVELOPMENT ONLY. The public site reads the repository (as
 *     "repository"); the admin CMS works on an in-memory PostgreSQL running the real migrations
 *     (src/lib/cms/local-memory.ts). Supabase is never contacted and no credentials are read.
 *     Refused when NODE_ENV=production and during production builds. Exception, opt-in only: the
 *     LOCAL RESULTS PREVIEW (localResultsPreviewEnabled below) lets the public Results surfaces read
 *     the in-memory admin database in development.
 */
export interface SupabaseCredentials {
  url: string;
  serviceRoleKey: string;
}

export type ContentSourceMode = "repository" | "database";

export class CmsConfigError extends Error {
  override name = "CmsConfigError";
}

type Env = Partial<Record<string, string | undefined>>;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Supabase project URL: https, or http only for a local Supabase (`supabase start`). */
function projectUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const local = url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
  if ((url.protocol !== "https:" && !local) || url.username || url.password) return null;
  if (url.pathname !== "/" || url.search || url.hash) return null;
  return url.origin;
}

/** Credentials when both values are present and valid, otherwise `null`. */
export function readSupabaseCredentials(env: Env = process.env): SupabaseCredentials | null {
  const url = projectUrl(env.SUPABASE_URL);
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (!url || serviceRoleKey.length < 20) return null;
  return { url, serviceRoleKey };
}

/** Credentials or a clear error — for code that cannot work without the database. */
export function requireSupabaseCredentials(env: Env = process.env): SupabaseCredentials {
  const credentials = readSupabaseCredentials(env);
  if (!credentials) {
    throw new CmsConfigError(
      "Supabase is not configured: set SUPABASE_URL (https://<project>.supabase.co) and " +
        "SUPABASE_SERVICE_ROLE_KEY on the server. See docs/architecture/admin-cms.md.",
    );
  }
  return credentials;
}

export const LOCAL_MEMORY_SOURCE = "local-memory";

/** Throws unless local-memory mode may run here: never in production, never in a build. */
export function assertLocalMemoryAllowed(env: Env = process.env): void {
  if (env.NODE_ENV === "production" || env.NEXT_PHASE === "phase-production-build")
    throw new CmsConfigError(
      `CMS_CONTENT_SOURCE="${LOCAL_MEMORY_SOURCE}" is for local development only and is refused in ` +
        'production and during production builds. Use "repository" or "database".',
    );
}

/** True in local-memory mode (after the production / build guard, which throws). */
export function isLocalMemoryMode(env: Env = process.env): boolean {
  if (env.CMS_CONTENT_SOURCE?.trim() !== LOCAL_MEMORY_SOURCE) return false;
  assertLocalMemoryAllowed(env);
  return true;
}

/**
 * LOCAL RESULTS PREVIEW — development only, explicit opt-in. When enabled, the public Results
 * surfaces (homepage section, /leaderboard, footer link, event-detail winners) read the same
 * local-memory database the /admin/results page writes to, through the same public loaders,
 * calculations and public DTOs. Everything else on the public site still reads the repository.
 *
 * Fails closed: ALL of these must hold exactly, otherwise it is off.
 *   - NODE_ENV === "development" (never "production", "test" or unset);
 *   - not a production build (NEXT_PHASE);
 *   - LOCAL_RESULTS_PREVIEW === "true" (exact; no "1", "TRUE", " true");
 *   - not running on Cloudflare Workers;
 *   - CMS_CONTENT_SOURCE is "local-memory" (the in-memory admin database exists only there).
 * The production check comes first, so this never throws in production.
 */
export const LOCAL_RESULTS_PREVIEW_FLAG = "LOCAL_RESULTS_PREVIEW";

const onCloudflareWorkers = () =>
  (globalThis as { navigator?: { userAgent?: unknown } }).navigator?.userAgent ===
  "Cloudflare-Workers";

export function localResultsPreviewEnabled(env: Env = process.env): boolean {
  if (env.NODE_ENV !== "development") return false;
  if (env.NEXT_PHASE === "phase-production-build") return false;
  if (env[LOCAL_RESULTS_PREVIEW_FLAG] !== "true") return false;
  if (onCloudflareWorkers()) return false;
  return isLocalMemoryMode(env);
}

/**
 * Where the PUBLIC site reads content from. Local-memory mode reads the repository: the public
 * site never depends on the in-memory admin database.
 */
export function contentSourceMode(env: Env = process.env): ContentSourceMode {
  if (isLocalMemoryMode(env)) return "repository";
  const value = env.CMS_CONTENT_SOURCE?.trim() || "repository";
  if (value !== "repository" && value !== "database") {
    throw new CmsConfigError(
      `CMS_CONTENT_SOURCE must be "repository", "database" or "${LOCAL_MEMORY_SOURCE}" (got "${value}").`,
    );
  }
  return value;
}
