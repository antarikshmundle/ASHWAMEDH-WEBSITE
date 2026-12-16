import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrivacyNotice } from "@/data/privacy";
import { privacyNotice } from "@/data/privacy";
import { CONSENT_FIELD, CONSENT_VERSION_FIELD, validateConsent } from "@/lib/privacy/consent";
import { PUBLIC_FORM_LIMITS, PUBLIC_WRITE_WINDOW_SECONDS } from "@/lib/security/limits";
import {
  HONEYPOT_FIELD,
  MAX_PUBLIC_PAYLOAD_CHARS,
  guardPublicWrite,
  publicWritesStatus,
} from "@/lib/security/public-write";
import { rateLimitSubject } from "@/lib/security/rate-limit";
import { TURNSTILE_RESPONSE_FIELD } from "@/lib/security/turnstile";

/**
 * Phase 0: the public-write guard. No public form exists yet; these tests pin the order of the
 * checks, fail-closed behaviour and that nothing is counted for a request that fails earlier.
 */

const NOW = new Date("2026-12-09T10:00:00Z");
const HASH_SECRET = "h".repeat(40);
const env = {
  NODE_ENV: "production",
  PUBLIC_WRITES_ENABLED: "true",
  TURNSTILE_SECRET_KEY: "turnstile-secret",
  TURNSTILE_ALLOWED_HOSTNAMES: "ashwamedh.example.org",
  RATE_LIMIT_HASH_SECRET: HASH_SECRET,
  CMS_CONTENT_SOURCE: "database",
  SUPABASE_URL: "https://abcdefghijklmnop.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key-for-tests-only",
};
const notice: PrivacyNotice = {
  version: "2027-01",
  effectiveDate: "2027-01-01",
  sections: [{ heading: "Test", paragraphs: ["Test only."] }],
};

const turnstileOk = () =>
  vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          success: true,
          action: "help-desk",
          hostname: "ashwamedh.example.org",
          challenge_ts: new Date(NOW.getTime() - 5_000).toISOString(),
        }),
      ),
  );
const turnstileFail = () => vi.fn(async () => new Response(JSON.stringify({ success: false })));

function rpcClient(
  result: unknown = { allowed: true, reason: null, reset_at: "2026-12-09T10:10:00Z" },
) {
  const rpc = vi.fn(async () =>
    result instanceof Error
      ? { data: null, error: { message: result.message } }
      : { data: result, error: null },
  );
  return { rpc, client: () => ({ rpc }) as unknown as SupabaseClient };
}

function form(over: Record<string, string | null> = {}) {
  const fields: Record<string, string | null> = {
    message: "Where is the help desk?",
    [CONSENT_FIELD]: "on",
    [CONSENT_VERSION_FIELD]: notice.version,
    [TURNSTILE_RESPONSE_FIELD]: "token",
    ...over,
  };
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== null) data.set(k, v);
  return data;
}
const headers = (ip = "203.0.113.9") => new Headers({ "cf-connecting-ip": ip });

async function run(
  data: FormData,
  opts: {
    env?: Record<string, string>;
    fetch?: ReturnType<typeof vi.fn>;
    rpc?: ReturnType<typeof rpcClient>;
    ip?: string;
  } = {},
) {
  const rpc = opts.rpc ?? rpcClient();
  const fetchMock = opts.fetch ?? turnstileOk();
  const result = await guardPublicWrite(
    { form: "help-desk", data, headers: headers(opts.ip) },
    {
      env: opts.env ?? env,
      notice,
      siteKey: "site-key",
      client: rpc.client,
      turnstile: { fetch: fetchMock as unknown as typeof fetch, now: () => NOW.getTime() },
      now: NOW,
    },
  );
  return { result, rpc, fetchMock };
}

afterEach(() => vi.restoreAllMocks());

describe("publicWritesStatus", () => {
  it("is available once everything is configured: the privacy notice v1.0 is approved", () => {
    expect(privacyNotice).not.toBeNull();
    expect(publicWritesStatus(env, privacyNotice, "site-key")).toEqual({
      available: true,
      missing: [],
    });
    // Without the notice the forms stay closed.
    expect(publicWritesStatus(env, null, "site-key")).toEqual({
      available: false,
      missing: ["APPROVED_PRIVACY_NOTICE"],
    });
  });

  it("lists every missing requirement", () => {
    expect(publicWritesStatus({}, null, null).missing).toEqual([
      "PUBLIC_WRITES_ENABLED",
      "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
      "TURNSTILE_SECRET_KEY",
      "TURNSTILE_ALLOWED_HOSTNAMES",
      "RATE_LIMIT_HASH_SECRET",
      "CMS_DATABASE",
      "APPROVED_PRIVACY_NOTICE",
    ]);
    expect(
      publicWritesStatus({ ...env, RATE_LIMIT_HASH_SECRET: "short" }, notice, "k").missing,
    ).toEqual(["RATE_LIMIT_HASH_SECRET"]);
  });
});

describe("guardPublicWrite", () => {
  it("accepts a valid submission and counts it with the hashed subject", async () => {
    const { result, rpc } = await run(form());
    expect(result).toEqual({
      ok: true,
      trustedNetwork: false,
      consent: { consent_version: notice.version, consented_at: NOW.toISOString() },
    });
    expect(rpc.rpc).toHaveBeenCalledTimes(1);
    expect(rpc.rpc).toHaveBeenCalledWith("cms_public_write_hit", {
      p_bucket: "help-desk",
      p_ip_subject: await rateLimitSubject(HASH_SECRET, "help-desk", "203.0.113.9"),
      p_ip_limit: PUBLIC_FORM_LIMITS["help-desk"].perIp,
      p_global_limit: PUBLIC_FORM_LIMITS["help-desk"].global,
      p_window_seconds: PUBLIC_WRITE_WINDOW_SECONDS,
    });
    expect(JSON.stringify(rpc.rpc.mock.calls)).not.toContain("203.0.113.9");
  });

  it("stays unavailable with no approved notice — nothing is verified or counted", async () => {
    const rpc = rpcClient();
    const fetchMock = turnstileOk();
    const result = await guardPublicWrite(
      { form: "help-desk", data: form(), headers: headers() },
      {
        env,
        notice: null,
        siteKey: "site-key",
        client: rpc.client,
        turnstile: { fetch: fetchMock as unknown as typeof fetch },
      },
    );
    expect(result).toMatchObject({ ok: false, reason: "unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpc.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["honeypot filled", { [HONEYPOT_FIELD]: "http://spam" }, "rejected"],
    ["payload too large", { message: "x".repeat(MAX_PUBLIC_PAYLOAD_CHARS) }, "payload"],
    ["consent not ticked", { [CONSENT_FIELD]: null }, "consent"],
    ["consent to an older notice", { [CONSENT_VERSION_FIELD]: "2026-01" }, "consent"],
  ])("%s: rejected before Turnstile and the rate limit", async (_label, over, reason) => {
    const { result, rpc, fetchMock } = await run(form(over));
    expect(result).toMatchObject({ ok: false, reason });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpc.rpc).not.toHaveBeenCalled();
  });

  it("refuses file uploads", async () => {
    const data = form();
    data.set("attachment", new Blob(["x"]), "x.txt");
    expect((await run(data)).result).toMatchObject({ ok: false, reason: "payload" });
  });

  it("rejects without a Cloudflare client address (x-forwarded-for is not trusted in production)", async () => {
    const rpc = rpcClient();
    const result = await guardPublicWrite(
      {
        form: "help-desk",
        data: form(),
        headers: new Headers({ "x-forwarded-for": "1.2.3.4", "x-real-ip": "1.2.3.4" }),
      },
      {
        env,
        notice,
        siteKey: "site-key",
        client: rpc.client,
        turnstile: { fetch: turnstileOk() as unknown as typeof fetch },
      },
    );
    expect(result).toMatchObject({ ok: false, reason: "rejected" });
    expect(rpc.rpc).not.toHaveBeenCalled();
  });

  it("a failed Turnstile check is never counted", async () => {
    const { result, rpc } = await run(form(), { fetch: turnstileFail() });
    expect(result).toMatchObject({ ok: false, reason: "verification" });
    expect(rpc.rpc).not.toHaveBeenCalled();
  });

  it("trusted network: higher per-IP limit, but Turnstile and the global limit still apply", async () => {
    const trustedEnv = { ...env, RATE_LIMIT_HIGH_TRUST_NETWORKS: "203.0.113.0/24" };
    const ok = await run(form(), { env: trustedEnv });
    expect(ok.result).toMatchObject({ ok: true, trustedNetwork: true });
    expect(ok.rpc.rpc).toHaveBeenCalledWith(
      "cms_public_write_hit",
      expect.objectContaining({
        p_ip_limit: PUBLIC_FORM_LIMITS["help-desk"].trustedPerIp,
        p_global_limit: PUBLIC_FORM_LIMITS["help-desk"].global,
      }),
    );

    const noToken = await run(form(), { env: trustedEnv, fetch: turnstileFail() });
    expect(noToken.result).toMatchObject({ ok: false, reason: "verification" });
    expect(noToken.rpc.rpc).not.toHaveBeenCalled();

    const global = await run(form(), {
      env: trustedEnv,
      rpc: rpcClient({ allowed: false, reason: "global", reset_at: "2026-12-09T10:10:00Z" }),
    });
    expect(global.result).toMatchObject({
      ok: false,
      reason: "rate-limited",
      retryAt: "2026-12-09T10:10:00Z",
    });
  });

  it("an invalid trusted list trusts nobody (and logs without the values)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result, rpc } = await run(form(), {
      env: { ...env, RATE_LIMIT_HIGH_TRUST_NETWORKS: "203.0.113.0/24,10.9.9.9/16" },
    });
    expect(result).toMatchObject({ ok: true, trustedNetwork: false });
    expect(rpc.rpc).toHaveBeenCalledWith(
      "cms_public_write_hit",
      expect.objectContaining({ p_ip_limit: PUBLIC_FORM_LIMITS["help-desk"].perIp }),
    );
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0])).not.toContain("10.9.9.9");
    expect(String(log.mock.calls[0])).not.toContain("203.0.113");
  });

  it("rate-limited per IP", async () => {
    const { result } = await run(form(), {
      rpc: rpcClient({ allowed: false, reason: "ip", reset_at: "2026-12-09T10:10:00Z" }),
    });
    expect(result).toMatchObject({ ok: false, reason: "rate-limited" });
  });

  it("fails closed on a database error, without logging the address or form contents", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result } = await run(form(), { rpc: rpcClient(new Error("connection refused")) });
    expect(result).toMatchObject({ ok: false, reason: "unavailable" });
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).not.toContain("203.0.113.9");
    expect(logged).not.toContain("help desk?");
  });
});

describe("validateConsent", () => {
  const data = (ticked: string | null, version: string | null) => {
    const d = new FormData();
    if (ticked !== null) d.set(CONSENT_FIELD, ticked);
    if (version !== null) d.set(CONSENT_VERSION_FIELD, version);
    return d;
  };
  it("is impossible without an approved notice", () => {
    expect(validateConsent(data("on", "2027-01"), null)).toEqual({
      ok: false,
      reason: "no-notice",
    });
  });
  it("requires the box ticked and the current version", () => {
    expect(validateConsent(data(null, "2027-01"), notice)).toEqual({
      ok: false,
      reason: "not-given",
    });
    expect(validateConsent(data("off", "2027-01"), notice)).toEqual({
      ok: false,
      reason: "not-given",
    });
    expect(validateConsent(data("on", "2026-01"), notice)).toEqual({
      ok: false,
      reason: "outdated",
    });
    expect(validateConsent(data("on", "2027-01"), notice, NOW)).toEqual({
      ok: true,
      record: { consent_version: "2027-01", consented_at: NOW.toISOString() },
    });
  });
});

describe("guardPublicWrite — IPv6 /64 subjects (M2)", () => {
  const sentSubject = async (ip: string) => {
    const { rpc, fetchMock } = await run(form(), { ip });
    const args = (rpc.rpc.mock.calls[0] as unknown as [string, { p_ip_subject: string }])[1];
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    return { subject: args.p_ip_subject, remoteIp: (init.body as URLSearchParams).get("remoteip") };
  };

  it("counts addresses of one /64 against one subject; Turnstile still gets the full address", async () => {
    const a = await sentSubject("2001:db8:1:2::1");
    const b = await sentSubject("2001:db8:1:2:abcd::9");
    expect(a.subject).toBe(b.subject);
    expect(a.subject).toBe(
      await rateLimitSubject(HASH_SECRET, "help-desk", "2001:0db8:0001:0002::/64"),
    );
    expect(a.remoteIp).toBe("2001:0db8:0001:0002:0000:0000:0000:0001");
    expect(b.remoteIp).toBe("2001:0db8:0001:0002:abcd:0000:0000:0009");
  });

  it("different /64 networks get different subjects; IPv4 unchanged", async () => {
    expect((await sentSubject("2001:db8:1:2::1")).subject).not.toBe(
      (await sentSubject("2001:db8:1:3::1")).subject,
    );
    const v4 = await sentSubject("203.0.113.9");
    expect(v4.subject).toBe(await rateLimitSubject(HASH_SECRET, "help-desk", "203.0.113.9"));
    expect(v4.remoteIp).toBe("203.0.113.9");
    expect((await sentSubject("::ffff:203.0.113.9")).subject).toBe(v4.subject);
  });
});
