/**
 * Cloudflare Turnstile — server-side verification (Phase 0). Fails CLOSED: anything but a clean,
 * fresh, matching success is a rejection. No public form uses this yet.
 *
 * Configuration (docs/operations/runbook.md):
 *   NEXT_PUBLIC_TURNSTILE_SITE_KEY  build time — inlined into the client bundle by `next build`
 *   TURNSTILE_SECRET_KEY            runtime secret (Cloudflare secret), never logged
 *   TURNSTILE_ALLOWED_HOSTNAMES     runtime, comma-separated EXACT hostnames (no wildcards,
 *                                   schemes or ports). Any invalid entry disables the whole list.
 *                                   "localhost" is ignored in production.
 */

type Env = Partial<Record<string, string | undefined>>;

export const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_TIMEOUT_MS = 5_000;
export const TURNSTILE_MAX_TOKEN_LENGTH = 2048;
/** A token older than this is refused even if Cloudflare still accepts it. */
export const TURNSTILE_MAX_AGE_MS = 300_000;
/** Allowed clock skew for a challenge timestamp in the future. */
const MAX_FUTURE_SKEW_MS = 60_000;
/** The hidden input the widget fills. */
export const TURNSTILE_RESPONSE_FIELD = "cf-turnstile-response";

const HOSTNAME =
  /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** The exact hostname allowlist, or [] (fail closed) when unset or when any entry is invalid. */
export function allowedHostnames(env: Env = process.env): string[] {
  const entries = (env.TURNSTILE_ALLOWED_HOSTNAMES ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (entries.some((e) => !HOSTNAME.test(e))) return [];
  const production = env.NODE_ENV === "production";
  return [...new Set(entries)].filter((e) => !(production && e === "localhost"));
}

export function turnstileSecret(env: Env = process.env): string | null {
  return env.TURNSTILE_SECRET_KEY?.trim() || null;
}

/** The site key inlined at build time (server code sees the same build-time value). */
export function turnstileSiteKey(): string | null {
  return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || null;
}

export type TurnstileFailure =
  | "not-configured"
  | "missing-token"
  | "token-too-long"
  | "timeout"
  | "network"
  | "http-error"
  | "bad-response"
  | "rejected"
  | "action-mismatch"
  | "hostname-mismatch"
  | "stale";

export type TurnstileResult = { ok: true } | { ok: false; reason: TurnstileFailure };

export interface TurnstileDeps {
  env?: Env;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

interface SiteverifyResponse {
  success?: unknown;
  action?: unknown;
  hostname?: unknown;
  challenge_ts?: unknown;
  "error-codes"?: unknown;
}

export async function verifyTurnstile(
  input: { token: unknown; expectedAction: string; remoteIp?: string | null },
  deps: TurnstileDeps = {},
): Promise<TurnstileResult> {
  const env = deps.env ?? process.env;
  const secret = turnstileSecret(env);
  const hosts = allowedHostnames(env);
  if (!secret || hosts.length === 0) return { ok: false, reason: "not-configured" };

  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (!token) return { ok: false, reason: "missing-token" };
  if (token.length > TURNSTILE_MAX_TOKEN_LENGTH) return { ok: false, reason: "token-too-long" };

  const body = new URLSearchParams({ secret, response: token });
  if (input.remoteIp) body.set("remoteip", input.remoteIp);

  let response: Response;
  try {
    response = await (deps.fetch ?? fetch)(TURNSTILE_VERIFY_URL, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(deps.timeoutMs ?? TURNSTILE_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    const name = (error as { name?: string })?.name;
    return {
      ok: false,
      reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network",
    };
  }
  if (!response.ok) return { ok: false, reason: "http-error" };

  let result: SiteverifyResponse;
  try {
    result = (await response.json()) as SiteverifyResponse;
  } catch {
    return { ok: false, reason: "bad-response" };
  }
  if (!result || typeof result !== "object") return { ok: false, reason: "bad-response" };
  // A replayed token comes back as success: false ("timeout-or-duplicate").
  if (result.success !== true) return { ok: false, reason: "rejected" };
  if (result.action !== input.expectedAction) return { ok: false, reason: "action-mismatch" };
  if (typeof result.hostname !== "string" || !hosts.includes(result.hostname.toLowerCase()))
    return { ok: false, reason: "hostname-mismatch" };
  const issued = typeof result.challenge_ts === "string" ? Date.parse(result.challenge_ts) : NaN;
  const now = (deps.now ?? Date.now)();
  if (
    Number.isNaN(issued) ||
    now - issued > TURNSTILE_MAX_AGE_MS ||
    issued - now > MAX_FUTURE_SKEW_MS
  )
    return { ok: false, reason: "stale" };
  return { ok: true };
}
