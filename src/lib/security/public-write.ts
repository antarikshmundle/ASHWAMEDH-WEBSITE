import type { SupabaseClient } from "@supabase/supabase-js";
import { privacyNotice as approvedNotice, type PrivacyNotice } from "@/data/privacy";
import { validateConsent, type ConsentRecord } from "@/lib/privacy/consent";
import {
  canonicalIp,
  ipInNetworks,
  parseTrustedNetworks,
  rateLimitIpKey,
  type TrustedNetworks,
} from "./cidr";
import { clientIp } from "./client-ip";
import { databaseConfigured } from "./database";
import { PUBLIC_FORM_LIMITS, PUBLIC_WRITE_WINDOW_SECONDS, type PublicForm } from "./limits";
import { publicWriteHit, rateLimitHashSecret, rateLimitSubject } from "./rate-limit";
import {
  TURNSTILE_RESPONSE_FIELD,
  allowedHostnames,
  turnstileSecret,
  turnstileSiteKey,
  verifyTurnstile,
  type TurnstileDeps,
} from "./turnstile";

/**
 * The guard every future public form submission goes through (Phase 0 foundation). No public
 * form exists in Phase 0, and `publicWritesStatus()` is unavailable until ALL of these hold:
 *   PUBLIC_WRITES_ENABLED === "true" · a build-time Turnstile site key · TURNSTILE_SECRET_KEY ·
 *   a valid TURNSTILE_ALLOWED_HOSTNAMES · RATE_LIMIT_HASH_SECRET (≥ 32) · the CMS database ·
 *   an APPROVED privacy notice (src/data/privacy.ts — null today).
 *
 * Order (cheap and local first; nothing is counted for a request that fails earlier):
 *   1. availability  2. honeypot  3. payload size / no files  4. consent  5. client address
 *   6. Turnstile  7. database rate limit (per-IP, then global)  → the caller writes.
 * Every failure is generic for the user; logs never contain form contents, addresses or secrets.
 * Any database error REJECTS (fail closed).
 */

type Env = Partial<Record<string, string | undefined>>;

export const HONEYPOT_FIELD = "company_website";
export const MAX_PUBLIC_PAYLOAD_CHARS = 20_000;

export type PublicWriteRequirement =
  | "PUBLIC_WRITES_ENABLED"
  | "NEXT_PUBLIC_TURNSTILE_SITE_KEY"
  | "TURNSTILE_SECRET_KEY"
  | "TURNSTILE_ALLOWED_HOSTNAMES"
  | "RATE_LIMIT_HASH_SECRET"
  | "CMS_DATABASE"
  | "APPROVED_PRIVACY_NOTICE";

export interface PublicWritesStatus {
  available: boolean;
  missing: PublicWriteRequirement[];
}

export function publicWritesStatus(
  env: Env = process.env,
  notice: PrivacyNotice | null = approvedNotice,
  siteKey: string | null = turnstileSiteKey(),
): PublicWritesStatus {
  const missing: PublicWriteRequirement[] = [];
  if (env.PUBLIC_WRITES_ENABLED?.trim() !== "true") missing.push("PUBLIC_WRITES_ENABLED");
  if (!siteKey) missing.push("NEXT_PUBLIC_TURNSTILE_SITE_KEY");
  if (!turnstileSecret(env)) missing.push("TURNSTILE_SECRET_KEY");
  if (allowedHostnames(env).length === 0) missing.push("TURNSTILE_ALLOWED_HOSTNAMES");
  if (!rateLimitHashSecret(env)) missing.push("RATE_LIMIT_HASH_SECRET");
  if (!databaseConfigured(env)) missing.push("CMS_DATABASE");
  if (!notice) missing.push("APPROVED_PRIVACY_NOTICE");
  return { available: missing.length === 0, missing };
}

/* ---------- trusted networks (logged once per distinct configuration, never the values) ---------- */

let lastLogged: string | undefined;
export function trustedNetworks(env: Env = process.env): TrustedNetworks {
  const raw = env.RATE_LIMIT_HIGH_TRUST_NETWORKS;
  const parsed = parseTrustedNetworks(raw);
  if (parsed.status === "invalid" && lastLogged !== raw) {
    lastLogged = raw;
    console.error(
      `[security] RATE_LIMIT_HIGH_TRUST_NETWORKS invalid (entry ${parsed.entry}: ${parsed.error}): trusted networks disabled`,
    );
  }
  return parsed;
}

/* ---------- the guard ---------- */

export type PublicWriteFailure =
  "unavailable" | "rejected" | "payload" | "consent" | "verification" | "rate-limited";

export type PublicWriteResult =
  | { ok: true; consent: ConsentRecord; trustedNetwork: boolean }
  | { ok: false; reason: PublicWriteFailure; message: string; retryAt?: string };

const MESSAGES: Record<PublicWriteFailure, string> = {
  unavailable: "This form is temporarily unavailable. Please try again later.",
  rejected: "Your submission could not be accepted. Please try again.",
  payload: "Your submission is too long. Please shorten it and try again.",
  consent: "Please read the privacy notice and tick the consent box to continue.",
  verification: "We could not verify that you are not a bot. Please try again.",
  "rate-limited": "Too many submissions right now. Please try again later.",
};
const fail = (reason: PublicWriteFailure, retryAt?: string): PublicWriteResult => ({
  ok: false,
  reason,
  message: MESSAGES[reason],
  ...(retryAt ? { retryAt } : {}),
});

export interface PublicWriteDeps {
  env?: Env;
  notice?: PrivacyNotice | null;
  siteKey?: string | null;
  /** The service-role client; called only after every local check has passed. */
  client: () => SupabaseClient;
  turnstile?: TurnstileDeps;
  now?: Date;
}

export async function guardPublicWrite(
  input: { form: PublicForm; data: FormData; headers: Headers },
  deps: PublicWriteDeps,
): Promise<PublicWriteResult> {
  const env = deps.env ?? process.env;
  const notice = deps.notice === undefined ? approvedNotice : deps.notice;
  const siteKey = deps.siteKey === undefined ? turnstileSiteKey() : deps.siteKey;

  // 1. Everything configured and the privacy notice approved.
  if (!publicWritesStatus(env, notice, siteKey).available) return fail("unavailable");

  // 2. Honeypot: an invisible field people leave empty.
  const honeypot = input.data.get(HONEYPOT_FIELD);
  if (typeof honeypot === "string" && honeypot.trim() !== "") return fail("rejected");

  // 3. Payload: text only (no files in Phase 0 forms), bounded size.
  let size = 0;
  for (const [key, value] of input.data.entries()) {
    if (typeof value !== "string") return fail("payload");
    size += key.length + value.length;
    if (size > MAX_PUBLIC_PAYLOAD_CHARS) return fail("payload");
  }

  // 4. Consent to the CURRENT approved notice.
  const consent = validateConsent(input.data, notice, deps.now);
  if (!consent.ok) return fail("consent");

  // 5. Client address (production: cf-connecting-ip only).
  const ip = clientIp(input.headers, env);
  if (!ip) return fail("rejected");
  const ipText = canonicalIp(ip);

  // 6. Turnstile — before any counting, so requests without a valid token cannot use up a shared
  //    campus address's budget.
  const verified = await verifyTurnstile(
    {
      token: input.data.get(TURNSTILE_RESPONSE_FIELD),
      expectedAction: input.form,
      remoteIp: ipText,
    },
    { ...deps.turnstile, env },
  );
  if (!verified.ok) return fail("verification");

  // 7. Rate limits: the higher per-IP limit only inside valid trusted networks; global always.
  //    The per-IP counter is keyed by rateLimitIpKey (IPv4 address / IPv6 /64); the trusted-network
  //    check and Turnstile's remoteip use the full address.
  const limits = PUBLIC_FORM_LIMITS[input.form];
  const trusted = trustedNetworks(env);
  const trustedNetwork = trusted.status === "ok" && ipInNetworks(ip, trusted.networks);
  try {
    const secret = rateLimitHashSecret(env)!; // checked in step 1
    const result = await publicWriteHit(deps.client(), {
      bucket: input.form,
      ipSubject: await rateLimitSubject(secret, input.form, rateLimitIpKey(ip)),
      ipLimit: trustedNetwork ? limits.trustedPerIp : limits.perIp,
      globalLimit: limits.global,
      windowSeconds: PUBLIC_WRITE_WINDOW_SECONDS,
    });
    if (!result.allowed) return fail("rate-limited", result.resetAt);
  } catch (error) {
    console.error(`[security] public write rate limit unavailable: ${(error as Error).message}`);
    return fail("unavailable");
  }
  return { ok: true, consent: consent.record, trustedNetwork };
}
