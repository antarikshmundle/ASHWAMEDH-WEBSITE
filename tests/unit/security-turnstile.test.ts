import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TURNSTILE_MAX_AGE_MS,
  TURNSTILE_VERIFY_URL,
  allowedHostnames,
  verifyTurnstile,
} from "@/lib/security/turnstile";

/** Phase 0: Turnstile server-side verification fails closed. */

const SECRET = "test-turnstile-secret-value";
const NOW = Date.parse("2026-12-09T10:00:00Z");
const env = {
  TURNSTILE_SECRET_KEY: SECRET,
  TURNSTILE_ALLOWED_HOSTNAMES: "ashwamedh.example.org",
  NODE_ENV: "production",
};

const reply = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));
const success = (over: Record<string, unknown> = {}) => ({
  success: true,
  action: "help-desk",
  hostname: "ashwamedh.example.org",
  challenge_ts: new Date(NOW - 10_000).toISOString(),
  ...over,
});
const verify = (
  fetchMock: typeof fetch,
  over: Partial<Parameters<typeof verifyTurnstile>[0]> = {},
  e = env,
) =>
  verifyTurnstile(
    { token: "token-abc", expectedAction: "help-desk", remoteIp: "1.2.3.4", ...over },
    { env: e, fetch: fetchMock, now: () => NOW },
  );

afterEach(() => vi.restoreAllMocks());

describe("allowedHostnames", () => {
  it("accepts exact hostnames only; any invalid entry disables all", () => {
    expect(
      allowedHostnames({ TURNSTILE_ALLOWED_HOSTNAMES: "a.example.org, B.example.org" }),
    ).toEqual(["a.example.org", "b.example.org"]);
    for (const bad of [
      "*.example.org",
      "https://a.example.org",
      "a.example.org:443",
      "a.example.org/x",
    ]) {
      expect(
        allowedHostnames({ TURNSTILE_ALLOWED_HOSTNAMES: `ok.example.org,${bad}` }),
        bad,
      ).toEqual([]);
    }
  });

  it("drops localhost in production", () => {
    expect(
      allowedHostnames({ TURNSTILE_ALLOWED_HOSTNAMES: "localhost", NODE_ENV: "production" }),
    ).toEqual([]);
    expect(
      allowedHostnames({ TURNSTILE_ALLOWED_HOSTNAMES: "localhost", NODE_ENV: "development" }),
    ).toEqual(["localhost"]);
  });
});

describe("verifyTurnstile", () => {
  it("accepts a fresh, matching success and posts the secret to siteverify", async () => {
    const f = reply(success());
    expect(await verify(f as unknown as typeof fetch)).toEqual({ ok: true });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(TURNSTILE_VERIFY_URL);
    const body = init.body as URLSearchParams;
    expect(body.get("secret")).toBe(SECRET);
    expect(body.get("response")).toBe("token-abc");
    expect(body.get("remoteip")).toBe("1.2.3.4");
  });

  it("fails closed when not configured", async () => {
    const f = reply(success());
    expect(
      await verify(f as unknown as typeof fetch, {}, { ...env, TURNSTILE_SECRET_KEY: "" }),
    ).toEqual({
      ok: false,
      reason: "not-configured",
    });
    expect(
      await verify(f as unknown as typeof fetch, {}, { ...env, TURNSTILE_ALLOWED_HOSTNAMES: "" }),
    ).toEqual({ ok: false, reason: "not-configured" });
    expect(f).not.toHaveBeenCalled();
  });

  it("refuses missing and oversized tokens without calling Cloudflare", async () => {
    const f = reply(success());
    expect(await verify(f as unknown as typeof fetch, { token: null })).toMatchObject({
      reason: "missing-token",
    });
    expect(await verify(f as unknown as typeof fetch, { token: "x".repeat(2049) })).toMatchObject({
      reason: "token-too-long",
    });
    expect(f).not.toHaveBeenCalled();
  });

  it.each([
    [
      "rejected / duplicate token",
      { success: false, "error-codes": ["timeout-or-duplicate"] },
      "rejected",
    ],
    ["wrong action", { action: "feedback" }, "action-mismatch"],
    ["wrong hostname", { hostname: "evil.example.com" }, "hostname-mismatch"],
    ["suffix attack", { hostname: "ashwamedh.example.org.evil.com" }, "hostname-mismatch"],
    ["prefix attack", { hostname: "xashwamedh.example.org" }, "hostname-mismatch"],
    ["missing hostname", { hostname: undefined }, "hostname-mismatch"],
    [
      "stale token",
      { challenge_ts: new Date(NOW - TURNSTILE_MAX_AGE_MS - 1).toISOString() },
      "stale",
    ],
    ["future timestamp", { challenge_ts: new Date(NOW + 120_000).toISOString() }, "stale"],
    ["missing timestamp", { challenge_ts: undefined }, "stale"],
  ])("rejects: %s", async (_label, over, reason) => {
    expect(await verify(reply(success(over)) as unknown as typeof fetch)).toEqual({
      ok: false,
      reason,
    });
  });

  it("rejects HTTP errors and bad JSON", async () => {
    expect(await verify(reply(success(), 500) as unknown as typeof fetch)).toMatchObject({
      reason: "http-error",
    });
    const badJson = vi.fn(async () => new Response("not json", { status: 200 }));
    expect(await verify(badJson as unknown as typeof fetch)).toMatchObject({
      reason: "bad-response",
    });
    expect(await verify(reply(null) as unknown as typeof fetch)).toMatchObject({
      reason: "bad-response",
    });
  });

  it("rejects on network failure and on timeout", async () => {
    const network = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await verify(network as unknown as typeof fetch)).toMatchObject({ reason: "network" });

    const hanging = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
        }),
    );
    const result = await verifyTurnstile(
      { token: "token-abc", expectedAction: "help-desk" },
      { env, fetch: hanging as unknown as typeof fetch, now: () => NOW, timeoutMs: 20 },
    );
    expect(result).toEqual({ ok: false, reason: "timeout" });
  });

  it("never logs the secret", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    await verify(reply(success({ hostname: "evil.example.com" })) as unknown as typeof fetch);
    await verify(vi.fn(async () => Promise.reject(new Error("boom"))) as unknown as typeof fetch);
    for (const spy of spies)
      for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(SECRET);
  });
});
