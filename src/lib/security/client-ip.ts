import { parseIp, rateLimitIpKey, type ParsedIp } from "./cidr";

/**
 * The client address of a request (Phase 0).
 *
 * Production (Cloudflare Workers): ONLY `cf-connecting-ip`, which Cloudflare sets itself. Request
 * headers a client can send — `x-real-ip` (never set by Cloudflare) and `x-forwarded-for` — are
 * not trusted there. Development / tests: `cf-connecting-ip`, then the first `x-forwarded-for`
 * entry (a local proxy). `x-real-ip` is never read anywhere.
 */

type Env = Partial<Record<string, string | undefined>>;

export function clientIp(headers: Headers, env: Env = process.env): ParsedIp | null {
  const cloudflare = parseIp(headers.get("cf-connecting-ip"));
  if (cloudflare) return cloudflare;
  if (env.NODE_ENV === "production") return null;
  return parseIp(headers.get("x-forwarded-for")?.split(",")[0]);
}

/**
 * The rate-limit key of the client (admin sign-in throttle and its database counters): the full
 * IPv4 address, or the IPv6 /64 network (see rateLimitIpKey), or "unknown" (all unknown clients
 * share one key).
 */
export function clientIpKey(headers: Headers, env: Env = process.env): string {
  const ip = clientIp(headers, env);
  return ip ? rateLimitIpKey(ip) : "unknown";
}
