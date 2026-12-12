import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Database-backed rate limits (Phase 0) — thin, typed wrappers around the six service-role
 * functions in supabase/migrations/20261210130000_cms_rate_limits.sql. The caller passes the
 * service-role client (cmsAdminClient().client), so these are server-only in practice and easy to
 * test with a mock client. Every database error is thrown: callers decide fail-closed (public
 * writes) or fall back (admin sign-in → memory).
 *
 * Subjects are never raw addresses: `rateLimitSubject` is HMAC-SHA256(RATE_LIMIT_HASH_SECRET,
 * "v1|<bucket>|<ip key>") in lowercase hex, where the ip key is `rateLimitIpKey()` (src/lib/security/
 * cidr.ts): the full IPv4 address, or the IPv6 /64 network — so one IPv6 client cannot rotate
 * addresses inside its /64 for a fresh budget, at the cost of every device in that /64 sharing one
 * budget. The bucket is part of the input, so one client cannot be linked across forms. This is a
 * keyed hash (pseudonymisation): whoever holds the secret could recompute it for a candidate
 * address, so it is still personal data.
 */

type Env = Partial<Record<string, string | undefined>>;

export const MIN_HASH_SECRET_LENGTH = 32;
export const GLOBAL_SUBJECT = "global";

export const RATE_LIMIT_RPC = {
  hit: "cms_rate_limit_hit",
  publicWriteHit: "cms_public_write_hit",
  status: "cms_rate_limit_status",
  clear: "cms_rate_limit_clear",
  countExpired: "cms_count_expired_rate_limits",
  purge: "cms_purge_rate_limits",
} as const;

/** RATE_LIMIT_HASH_SECRET when it is at least 32 characters (after trimming), otherwise null. */
export function rateLimitHashSecret(env: Env = process.env): string | null {
  const secret = env.RATE_LIMIT_HASH_SECRET?.trim() ?? "";
  return secret.length >= MIN_HASH_SECRET_LENGTH ? secret : null;
}

export async function rateLimitSubject(
  secret: string,
  bucket: string,
  ipKey: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`v1|${bucket}|${ipKey}`));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface HitResult {
  allowed: boolean;
  hits: number;
  limit: number;
  resetAt: string;
}
export interface WriteHitResult {
  allowed: boolean;
  reason: "ip" | "global" | null;
  resetAt: string;
}

async function call<T>(client: SupabaseClient, fn: string, args?: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  return data as T;
}

export async function rateLimitHit(
  client: SupabaseClient,
  input: {
    bucket: string;
    scope: "ip" | "global";
    subject: string;
    limit: number;
    windowSeconds: number;
  },
): Promise<HitResult> {
  const r = await call<{ allowed: boolean; hits: number; limit: number; reset_at: string }>(
    client,
    RATE_LIMIT_RPC.hit,
    {
      p_bucket: input.bucket,
      p_scope: input.scope,
      p_subject: input.subject,
      p_limit: input.limit,
      p_window_seconds: input.windowSeconds,
    },
  );
  return { allowed: r.allowed, hits: r.hits, limit: r.limit, resetAt: r.reset_at };
}

export async function publicWriteHit(
  client: SupabaseClient,
  input: {
    bucket: string;
    ipSubject: string;
    ipLimit: number;
    globalLimit: number;
    windowSeconds: number;
  },
): Promise<WriteHitResult> {
  const r = await call<{ allowed: boolean; reason: "ip" | "global" | null; reset_at: string }>(
    client,
    RATE_LIMIT_RPC.publicWriteHit,
    {
      p_bucket: input.bucket,
      p_ip_subject: input.ipSubject,
      p_ip_limit: input.ipLimit,
      p_global_limit: input.globalLimit,
      p_window_seconds: input.windowSeconds,
    },
  );
  return { allowed: r.allowed, reason: r.reason, resetAt: r.reset_at };
}

export async function rateLimitStatus(
  client: SupabaseClient,
  input: { bucket: string; scope: "ip" | "global"; subject: string; windowSeconds: number },
): Promise<{ hits: number; resetAt: string }> {
  const r = await call<{ hits: number; reset_at: string }>(client, RATE_LIMIT_RPC.status, {
    p_bucket: input.bucket,
    p_scope: input.scope,
    p_subject: input.subject,
    p_window_seconds: input.windowSeconds,
  });
  return { hits: r.hits, resetAt: r.reset_at };
}

export async function rateLimitClear(
  client: SupabaseClient,
  input: { bucket: string; subject: string },
): Promise<void> {
  await call<null>(client, RATE_LIMIT_RPC.clear, {
    p_bucket: input.bucket,
    p_subject: input.subject,
  });
}

export async function countExpiredRateLimits(client: SupabaseClient): Promise<number> {
  return Number(await call<number>(client, RATE_LIMIT_RPC.countExpired));
}

export async function purgeRateLimits(client: SupabaseClient, batch: number): Promise<number> {
  return Number(await call<number>(client, RATE_LIMIT_RPC.purge, { p_batch: batch }));
}
