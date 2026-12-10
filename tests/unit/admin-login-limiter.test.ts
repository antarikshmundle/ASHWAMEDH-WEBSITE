import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkLoginLock,
  clearFailedLogins,
  probeLoginLimiter,
  recordFailedLogin,
} from "@/lib/admin/login-limiter";
import { resetLoginThrottle } from "@/lib/admin/rate-limit";
import { clientIpKey } from "@/lib/security/client-ip";
import { rateLimitSubject } from "@/lib/security/rate-limit";

/**
 * Phase 0: the admin sign-in limiter = database counters ON TOP OF the 10.1 in-memory throttle.
 * A fake rpc client keeps counters in a Map (this is the unit level; the real SQL is covered by
 * the PGlite schema tests).
 */

const SECRET = "s".repeat(40);
const env = {
  RATE_LIMIT_HASH_SECRET: SECRET,
  CMS_CONTENT_SOURCE: "database",
  SUPABASE_URL: "https://abcdefghijklmnop.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key-for-tests-only",
};

function fakeDb(options: { fail?: boolean } = {}) {
  const counters = new Map<string, number>();
  const key = (a: Record<string, unknown>) => `${a.p_bucket}|${a.p_scope}|${a.p_subject}`;
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown> = {}) => {
    if (options.fail) return { data: null, error: { message: "database down" } };
    if (fn === "cms_rate_limit_status")
      return { data: { hits: counters.get(key(args)) ?? 0, reset_at: "x" }, error: null };
    if (fn === "cms_rate_limit_hit") {
      const hits = (counters.get(key(args)) ?? 0) + 1;
      counters.set(key(args), hits);
      return {
        data: { allowed: hits <= Number(args.p_limit), hits, limit: args.p_limit, reset_at: "x" },
        error: null,
      };
    }
    if (fn === "cms_rate_limit_clear") {
      counters.delete(`${args.p_bucket}|ip|${args.p_subject}`);
      return { data: null, error: null };
    }
    throw new Error(`unexpected ${fn}`);
  });
  return { counters, rpc, client: () => ({ rpc }) as unknown as SupabaseClient };
}

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetLoginThrottle();
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("admin sign-in limiter", () => {
  it("records failures in the database with a hashed subject, for both scopes", async () => {
    const db = fakeDb();
    await recordFailedLogin("198.51.100.7", { env, client: db.client });
    const subject = await rateLimitSubject(SECRET, "admin-login", "198.51.100.7");
    expect(db.counters.get(`admin-login|ip|${subject}`)).toBe(1);
    expect(db.counters.get("admin-login|global|global")).toBe(1);
    expect(JSON.stringify(db.rpc.mock.calls)).not.toContain("198.51.100.7");
  });

  it("locks when the DATABASE says locked even if this instance's memory does not", async () => {
    const db = fakeDb();
    const subject = await rateLimitSubject(SECRET, "admin-login", "198.51.100.7");
    db.counters.set(`admin-login|ip|${subject}`, 5); // failures recorded by other instances
    expect(await checkLoginLock("198.51.100.7", { env, client: db.client })).toEqual({
      locked: true,
      mode: "database",
    });
    expect(await checkLoginLock("198.51.100.8", { env, client: db.client })).toEqual({
      locked: false,
      mode: "database",
    });
    db.counters.set("admin-login|global|global", 50);
    expect((await checkLoginLock("198.51.100.8", { env, client: db.client })).locked).toBe(true);
  });

  it("locks when MEMORY says locked even if the database does not (union)", async () => {
    const db = fakeDb();
    for (let i = 0; i < 5; i++)
      await recordFailedLogin("198.51.100.7", { env, client: fakeDb().client });
    expect(await checkLoginLock("198.51.100.7", { env, client: db.client })).toEqual({
      locked: true,
      mode: "database",
    });
  });

  it("falls back to memory-only on a database error, and logs it", async () => {
    const db = fakeDb({ fail: true });
    for (let i = 0; i < 4; i++) await recordFailedLogin("198.51.100.7", { env, client: db.client });
    expect(await checkLoginLock("198.51.100.7", { env, client: db.client })).toEqual({
      locked: false,
      mode: "memory-only",
    });
    await recordFailedLogin("198.51.100.7", { env, client: db.client });
    expect(await checkLoginLock("198.51.100.7", { env, client: db.client })).toEqual({
      locked: true,
      mode: "memory-only",
    });
    expect(log).toHaveBeenCalled();
    expect(String(log.mock.calls[0])).toContain("memory-only");
    expect(JSON.stringify(log.mock.calls)).not.toContain("198.51.100.7");
  });

  it("is memory-only when not configured (no hash secret / no database)", async () => {
    const db = fakeDb();
    expect(
      await checkLoginLock("k", { env: { ...env, RATE_LIMIT_HASH_SECRET: "" }, client: db.client }),
    ).toEqual({
      locked: false,
      mode: "memory-only",
    });
    expect(
      await checkLoginLock("k", {
        env: { ...env, CMS_CONTENT_SOURCE: "repository" },
        client: db.client,
      }),
    ).toEqual({
      locked: false,
      mode: "memory-only",
    });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("a successful sign-in clears this address's counters, not the global one", async () => {
    const db = fakeDb();
    await recordFailedLogin("198.51.100.7", { env, client: db.client });
    await clearFailedLogins("198.51.100.7", { env, client: db.client });
    const subject = await rateLimitSubject(SECRET, "admin-login", "198.51.100.7");
    expect(db.counters.has(`admin-login|ip|${subject}`)).toBe(false);
    expect(db.counters.get("admin-login|global|global")).toBe(1);
  });

  it("probeLoginLimiter reports database / not-configured / database-error", async () => {
    expect(await probeLoginLimiter({ env, client: fakeDb().client })).toEqual({
      mode: "database",
      reason: null,
    });
    expect(await probeLoginLimiter({ env: {}, client: fakeDb().client })).toEqual({
      mode: "memory-only",
      reason: "not-configured",
    });
    expect(await probeLoginLimiter({ env, client: fakeDb({ fail: true }).client })).toEqual({
      mode: "memory-only",
      reason: "database-error",
    });
  });

  it("KNOWN LIMITATION: concurrent attempts all pass the check before any failure is recorded", async () => {
    const db = fakeDb();
    const subject = await rateLimitSubject(SECRET, "admin-login", "198.51.100.7");
    db.counters.set(`admin-login|ip|${subject}`, 4); // one failure away from the lock
    const deps = { env, client: db.client };

    // Eight attempts check the lock at the same time (check-then-record, no reservation) …
    const checks = await Promise.all(
      Array.from({ length: 8 }, () => checkLoginLock("198.51.100.7", deps)),
    );
    expect(checks.every((c) => !c.locked)).toBe(true);
    // … each then fails its password check and records it.
    await Promise.all(Array.from({ length: 8 }, () => recordFailedLogin("198.51.100.7", deps)));

    expect(db.counters.get(`admin-login|ip|${subject}`)).toBe(12);
    expect((await checkLoginLock("198.51.100.7", deps)).locked).toBe(true);
  });
});

describe("admin sign-in limiter — IPv6 /64 client keys (M2)", () => {
  it("failures from different addresses in one /64 count against one client", async () => {
    const db = fakeDb();
    const deps = { env, client: db.client };
    const prod = { NODE_ENV: "production" };
    const keyOf = (ip: string) => clientIpKey(new Headers({ "cf-connecting-ip": ip }), prod);
    for (let i = 1; i <= 5; i++) await recordFailedLogin(keyOf(`2001:db8:1:2::${i}`), deps);
    expect(await checkLoginLock(keyOf("2001:db8:1:2:ffff::1"), deps)).toEqual({
      locked: true,
      mode: "database",
    });
    expect((await checkLoginLock(keyOf("2001:db8:1:3::1"), deps)).locked).toBe(false);
    const subject = await rateLimitSubject(SECRET, "admin-login", "2001:0db8:0001:0002::/64");
    expect(db.counters.get(`admin-login|ip|${subject}`)).toBe(5);
  });
});

describe("admin sign-in limiter — KNOWN LIMITATION for the global counter (M1)", () => {
  it("a concurrent burst from many clients passes the global check and exceeds 50", async () => {
    const db = fakeDb();
    db.counters.set("admin-login|global|global", 49); // one failure away from the global lock
    const deps = { env, client: db.client };
    const clients = Array.from({ length: 10 }, (_, i) => `198.51.100.${i + 1}`);

    const checks = await Promise.all(clients.map((c) => checkLoginLock(c, deps)));
    expect(checks.every((c) => !c.locked)).toBe(true); // nothing reserved before the attempt
    await Promise.all(clients.map((c) => recordFailedLogin(c, deps)));

    expect(db.counters.get("admin-login|global|global")).toBe(59); // above the threshold of 50
    expect((await checkLoginLock("198.51.100.200", deps)).locked).toBe(true); // the NEXT request
  });
});
