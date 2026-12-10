/**
 * Disposable test-target guard: one fail-closed check, shared by every tool that writes to a
 * Supabase database outside the app itself.
 *   - tests/supabase/*.test.ts (live integration tests)
 *   - scripts/cms-purge.mts (npm run cms:purge)
 *
 * They read ONLY these variables, from the shell. .env / .env.local are never loaded for them,
 * and SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (the app's own, normally production) are never used:
 *   TEST_SUPABASE_URL               https://<ref>.supabase.co, or http://127.0.0.1:54321 (local)
 *   TEST_SUPABASE_SERVICE_ROLE_KEY  that project's service-role / secret key
 *   TEST_SUPABASE_PROJECT_REF       the disposable project's ref, or "local" — an explicit identity
 *                                   that the URL (and a JWT key's `ref` claim) must match
 *   TEST_SUPABASE_ALLOWED_HOSTS     comma-separated exact hostnames these tools may contact
 *   TEST_SUPABASE_ANON_KEY          optional: the anon / publishable key (permission tests)
 *   TEST_SUPABASE_DB_URL            optional: Postgres URL of the same project (catalog checks)
 *
 * Refused: anything mentioning the production project ref; a partial set of the four required
 * variables; a host that does not match the declared ref or is not allowlisted; a key whose JWT
 * claims another project or role. Error messages name variables, never values.
 */

export const PRODUCTION_PROJECT_REF = "vmggxvdyjqirygjpugkt";
export const LOCAL_PROJECT_REF = "local";

export const DISPOSABLE_ENV = {
  url: "TEST_SUPABASE_URL",
  serviceRoleKey: "TEST_SUPABASE_SERVICE_ROLE_KEY",
  projectRef: "TEST_SUPABASE_PROJECT_REF",
  allowedHosts: "TEST_SUPABASE_ALLOWED_HOSTS",
  anonKey: "TEST_SUPABASE_ANON_KEY",
  dbUrl: "TEST_SUPABASE_DB_URL",
} as const;

const REQUIRED = [
  DISPOSABLE_ENV.url,
  DISPOSABLE_ENV.serviceRoleKey,
  DISPOSABLE_ENV.projectRef,
  DISPOSABLE_ENV.allowedHosts,
] as const;
const ALL = Object.values(DISPOSABLE_ENV);
const HOSTED_REF = /^[a-z]{20}$/;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

type Env = Partial<Record<string, string | undefined>>;

export interface DisposableTarget {
  /** Project origin, e.g. https://abcdefghijklmnopqrst.supabase.co */
  url: string;
  host: string;
  projectRef: string;
  local: boolean;
  serviceRoleKey: string;
  anonKey?: string;
  dbUrl?: string;
}

export type DisposableTargetResult =
  | { status: "unconfigured" }
  | { status: "invalid"; error: string }
  | { status: "ok"; target: DisposableTarget };

const invalid = (error: string): DisposableTargetResult => ({ status: "invalid", error });

/** The `ref` / `role` claims of a JWT-format key (decoded locally, never verified or printed). */
function jwtClaims(key: string): { ref?: unknown; role?: unknown } | null {
  const parts = key.split(".");
  if (parts.length !== 3) return null;
  try {
    const json = Buffer.from(parts[1]!.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
      "utf8",
    );
    const claims: unknown = JSON.parse(json);
    return claims && typeof claims === "object"
      ? (claims as { ref?: unknown; role?: unknown })
      : null;
  } catch {
    return null;
  }
}

function checkKey(
  name: string,
  key: string,
  role: "service_role" | "anon",
  ref: string,
  local: boolean,
): string | null {
  if (role === "service_role" && key.startsWith("sb_publishable_"))
    return `${name} is a publishable key, not a service-role / secret key.`;
  if (role === "anon" && key.startsWith("sb_secret_"))
    return `${name} is a secret key, not an anon / publishable key.`;
  const claims = jwtClaims(key);
  if (!claims) return null; // opaque sb_* keys carry no claims; the host identity check applies
  if (claims.role !== undefined && claims.role !== role)
    return `${name} is a JWT for a different role.`;
  if (claims.ref !== undefined) {
    if (local) return `${name} is a hosted-project JWT, but the target is local.`;
    if (claims.ref !== ref)
      return `${name} belongs to a different project than ${DISPOSABLE_ENV.projectRef}.`;
  }
  return null;
}

function checkDbUrl(raw: string, ref: string, local: boolean): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `${DISPOSABLE_ENV.dbUrl} is not a valid URL.`;
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:")
    return `${DISPOSABLE_ENV.dbUrl} must be a postgresql:// URL.`;
  const host = url.hostname.toLowerCase();
  if (local)
    return LOCAL_HOSTS.has(host)
      ? null
      : `${DISPOSABLE_ENV.dbUrl} must be local for a local target.`;
  const user = decodeURIComponent(url.username);
  const direct = host === `db.${ref}.supabase.co`;
  const pooler = host.endsWith(".pooler.supabase.com") && user === `postgres.${ref}`;
  return direct || pooler
    ? null
    : `${DISPOSABLE_ENV.dbUrl} does not identify the project in ${DISPOSABLE_ENV.projectRef}.`;
}

export function resolveDisposableTarget(env: Env = process.env): DisposableTargetResult {
  const value = (name: string) => env[name]?.trim() ?? "";
  const present = REQUIRED.filter((name) => value(name) !== "");
  const optionalPresent = [DISPOSABLE_ENV.anonKey, DISPOSABLE_ENV.dbUrl].some(
    (n) => value(n) !== "",
  );
  if (present.length === 0 && !optionalPresent) return { status: "unconfigured" };
  if (present.length < REQUIRED.length)
    return invalid(
      `Partial disposable-target configuration: missing ${REQUIRED.filter((n) => !present.includes(n)).join(", ")}.`,
    );

  // Production in ANY variable, in any letter case or encoding the URL parser would normalise.
  for (const name of ALL) {
    const v = value(name).toLowerCase();
    let decoded = v;
    try {
      decoded = decodeURIComponent(v);
    } catch {
      /* keep the raw text */
    }
    if (v.includes(PRODUCTION_PROJECT_REF) || decoded.includes(PRODUCTION_PROJECT_REF))
      return invalid(`${name} refers to the PRODUCTION project. Refusing.`);
  }
  // A JWT key names its project in the (base64-encoded) payload, invisible to the text check above.
  for (const name of [DISPOSABLE_ENV.serviceRoleKey, DISPOSABLE_ENV.anonKey]) {
    const ref = value(name) ? jwtClaims(value(name))?.ref : undefined;
    if (ref === PRODUCTION_PROJECT_REF) return invalid(`${name} is a PRODUCTION key. Refusing.`);
  }

  const projectRef = value(DISPOSABLE_ENV.projectRef).toLowerCase();
  const local = projectRef === LOCAL_PROJECT_REF;
  if (!local && !HOSTED_REF.test(projectRef))
    return invalid(`${DISPOSABLE_ENV.projectRef} must be a 20-letter project ref or "local".`);

  let url: URL;
  try {
    url = new URL(value(DISPOSABLE_ENV.url));
  } catch {
    return invalid(`${DISPOSABLE_ENV.url} is not a valid URL.`);
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/")
    return invalid(`${DISPOSABLE_ENV.url} must be a bare project origin.`);
  const host = url.hostname.toLowerCase();
  if (local) {
    if (!LOCAL_HOSTS.has(host) || (url.protocol !== "http:" && url.protocol !== "https:"))
      return invalid(`${DISPOSABLE_ENV.url} must be a loopback address for a local target.`);
  } else {
    if (url.protocol !== "https:") return invalid(`${DISPOSABLE_ENV.url} must use https.`);
    if (host !== `${projectRef}.supabase.co`)
      return invalid(`${DISPOSABLE_ENV.url} does not match ${DISPOSABLE_ENV.projectRef}.`);
  }

  const allowed = value(DISPOSABLE_ENV.allowedHosts)
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (!allowed.includes(host))
    return invalid(`The ${DISPOSABLE_ENV.url} host is not in ${DISPOSABLE_ENV.allowedHosts}.`);

  const serviceRoleKey = value(DISPOSABLE_ENV.serviceRoleKey);
  const anonKey = value(DISPOSABLE_ENV.anonKey) || undefined;
  const keyError =
    checkKey(DISPOSABLE_ENV.serviceRoleKey, serviceRoleKey, "service_role", projectRef, local) ??
    (anonKey ? checkKey(DISPOSABLE_ENV.anonKey, anonKey, "anon", projectRef, local) : null);
  if (keyError) return invalid(keyError);
  if (anonKey && anonKey === serviceRoleKey)
    return invalid(`${DISPOSABLE_ENV.anonKey} must differ from ${DISPOSABLE_ENV.serviceRoleKey}.`);

  const dbUrl = value(DISPOSABLE_ENV.dbUrl) || undefined;
  if (dbUrl) {
    const dbError = checkDbUrl(dbUrl, projectRef, local);
    if (dbError) return invalid(dbError);
  }

  return {
    status: "ok",
    target: { url: url.origin, host, projectRef, local, serviceRoleKey, anonKey, dbUrl },
  };
}

/** The target, or an Error (fail closed) when it is unconfigured or invalid. */
export function requireDisposableTarget(env: Env = process.env): DisposableTarget {
  const result = resolveDisposableTarget(env);
  if (result.status === "ok") return result.target;
  throw new Error(
    result.status === "unconfigured"
      ? `No disposable Supabase target: set ${REQUIRED.join(", ")} (shell only; .env files are not read).`
      : result.error,
  );
}
