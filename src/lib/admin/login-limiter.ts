import type { SupabaseClient } from "@supabase/supabase-js";
import { ADMIN_LOGIN_LIMITS } from "@/lib/security/limits";
import {
  GLOBAL_SUBJECT,
  rateLimitClear,
  rateLimitHashSecret,
  rateLimitHit,
  rateLimitStatus,
  rateLimitSubject,
} from "@/lib/security/rate-limit";
import { databaseConfigured } from "@/lib/security/database";
import { clearLoginFailures, isLoginLocked, recordLoginFailure } from "./rate-limit";

/**
 * Admin sign-in limiter (Phase 0): the database counters (cms_rate_limits) ON TOP OF the Phase
 * 10.1 in-memory throttle — never instead of it.
 *
 *   - Every failure is recorded in memory first (always), then in the database.
 *   - Locked = memory says locked OR the database says locked. The database can only tighten.
 *   - Database not configured, RATE_LIMIT_HASH_SECRET missing, or any database error → the memory
 *     throttle alone decides ("memory-only"), every such event is logged, and /admin shows a
 *     "degraded" notice (probeLoginLimiter). Protection never drops below the 10.1 behaviour.
 *   - Same numbers as 10.1: 5 failures per client key, 50 for all clients (15 minutes). The
 *     client key is the IPv4 address or the IPv6 /64 network (clientIpKey). Trusted networks
 *     never apply here.
 *
 * KNOWN LIMITATIONS (documented, tested in tests/unit/admin-login-limiter.test.ts):
 *   - Check-then-record for BOTH counters. The per-client AND the global counter are only read
 *     before the password check and only incremented after it fails; nothing is reserved
 *     atomically before the attempt. Attempts that arrive concurrently all pass the lock check
 *     before any of them is recorded, so one concurrent burst can exceed BOTH thresholds (more
 *     than 5 password checks for one client, more than 50 overall). The size of such a burst is
 *     bounded only by the attacker's concurrency and the platform's capacity, not by these limits.
 *     Once the burst's failures are recorded, the NEXT request is blocked.
 *   - The in-memory throttle is local to one server instance — on Cloudflare Workers, to one
 *     isolate. It is not shared between isolates or locations, and an isolate can be recycled at
 *     any time, so in memory-only mode the effective limit across the whole deployment can be
 *     considerably higher than 5 / 50. Only the database counters are shared.
 */

type Env = Partial<Record<string, string | undefined>>;

export type LimiterMode = "database" | "memory-only";

export interface LoginLimiterDeps {
  env?: Env;
  client?: () => SupabaseClient;
}

const { bucket, perIp, global, windowSeconds } = ADMIN_LOGIN_LIMITS;

async function databaseContext(key: string, deps: LoginLimiterDeps) {
  const env = deps.env ?? process.env;
  const secret = rateLimitHashSecret(env);
  if (!secret || !databaseConfigured(env) || !deps.client) return null;
  return { client: deps.client(), subject: await rateLimitSubject(secret, bucket, key) };
}

function degraded(step: string, error: unknown) {
  console.error(
    `[security] admin sign-in limiter: database unavailable during ${step} (${(error as Error).message}); memory-only protection`,
  );
}

export async function checkLoginLock(
  key: string,
  deps: LoginLimiterDeps = {},
): Promise<{ locked: boolean; mode: LimiterMode }> {
  const memory = isLoginLocked(key);
  let db;
  try {
    db = await databaseContext(key, deps);
  } catch (error) {
    degraded("check", error);
    return { locked: memory, mode: "memory-only" };
  }
  if (!db) return { locked: memory, mode: "memory-only" };
  try {
    const [ip, all] = await Promise.all([
      rateLimitStatus(db.client, { bucket, scope: "ip", subject: db.subject, windowSeconds }),
      rateLimitStatus(db.client, {
        bucket,
        scope: "global",
        subject: GLOBAL_SUBJECT,
        windowSeconds,
      }),
    ]);
    return { locked: memory || ip.hits >= perIp || all.hits >= global, mode: "database" };
  } catch (error) {
    degraded("check", error);
    return { locked: memory, mode: "memory-only" };
  }
}

export async function recordFailedLogin(key: string, deps: LoginLimiterDeps = {}): Promise<void> {
  recordLoginFailure(key); // memory first, always
  try {
    const db = await databaseContext(key, deps);
    if (!db) return;
    await rateLimitHit(db.client, {
      bucket,
      scope: "ip",
      subject: db.subject,
      limit: perIp,
      windowSeconds,
    });
    await rateLimitHit(db.client, {
      bucket,
      scope: "global",
      subject: GLOBAL_SUBJECT,
      limit: global,
      windowSeconds,
    });
  } catch (error) {
    degraded("record", error);
  }
}

export async function clearFailedLogins(key: string, deps: LoginLimiterDeps = {}): Promise<void> {
  clearLoginFailures(key);
  try {
    const db = await databaseContext(key, deps);
    if (db) await rateLimitClear(db.client, { bucket, subject: db.subject });
  } catch (error) {
    degraded("clear", error);
  }
}

export type LimiterHealth =
  | { mode: "database"; reason: null }
  | { mode: "memory-only"; reason: "not-configured" | "database-error" };

/** For the /admin notice: can the database limiter be used right now? (Read-only probe.) */
export async function probeLoginLimiter(deps: LoginLimiterDeps = {}): Promise<LimiterHealth> {
  try {
    const db = await databaseContext("probe", deps);
    if (!db) return { mode: "memory-only", reason: "not-configured" };
    await rateLimitStatus(db.client, {
      bucket,
      scope: "global",
      subject: GLOBAL_SUBJECT,
      windowSeconds,
    });
    return { mode: "database", reason: null };
  } catch (error) {
    degraded("probe", error);
    return { mode: "memory-only", reason: "database-error" };
  }
}
