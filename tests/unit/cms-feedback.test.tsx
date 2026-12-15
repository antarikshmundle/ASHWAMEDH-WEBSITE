import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrivacyNotice } from "@/data/privacy";
import { toFeedbackView } from "@/lib/cms/feedback-view";
import {
  PUBLISH_CONSENT_FIELD,
  canPublish,
  validateFeedback,
  validateModeration,
} from "@/lib/feedback";
import { CONSENT_FIELD, CONSENT_VERSION_FIELD } from "@/lib/privacy/consent";
import { FUTURE_POLICIES, RETENTION_POLICIES } from "@/lib/cms/retention";
import { HONEYPOT_FIELD } from "@/lib/security/public-write";
import { TURNSTILE_RESPONSE_FIELD } from "@/lib/security/turnstile";

/** Feedback (Feature 6): validation, submission, moderation / publication, pages and privacy. */

const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("validation", () => {
  it("rating 1 – 5; optional event and comment; publication permission only with a comment", () => {
    expect(
      validateFeedback({
        rating: "5",
        eventSlug: "zero-code",
        comment: "  Great event!\r\n\n\n\nWell run. ",
        publishConsent: "on",
      }),
    ).toEqual({
      ok: true,
      payload: {
        rating: 5,
        event_slug: "zero-code",
        comment: "Great event!\n\nWell run.",
        publish_consent: true,
      },
    });
    expect(
      validateFeedback({ rating: "3", eventSlug: "", comment: "  ", publishConsent: "on" }),
    ).toEqual({
      ok: true,
      payload: { rating: 3, event_slug: null, comment: null, publish_consent: false },
    });
    expect(
      validateFeedback({ rating: "4", eventSlug: null, comment: "Nice", publishConsent: null }),
    ).toMatchObject({ payload: { publish_consent: false } });
  });

  it("refuses bad ratings, unknown events, long comments and odd consent values", () => {
    for (const rating of ["0", "6", "4.5", "", "five", null, 5])
      expect(
        validateFeedback({ rating, eventSlug: "", comment: "", publishConsent: "" }).ok,
        String(rating),
      ).toBe(false);
    const bad = validateFeedback({
      rating: "9",
      eventSlug: "made-up-event",
      comment: "x".repeat(1001),
      publishConsent: "maybe",
    });
    expect(Object.keys(!bad.ok ? bad.errors : {}).sort()).toEqual([
      "comment",
      "eventSlug",
      "publishConsent",
      "rating",
    ]);
  });

  it("moderation: known status and a note of at most 500 characters", () => {
    expect(validateModeration({ status: "reviewed", note: " ok " })).toEqual({
      ok: true,
      payload: { status: "reviewed", admin_note: "ok" },
    });
    const bad = validateModeration({ status: "published", note: "x".repeat(501) });
    expect(Object.keys(!bad.ok ? bad.errors : {}).sort()).toEqual(["note", "status"]);
  });

  it("publishable = the author allowed it + a comment + reviewed (the database's rule)", () => {
    expect(canPublish({ publishConsent: true, comment: "Good", status: "reviewed" })).toBe(true);
    expect(canPublish({ publishConsent: false, comment: "Good", status: "reviewed" })).toBe(false);
    expect(canPublish({ publishConsent: true, comment: null, status: "reviewed" })).toBe(false);
    expect(canPublish({ publishConsent: true, comment: "Good", status: "new" })).toBe(false);
    expect(canPublish({ publishConsent: true, comment: "Good", status: "flagged" })).toBe(false);
  });

  it("retention: no policy is invented — Feedback is listed as an owner decision, nothing purged", () => {
    expect(RETENTION_POLICIES.map((p) => p.id)).not.toContain("feedback");
    const feedback = FUTURE_POLICIES.find((p) => p.label === "Feedback");
    expect(feedback?.policy).toMatch(/not decided by the owner/);
    expect(feedback?.policy).toMatch(/nothing is purged automatically/);
  });
});

/* ---------- mocks ---------- */

class Redirect extends Error {}
let signedIn = true;
vi.mock("@/lib/admin/auth", () => ({
  requireAdmin: async () => {
    if (!signedIn) throw new Redirect("/admin/login");
    return { sub: "admin" };
  },
}));
const updateTag = vi.fn();
vi.mock("next/cache", () => ({ updateTag: (t: string) => updateTag(t) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/script", () => ({ default: () => null }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

type Reply = { data: unknown; error: { message: string; code?: string } | null };
interface Call {
  table: string;
  op: string;
  select?: string;
  payload?: unknown;
  filters: [string, unknown][];
  tags?: string[];
  limit?: number;
}
const calls: Call[] = [];
const rpcCalls: [string, unknown][] = [];
let respond: (call: Call) => Reply;
let rpcRespond: (fn: string) => Reply;
const query = (table: string, tags?: string[]) => {
  const call: Call = { table, op: "select", filters: [], tags };
  const b = {
    select: (s?: string) => {
      if (call.op === "select") call.select = s;
      return b;
    },
    insert: (p: unknown) => ((call.op = "insert"), (call.payload = p), b),
    update: (p: unknown) => ((call.op = "update"), (call.payload = p), b),
    delete: () => ((call.op = "delete"), b),
    eq: (c: string, v: unknown) => (call.filters.push([c, v]), b),
    order: () => b,
    limit: (n: number) => ((call.limit = n), b),
    maybeSingle: () => b,
    then: (resolve: (r: Reply) => unknown) => {
      calls.push(call);
      return Promise.resolve(respond(call)).then(resolve);
    },
  };
  return b;
};
const client = {
  from: (t: string) => query(t),
  rpc: async (fn: string, args: unknown) => (rpcCalls.push([fn, args]), rpcRespond(fn)),
};
vi.mock("@/lib/cms/server", () => ({
  cmsAdminClient: () => ({
    client,
    credentials: { url: "https://x.supabase.co", serviceRoleKey: "k" },
  }),
  cmsPublicReadClient: (tags: string[]) => ({
    client: { from: (t: string) => query(t, tags) },
    credentials: { url: "https://x.supabase.co", serviceRoleKey: "k" },
  }),
}));

const NOW = new Date("2026-12-10T06:00:00Z");
const notice: PrivacyNotice = {
  version: "2027-01",
  effectiveDate: "2027-01-01",
  sections: [{ heading: "Test", paragraphs: ["Test only."] }],
};
const ENV = {
  NODE_ENV: "production",
  PUBLIC_WRITES_ENABLED: "true",
  TURNSTILE_SECRET_KEY: "turnstile-secret",
  TURNSTILE_ALLOWED_HOSTNAMES: "ashwamedh.example.org",
  RATE_LIMIT_HASH_SECRET: "h".repeat(40),
  CMS_CONTENT_SOURCE: "database",
  SUPABASE_URL: "https://abcdefghijklmnop.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key-for-tests-only",
};
const turnstile = (success = true, action = "feedback") =>
  vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          success,
          action,
          hostname: "ashwamedh.example.org",
          challenge_ts: new Date(NOW.getTime() - 5_000).toISOString(),
        }),
      ),
  );
const submission = (over: Record<string, string | null> = {}) => {
  const fields: Record<string, string | null> = {
    rating: "4",
    eventSlug: "zero-code",
    comment: "Well organised.",
    [PUBLISH_CONSENT_FIELD]: "on",
    [HONEYPOT_FIELD]: "",
    [CONSENT_FIELD]: "on",
    [CONSENT_VERSION_FIELD]: notice.version,
    [TURNSTILE_RESPONSE_FIELD]: "token",
    ...over,
  };
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== null) data.set(k, v);
  return data;
};
const settingsOn = (c: Call): Reply =>
  c.table === "feedback_settings"
    ? { data: { accepting_submissions: true }, error: null }
    : { data: null, error: null };

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  rpcCalls.length = 0;
  signedIn = true;
  respond = settingsOn;
  rpcRespond = () => ({
    data: { allowed: true, reason: null, reset_at: "2026-12-10T06:10:00Z" },
    error: null,
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("@/data/privacy");
});

async function submit(
  data: FormData,
  opts: { notice?: PrivacyNotice | null; fetch?: ReturnType<typeof turnstile> } = {},
) {
  const { submitFeedback } = await import("@/lib/cms/feedback");
  const fetchMock = opts.fetch ?? turnstile();
  const result = await submitFeedback(data, new Headers({ "cf-connecting-ip": "203.0.113.9" }), {
    env: ENV,
    notice: opts.notice === undefined ? notice : opts.notice,
    siteKey: "site-key",
    client: () => client as unknown as SupabaseClient,
    turnstile: { fetch: fetchMock as unknown as typeof fetch, now: () => NOW.getTime() },
    now: NOW,
  });
  return { result, fetchMock };
}
const inserts = () => calls.filter((c) => c.op === "insert");

describe("public submission", () => {
  it("today: closed — no approved privacy notice; nothing verified, counted or written", async () => {
    const { result, fetchMock } = await submit(submission(), { notice: null });
    expect(result).toEqual({ ok: false, error: expect.stringContaining("not open") });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpcCalls).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("with the real defaults (no test overrides) submissions are refused", async () => {
    const { submitFeedback } = await import("@/lib/cms/feedback");
    const result = await submitFeedback(
      submission(),
      new Headers({ "cf-connecting-ip": "203.0.113.9" }),
      { client: () => client as unknown as SupabaseClient },
    );
    expect(result.ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it("invalid fields: errors per field, before Turnstile or any counting", async () => {
    const { result, fetchMock } = await submit(submission({ rating: "7" }));
    expect(result).toMatchObject({ ok: false, errors: { rating: expect.any(String) } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpcCalls).toEqual([]);
  });

  it("honeypot, missing consent, failed or wrong-form Turnstile, rate limit, switch off: refused", async () => {
    expect((await submit(submission({ [HONEYPOT_FIELD]: "x" }))).result.ok).toBe(false);
    expect((await submit(submission({ [CONSENT_FIELD]: null }))).result).toMatchObject({
      error: expect.stringContaining("consent"),
    });
    expect((await submit(submission(), { fetch: turnstile(false) })).result.ok).toBe(false);
    // A Help Desk token cannot be replayed on the feedback form.
    expect((await submit(submission(), { fetch: turnstile(true, "help-desk") })).result.ok).toBe(
      false,
    );
    expect(rpcCalls).toEqual([]);
    rpcRespond = () => ({ data: { allowed: false, reason: "global", reset_at: "x" }, error: null });
    expect((await submit(submission())).result).toMatchObject({
      error: expect.stringContaining("Too many"),
    });
    rpcRespond = () => ({ data: { allowed: true, reason: null, reset_at: "x" }, error: null });
    respond = (c) =>
      c.table === "feedback_settings"
        ? { data: { accepting_submissions: false }, error: null }
        : { data: null, error: null };
    expect((await submit(submission())).result).toMatchObject({
      error: expect.stringContaining("not open"),
    });
    expect(inserts()).toEqual([]);
  });

  it("accepted: the feedback bucket, a private entry with consent — no name, contact or IP", async () => {
    const { result } = await submit(submission());
    expect(result).toEqual({ ok: true });
    expect(rpcCalls).toEqual([
      [
        "cms_public_write_hit",
        expect.objectContaining({ p_bucket: "feedback", p_ip_limit: 5, p_global_limit: 1000 }),
      ],
    ]);
    expect(inserts()).toEqual([
      expect.objectContaining({
        table: "feedback_entries",
        payload: {
          rating: 4,
          event_slug: "zero-code",
          comment: "Well organised.",
          publish_consent: true,
          consent_version: "2027-01",
          consented_at: NOW.toISOString(),
        },
      }),
    ]);
    // Never published or reviewed by the submitter.
    expect(JSON.stringify(inserts())).not.toMatch(/is_published|status|203\.0\.113\.9/);
  });

  it("a database error fails without logging the feedback", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    respond = (c) =>
      c.table === "feedback_settings"
        ? { data: { accepting_submissions: true }, error: null }
        : {
            data: null,
            error: { message: "Failing row contains (Well organised.)", code: "23514" },
          };
    expect((await submit(submission())).result).toMatchObject({
      ok: false,
      error: expect.stringContaining("could not be saved"),
    });
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("23514");
    expect(logged).not.toMatch(/Well organised/);
    log.mockRestore();
  });

  it("the public Server Action uses the same path", async () => {
    const { submitFeedbackAction } = await import("@/app/feedback/actions");
    expect(await submitFeedbackAction(null, submission())).toMatchObject({ ok: false });
    expect(await submitFeedbackAction(null, "x" as unknown as FormData)).toMatchObject({
      ok: false,
    });
    expect(calls).toEqual([]);
  });
});

describe("published feedback (public read)", () => {
  it("only published entries with a comment; only rating, event, comment and publication time", async () => {
    const { buildPublicFeedback } = await import("@/lib/cms/feedback");
    expect(
      buildPublicFeedback([
        {
          rating: 5,
          event_slug: "zero-code",
          comment: "Great",
          published_at: "2026-12-09T10:00:00Z",
          is_published: true,
          publish_consent: true,
          status: "reviewed",
        },
        {
          rating: 5,
          event_slug: null,
          comment: "Draft",
          published_at: null,
          is_published: false,
          publish_consent: true,
          status: "reviewed",
        },
        {
          rating: 3,
          event_slug: "made-up",
          comment: "Ok",
          published_at: "2026-12-09T11:00:00Z",
          is_published: true,
          publish_consent: true,
          status: "reviewed",
        },
      ]),
    ).toEqual([
      { rating: 5, eventName: "Zero Code", comment: "Great", publishedAt: "2026-12-09T10:00:00Z" },
      { rating: 3, eventName: null, comment: "Ok", publishedAt: "2026-12-09T11:00:00Z" },
    ]);
  });

  it("defence in depth: a row is dropped unless published, consented, reviewed, commented, timed and rated 1–5", async () => {
    const { buildPublicFeedback } = await import("@/lib/cms/feedback");
    type Row = Parameters<typeof buildPublicFeedback>[0][number];
    const VALID: Row = {
      rating: 4,
      event_slug: "zero-code",
      comment: "Well organised",
      published_at: "2026-12-09T10:00:00Z",
      is_published: true,
      publish_consent: true,
      status: "reviewed",
    };
    expect(buildPublicFeedback([VALID])).toHaveLength(1);
    const rejected: [string, Partial<Record<keyof Row, unknown>>][] = [
      ["consent false", { publish_consent: false }],
      ["consent missing", { publish_consent: undefined }],
      ["status new", { status: "new" }],
      ["status flagged", { status: "flagged" }],
      ["status unknown", { status: "approved" }],
      ["unpublished", { is_published: false }],
      ["published missing", { is_published: undefined }],
      ["comment null", { comment: null }],
      ["comment empty", { comment: "" }],
      ["comment blank", { comment: "   " }],
      ["comment not a string", { comment: 42 }],
      ["rating 0", { rating: 0 }],
      ["rating 6", { rating: 6 }],
      ["rating 9", { rating: 9 }],
      ["rating 2.5", { rating: 2.5 }],
      ["rating NaN", { rating: Number.NaN }],
      ["rating as text", { rating: "5" }],
      ["published_at null", { published_at: null }],
      ["published_at empty", { published_at: "" }],
      ["published_at blank", { published_at: "  " }],
      ["published_at not a date", { published_at: "x" }],
      ["published_at not a string", { published_at: 1765274400000 }],
    ];
    for (const [label, over] of rejected)
      expect(buildPublicFeedback([{ ...VALID, ...over } as Row]), label).toEqual([]);
    // The internal fields never reach the public DTO.
    const [shown] = buildPublicFeedback([VALID]);
    expect(Object.keys(shown!).sort()).toEqual(["comment", "eventName", "publishedAt", "rating"]);
    expect(shown).not.toHaveProperty("publish_consent");
    expect(shown).not.toHaveProperty("status");
    expect(JSON.stringify(shown)).not.toMatch(/publish_consent|status|reviewed/);
  });

  it("the query: published, consented and reviewed only; public columns (+ two internal checks); cached under cms:feedback, bounded", async () => {
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "database");
    respond = () => ({
      data: [
        {
          rating: 5,
          event_slug: "zero-code",
          comment: "Great",
          published_at: "2026-12-09T10:00:00Z",
          is_published: true,
          publish_consent: true,
          status: "reviewed",
        },
      ],
      error: null,
    });
    const { loadPublishedFeedback, PUBLIC_FEEDBACK_LIMIT } = await import("@/lib/cms/feedback");
    const result = await loadPublishedFeedback();
    expect(result).toEqual([
      { rating: 5, eventName: "Zero Code", comment: "Great", publishedAt: "2026-12-09T10:00:00Z" },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/publish_consent|status/);
    const call = calls.find((c) => c.table === "feedback_entries")!;
    expect(call.filters).toEqual([
      ["is_published", true],
      ["publish_consent", true],
      ["status", "reviewed"],
    ]);
    expect(call.tags).toEqual(["cms:feedback"]);
    expect(call.limit).toBe(PUBLIC_FEEDBACK_LIMIT);
    expect(call.select).toBe(
      "rating, event_slug, comment, published_at, is_published, publish_consent, status",
    );
    // Still never private columns.
    expect(call.select).not.toMatch(/\bid\b|admin_note|created_at|updated_at|ip|email|name/);
  });

  it("repository mode or before the migration: nothing; other errors are thrown", async () => {
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "repository");
    let svc = await import("@/lib/cms/feedback");
    expect(await svc.loadPublishedFeedback()).toEqual([]);
    expect(calls).toEqual([]);
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "database");
    respond = () => ({ data: null, error: { message: "missing", code: "PGRST205" } });
    svc = await import("@/lib/cms/feedback");
    expect(await svc.loadPublishedFeedback()).toEqual([]);
    vi.resetModules();
    respond = () => ({ data: null, error: { message: "down", code: "57P01" } });
    svc = await import("@/lib/cms/feedback");
    await expect(svc.loadPublishedFeedback()).rejects.toThrow(/published feedback failed/);
  });
});

describe("admin services and actions", () => {
  it("every action and service needs the admin session; nothing read or written without it", async () => {
    signedIn = false;
    const a = await import("@/app/admin/feedback/actions");
    for (const run of [
      () => a.moderateFeedbackAction(U(1), "v", { status: "reviewed" }),
      () => a.setFeedbackPublishedAction(U(1), "v", true),
      () => a.deleteFeedbackAction(U(1), "v"),
      () => a.setFeedbackAcceptingAction(true, "v"),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    const svc = await import("@/lib/cms/feedback");
    for (const run of [
      () => svc.listFeedbackForAdmin(),
      () => svc.moderateFeedback(U(1), "v", { status: "reviewed", note: "" }),
      () => svc.setFeedbackPublished(U(1), "v", true),
      () => svc.deleteFeedback(U(1), "v"),
      () => svc.setFeedbackAccepting(true, "v"),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    expect(calls).toEqual([]);
  });

  it("moderation never touches the author's words; version-checked; refreshes /feedback", async () => {
    const svc = await import("@/lib/cms/feedback");
    respond = () => ({ data: [{ id: U(1) }], error: null });
    expect(await svc.moderateFeedback(U(1), "v1", { status: "reviewed", note: " ok " })).toEqual({
      ok: true,
    });
    expect(calls[0]).toMatchObject({
      table: "feedback_entries",
      op: "update",
      payload: { status: "reviewed", admin_note: "ok" },
      filters: [
        ["id", U(1)],
        ["updated_at", "v1"],
      ],
    });
    expect(Object.keys(calls[0]!.payload as object).sort()).toEqual(["admin_note", "status"]);
    expect(updateTag).toHaveBeenCalledWith("cms:feedback");
    expect(await svc.moderateFeedback("bad id", "v1", { status: "new", note: "" })).toMatchObject({
      reason: "invalid",
    });
  });

  it("publish: only is_published is sent; the database's refusal is explained; stale → conflict", async () => {
    const svc = await import("@/lib/cms/feedback");
    respond = () => ({ data: [{ id: U(1) }], error: null });
    expect(await svc.setFeedbackPublished(U(1), "v1", true)).toEqual({ ok: true });
    expect(calls.at(-1)).toMatchObject({ payload: { is_published: true } });
    respond = () => ({ data: null, error: { message: "check", code: "23514" } });
    expect(await svc.setFeedbackPublished(U(1), "v1", true)).toMatchObject({
      ok: false,
      error: expect.stringContaining("author agreed to publish"),
    });
    respond = () => ({ data: [], error: null });
    expect(await svc.setFeedbackPublished(U(1), "old", false)).toMatchObject({
      reason: "conflict",
    });
    expect(await svc.deleteFeedback(U(1), "old")).toMatchObject({ reason: "conflict" });
    const a = await import("@/app/admin/feedback/actions");
    expect(await a.setFeedbackPublishedAction(U(1), "v", "yes")).toMatchObject({
      reason: "invalid",
    });
  });

  it("the switch: version-checked, refreshes /feedback", async () => {
    const a = await import("@/app/admin/feedback/actions");
    expect(await a.setFeedbackAcceptingAction(1, "v")).toMatchObject({ reason: "invalid" });
    respond = () => ({ data: [{ id: 1 }], error: null });
    expect(await a.setFeedbackAcceptingAction(true, "v1")).toEqual({ ok: true });
    expect(calls.at(-1)).toMatchObject({
      table: "feedback_settings",
      payload: { accepting_submissions: true },
    });
    expect(updateTag).toHaveBeenCalledWith("cms:feedback");
  });

  it("before the migration the admin list is null; other errors are thrown", async () => {
    const svc = await import("@/lib/cms/feedback");
    respond = () => ({ data: null, error: { message: "missing", code: "42P01" } });
    expect(await svc.listFeedbackForAdmin()).toBeNull();
    respond = () => ({ data: null, error: { message: "down", code: "57P01" } });
    await expect(svc.listFeedbackForAdmin()).rejects.toThrow(/feedback failed/);
  });
});

/* ---------- pages ---------- */

const OPEN_ENV = { ...ENV, NODE_ENV: "test", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site-key" };
async function renderPublicPage(open: boolean) {
  vi.resetModules();
  if (open) {
    for (const [k, v] of Object.entries(OPEN_ENV)) vi.stubEnv(k, v);
    vi.doMock("@/data/privacy", () => ({ privacyNotice: notice }));
  }
  const page = await import("@/app/feedback/page");
  return html(await page.default());
}
const published = (c: Call): Reply =>
  c.table === "feedback_entries"
    ? {
        data: [
          {
            rating: 4,
            event_slug: "zero-code",
            comment: "Loved the <b>energy</b>",
            published_at: "2026-12-09T10:00:00Z",
            is_published: true,
            publish_consent: true,
            status: "reviewed",
          },
        ],
        error: null,
      }
    : { data: { accepting_submissions: true }, error: null };

describe("public page", () => {
  it("today (repository mode): purpose, Help Desk link, 'not open' notice — no form, no feedback", async () => {
    const markup = await renderPublicPage(false);
    const t = text(markup);
    expect(t).toContain("Your feedback is private");
    expect(t).toContain("Online feedback is not open right now.");
    expect(markup).toContain('href="/help-desk"');
    expect(markup).not.toContain("<form");
    expect(markup).not.toContain("cf-turnstile-response");
    expect(t).not.toContain("What participants said");
    expect(t).not.toMatch(/upcoming/i);
  });

  it("open: rating, optional event and comment, separate publication box (unticked), consent, honeypot, Turnstile — no name or contact field", async () => {
    respond = settingsOn;
    const markup = await renderPublicPage(true);
    expect(markup).toContain("<form");
    for (const n of [1, 2, 3, 4, 5]) expect(markup).toContain(`name="rating" value="${n}"`);
    expect(markup).toContain("The festival in general");
    expect(markup).toContain('name="comment"');
    expect(markup).toContain(`name="${PUBLISH_CONSENT_FIELD}"`);
    expect(markup).not.toMatch(new RegExp(`name="${PUBLISH_CONSENT_FIELD}"[^>]*checked`));
    expect(markup).toContain(`name="${CONSENT_VERSION_FIELD}" value="2027-01"`);
    expect(markup).toContain(`name="${HONEYPOT_FIELD}"`);
    expect(markup).toContain(`name="${TURNSTILE_RESPONSE_FIELD}"`);
    expect(markup).not.toMatch(/name="(name|email|phone)"/);
  });

  it("published feedback: rating for screen readers, comment escaped, event and date — nothing else", async () => {
    respond = published;
    const markup = await renderPublicPage(true);
    const t = text(markup);
    expect(t).toContain("What participants said");
    expect(markup).toContain('aria-label="Rated 4 out of 5"');
    expect(markup).toContain("Loved the &lt;b&gt;energy&lt;/b&gt;");
    expect(t).toContain("Zero Code · 9 Dec 2026");
  });

  it("an unreadable published list never breaks the page (the section is left out)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    respond = (c) =>
      c.table === "feedback_entries"
        ? { data: null, error: { message: "down", code: "57P01" } }
        : { data: { accepting_submissions: false }, error: null };
    const t = text(await renderPublicPage(true));
    expect(t).toContain("Share your feedback");
    expect(t).not.toContain("What participants said");
    log.mockRestore();
  });

  it("Feedback is linked from the Contact page", async () => {
    vi.resetModules();
    const contact = await import("@/app/contact/page");
    expect(html(await contact.default())).toContain('href="/feedback"');
  });
});

describe("admin view", () => {
  const row = {
    id: U(1),
    rating: 4,
    event_slug: "zero-code",
    comment: "Well organised.",
    publish_consent: true,
    status: "new" as const,
    is_published: false,
    published_at: null,
    admin_note: null,
    created_at: "2026-12-01T04:30:00+00:00",
    updated_at: "2026-12-02T04:30:00+00:00",
  };

  it("manager: prerequisites, summary, publication rules explained, private entries cannot be published", async () => {
    const { FeedbackManager } = await import("@/components/admin/feedback-manager");
    const markup = html(
      <FeedbackManager
        settings={{
          accepting: false,
          version: "s1",
          missing: ["The privacy notice is not approved."],
        }}
        entries={[
          toFeedbackView(row),
          toFeedbackView({
            ...row,
            id: U(2),
            rating: 2,
            publish_consent: false,
            status: "reviewed",
          }),
        ]}
      />,
    );
    const t = text(markup);
    expect(t).toContain("Public submissions are disabled until every security prerequisite is met");
    expect(t).toContain("Accept feedback");
    expect(t).toContain(
      "2 in total, average rating 3.0 of 5 (admin only — never shown publicly), 0 published.",
    );
    expect(t).toContain("4 of 5 (Good) — Zero Code");
    expect(t).toContain("Mark it Reviewed (and save) before publishing.");
    expect(t).toContain("The author did not allow publication — this feedback stays private.");
    expect(markup.match(/<button[^>]*disabled=""[^>]*>Publish<\/button>/g)).toHaveLength(2);
  });

  it("the admin page lists unmet prerequisites by name only", async () => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
    respond = (c) =>
      c.table === "feedback_settings"
        ? { data: { accepting_submissions: false, updated_at: "s1" }, error: null }
        : { data: [], error: null };
    vi.resetModules();
    const page = await import("@/app/admin/feedback/page");
    const t = text(html(await page.default()));
    expect(t).toContain("privacy notice has not been approved");
    expect(t).not.toContain("turnstile-secret");
    expect(t).toContain("No feedback yet.");
  });
});
