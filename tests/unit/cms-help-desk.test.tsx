import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrivacyNotice } from "@/data/privacy";
import { HONEYPOT_NAME } from "@/components/sections/help-desk-form";
import { toHelpRequestView } from "@/lib/cms/help-desk-view";
import {
  HELP_CATEGORIES,
  REFERENCE_PATTERN,
  cleanMultiline,
  newReference,
  replyMailto,
  validateHelpRequest,
  validateHelpUpdate,
} from "@/lib/help-desk";
import { CONSENT_FIELD, CONSENT_VERSION_FIELD } from "@/lib/privacy/consent";
import { HONEYPOT_FIELD } from "@/lib/security/public-write";
import { TURNSTILE_RESPONSE_FIELD } from "@/lib/security/turnstile";

/** Help Desk (Feature 5): validation, the public submission path, admin, pages and privacy. */

const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const VALID = {
  category: "registration",
  name: "  Asha   Patil ",
  email: " asha@example.com ",
  phone: "",
  eventSlug: "zero-code",
  message: "  How do I register\r\nfor the hackathon?\n\n\n\nThanks  ",
};

describe("validation", () => {
  it("a valid request is tidied: single spaces in the name, line breaks kept in the message", () => {
    expect(validateHelpRequest(VALID)).toEqual({
      ok: true,
      payload: {
        category: "registration",
        name: "Asha Patil",
        contact_email: "asha@example.com",
        contact_phone: null,
        event_slug: "zero-code",
        message: "How do I register\nfor the hackathon?\n\nThanks",
      },
    });
    expect(
      validateHelpRequest({ ...VALID, email: "", phone: "+91 98765 43210", eventSlug: "" }),
    ).toMatchObject({
      ok: true,
      payload: { contact_email: null, contact_phone: "+91 98765 43210", event_slug: null },
    });
  });

  it("refuses unknown topics and events, missing or invalid contact details, and bad lengths", () => {
    const bad = validateHelpRequest({
      category: "lost-and-found",
      name: "x".repeat(101),
      email: "not-an-email",
      phone: "call me",
      eventSlug: "made-up-event",
      message: "help",
    });
    expect(Object.keys(!bad.ok ? bad.errors : {}).sort()).toEqual(
      ["category", "email", "eventSlug", "message", "name", "phone"].sort(),
    );
    const noContact = validateHelpRequest({ ...VALID, email: " ", phone: "" });
    expect(!noContact.ok && noContact.errors.contact).toMatch(/e-mail address or a phone number/);
    const long = validateHelpRequest({ ...VALID, message: "x".repeat(2001) });
    expect(!long.ok && long.errors.message).toMatch(/2000/);
    for (const missing of [undefined, null, 42, ["a"]])
      expect(validateHelpRequest({ ...VALID, name: missing }).ok).toBe(false);
    expect(HELP_CATEGORIES.map((c) => c.value)).toEqual([
      "registration",
      "event-information",
      "schedule-venue",
      "technical",
      "accessibility",
      "other",
    ]);
  });

  it("control characters are removed from messages; tabs and line breaks stay", () => {
    expect(cleanMultiline("a\u0000b\u0007c\td‮e\nf")).toBe("abc\td‮e\nf");
  });

  it("admin update: a known status and a reply of at most 2000 characters (empty = none)", () => {
    expect(validateHelpUpdate({ status: "resolved", response: "  Called back.  " })).toEqual({
      ok: true,
      payload: { status: "resolved", response: "Called back." },
    });
    expect(validateHelpUpdate({ status: "new", response: "  " })).toMatchObject({
      payload: { response: null },
    });
    const bad = validateHelpUpdate({ status: "deleted", response: "x".repeat(2001) });
    expect(Object.keys(!bad.ok ? bad.errors : {}).sort()).toEqual(["response", "status"]);
  });

  it("references are HD- plus 8 Crockford characters (the database's pattern)", () => {
    for (let i = 0; i < 200; i++) expect(newReference()).toMatch(REFERENCE_PATTERN);
    expect(newReference((b) => b.fill(255))).toBe("HD-ZZZZZZZZ");
    expect(newReference((b) => b.fill(0))).toBe("HD-00000000");
    expect(new Set(Array.from({ length: 200 }, () => newReference())).size).toBe(200);
  });

  it("reply link: the admin's own mail program, subject with the reference, body = saved reply", () => {
    expect(replyMailto("asha@example.com", "HD-7K2M9QXA", "Hello & welcome\nSee you")).toBe(
      "mailto:asha@example.com?subject=ASHWAMEDH%202026%20Help%20Desk%20%E2%80%94%20HD-7K2M9QXA&body=Hello%20%26%20welcome%0ASee%20you",
    );
    expect(replyMailto("a+b@example.com", "HD-1", null)).toMatch(
      /^mailto:a%2Bb@example\.com\?subject=[^&]+$/,
    );
    expect(replyMailto(null, "HD-1", "x")).toBeNull();
    expect(replyMailto("javascript:alert(1)", "HD-1", null)).toBeNull();
  });

  it("the form's honeypot is the guard's field", () => {
    expect(HONEYPOT_NAME).toBe(HONEYPOT_FIELD);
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
const turnstile = (success = true) =>
  vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          success,
          action: "help-desk",
          hostname: "ashwamedh.example.org",
          challenge_ts: new Date(NOW.getTime() - 5_000).toISOString(),
        }),
      ),
  );
const submission = (over: Record<string, string | null> = {}) => {
  const fields: Record<string, string | null> = {
    category: "registration",
    name: "Asha Patil",
    email: "asha@example.com",
    phone: "",
    eventSlug: "zero-code",
    message: "How do I register for the hackathon?",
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

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  rpcCalls.length = 0;
  signedIn = true;
  respond = (c) =>
    c.table === "help_desk_settings"
      ? { data: { accepting_requests: true }, error: null }
      : { data: null, error: null };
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
  opts: {
    notice?: PrivacyNotice | null;
    fetch?: ReturnType<typeof turnstile>;
    reference?: () => string;
  } = {},
) {
  const { submitHelpRequest } = await import("@/lib/cms/help-desk");
  const fetchMock = opts.fetch ?? turnstile();
  const result = await submitHelpRequest(data, new Headers({ "cf-connecting-ip": "203.0.113.9" }), {
    env: ENV,
    notice: opts.notice === undefined ? notice : opts.notice,
    siteKey: "site-key",
    client: () => client as unknown as SupabaseClient,
    turnstile: { fetch: fetchMock as unknown as typeof fetch, now: () => NOW.getTime() },
    now: NOW,
    reference: opts.reference,
  });
  return { result, fetchMock };
}
const inserts = () => calls.filter((c) => c.op === "insert");

describe("public submission", () => {
  it("today: closed — no approved privacy notice; nothing is verified, counted or written", async () => {
    const { result, fetchMock } = await submit(submission(), { notice: null });
    expect(result).toEqual({ ok: false, error: expect.stringContaining("not open") });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpcCalls).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("with the real defaults (no test overrides) submissions are refused", async () => {
    const { submitHelpRequest } = await import("@/lib/cms/help-desk");
    const result = await submitHelpRequest(
      submission(),
      new Headers({ "cf-connecting-ip": "203.0.113.9" }),
      {
        client: () => client as unknown as SupabaseClient,
      },
    );
    expect(result.ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it("invalid fields: errors per field, before Turnstile or any counting", async () => {
    const { result, fetchMock } = await submit(submission({ email: "", message: "help" }));
    expect(result).toMatchObject({
      ok: false,
      errors: { contact: expect.any(String), message: expect.any(String) },
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpcCalls).toEqual([]);
  });

  it("honeypot, missing consent, failed Turnstile, rate limit: refused, nothing written", async () => {
    expect((await submit(submission({ [HONEYPOT_FIELD]: "http://spam" }))).result).toMatchObject({
      ok: false,
    });
    expect((await submit(submission({ [CONSENT_FIELD]: null }))).result).toMatchObject({
      ok: false,
      error: expect.stringContaining("consent"),
    });
    expect((await submit(submission({ [CONSENT_VERSION_FIELD]: "old" }))).result.ok).toBe(false);
    const bot = await submit(submission(), { fetch: turnstile(false) });
    expect(bot.result).toMatchObject({ ok: false, error: expect.stringContaining("verify") });
    expect(rpcCalls).toEqual([]); // nothing counted for an unverified request
    rpcRespond = () => ({ data: { allowed: false, reason: "ip", reset_at: "x" }, error: null });
    expect((await submit(submission())).result).toMatchObject({
      ok: false,
      error: expect.stringContaining("Too many"),
    });
    rpcRespond = () => ({ data: null, error: { message: "down" } });
    expect((await submit(submission())).result.ok).toBe(false); // fail closed
    expect(inserts()).toEqual([]);
  });

  it("the administrator's switch is read fresh after the guard; off → refused", async () => {
    respond = (c) =>
      c.table === "help_desk_settings"
        ? { data: { accepting_requests: false }, error: null }
        : { data: null, error: null };
    expect((await submit(submission())).result).toMatchObject({
      ok: false,
      error: expect.stringContaining("not open"),
    });
    respond = () => ({ data: null, error: { message: "missing", code: "PGRST205" } });
    expect((await submit(submission())).result.ok).toBe(false);
    expect(inserts()).toEqual([]);
    expect(calls.every((c) => c.tags === undefined)).toBe(true); // not the cached read
  });

  it("accepted: rate limited per hashed IP, stored as new with consent — never the IP — and only the reference returned", async () => {
    const { result } = await submit(submission({ phone: "98765 43210" }), {
      reference: () => "HD-7K2M9QXA",
    });
    expect(result).toEqual({ ok: true, reference: "HD-7K2M9QXA" });
    expect(rpcCalls).toEqual([
      [
        "cms_public_write_hit",
        expect.objectContaining({
          p_bucket: "help-desk",
          p_ip_limit: 5,
          p_global_limit: 200,
          p_ip_subject: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      ],
    ]);
    expect(inserts()).toEqual([
      expect.objectContaining({
        table: "help_requests",
        payload: {
          category: "registration",
          name: "Asha Patil",
          contact_email: "asha@example.com",
          contact_phone: "98765 43210",
          event_slug: "zero-code",
          message: "How do I register for the hackathon?",
          reference: "HD-7K2M9QXA",
          consent_version: "2027-01",
          consented_at: NOW.toISOString(),
        },
      }),
    ]);
    expect(JSON.stringify(inserts())).not.toContain("203.0.113.9");
  });

  it("a reference collision is retried; other errors fail without logging the contents", async () => {
    const refs = ["HD-AAAAAAAA", "HD-BBBBBBBB"];
    let n = 0;
    respond = (c) =>
      c.table === "help_desk_settings"
        ? { data: { accepting_requests: true }, error: null }
        : n++ === 0
          ? { data: null, error: { message: "duplicate", code: "23505" } }
          : { data: null, error: null };
    expect((await submit(submission(), { reference: () => refs.shift()! })).result).toEqual({
      ok: true,
      reference: "HD-BBBBBBBB",
    });

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    respond = (c) =>
      c.table === "help_desk_settings"
        ? { data: { accepting_requests: true }, error: null }
        : {
            data: null,
            error: {
              message: "Failing row contains (Asha Patil, asha@example.com)",
              code: "23514",
            },
          };
    expect((await submit(submission())).result).toMatchObject({
      ok: false,
      error: expect.stringContaining("could not be saved"),
    });
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("23514");
    expect(logged).not.toMatch(/Asha|asha@|hackathon|register/);
    log.mockRestore();
  });

  it("the public Server Action passes the request headers and form to the same path", async () => {
    const { submitHelpRequestAction } = await import("@/app/help-desk/actions");
    expect(await submitHelpRequestAction(null, submission())).toMatchObject({ ok: false });
    expect(await submitHelpRequestAction(null, "x" as unknown as FormData)).toMatchObject({
      ok: false,
    });
    expect(calls).toEqual([]);
  });
});

describe("admin services and actions", () => {
  it("every action and service needs the admin session; nothing is read or written without it", async () => {
    signedIn = false;
    const a = await import("@/app/admin/help-desk/actions");
    for (const run of [
      () => a.updateHelpRequestAction(U(1), "v", { status: "resolved" }),
      () => a.deleteHelpRequestAction(U(1), "v"),
      () => a.setHelpDeskAcceptingAction(true, "v"),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    const svc = await import("@/lib/cms/help-desk");
    for (const run of [
      () => svc.listHelpDeskForAdmin(),
      () => svc.updateHelpRequest(U(1), "v", { status: "resolved", response: "" }),
      () => svc.deleteHelpRequest(U(1), "v"),
      () => svc.setHelpDeskAccepting(true, "v"),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    expect(calls).toEqual([]);
  });

  it("status and reply: validated, version-checked; a stale version is a conflict", async () => {
    const svc = await import("@/lib/cms/help-desk");
    respond = () => ({ data: [{ id: U(1) }], error: null });
    expect(
      await svc.updateHelpRequest(U(1), "v1", { status: "resolved", response: " Done " }),
    ).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({
      table: "help_requests",
      op: "update",
      payload: { status: "resolved", response: "Done" },
      filters: [
        ["id", U(1)],
        ["updated_at", "v1"],
      ],
    });
    expect(await svc.updateHelpRequest(U(1), "v1", { status: "spam", response: "" })).toMatchObject(
      { reason: "invalid" },
    );
    expect(
      await svc.updateHelpRequest("1 or 1=1", "v1", { status: "new", response: "" }),
    ).toMatchObject({ reason: "invalid" });
    respond = () => ({ data: [], error: null });
    expect(await svc.updateHelpRequest(U(1), "old", { status: "new", response: "" })).toMatchObject(
      { reason: "conflict" },
    );
    expect(await svc.deleteHelpRequest(U(1), "old")).toMatchObject({ reason: "conflict" });
    respond = () => ({ data: [{ id: U(1) }], error: null });
    expect(await svc.deleteHelpRequest(U(1), "v2")).toEqual({ ok: true });
    expect(calls.at(-1)).toMatchObject({
      op: "delete",
      filters: [
        ["id", U(1)],
        ["updated_at", "v2"],
      ],
    });
    expect(updateTag).not.toHaveBeenCalled(); // requests are never cached publicly
  });

  it("the switch: version-checked, refreshes /help-desk; non-boolean input refused", async () => {
    const a = await import("@/app/admin/help-desk/actions");
    expect(await a.setHelpDeskAcceptingAction("yes", "v")).toMatchObject({ reason: "invalid" });
    respond = () => ({ data: [{ id: 1 }], error: null });
    expect(await a.setHelpDeskAcceptingAction(true, "v1")).toEqual({ ok: true });
    expect(calls.at(-1)).toMatchObject({
      table: "help_desk_settings",
      payload: { accepting_requests: true },
    });
    expect(updateTag).toHaveBeenCalledWith("cms:help-desk");
  });

  it("before the migration the admin list is null; other errors are thrown", async () => {
    const svc = await import("@/lib/cms/help-desk");
    respond = () => ({ data: null, error: { message: "missing", code: "PGRST205" } });
    expect(await svc.listHelpDeskForAdmin()).toBeNull();
    respond = () => ({ data: null, error: { message: "down", code: "57P01" } });
    await expect(svc.listHelpDeskForAdmin()).rejects.toThrow(/help desk failed/);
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
  const page = await import("@/app/help-desk/page");
  return html(await page.default());
}

describe("public page", () => {
  it("today: help links and a 'not open' notice — no form, no spam-protection script, no request data", async () => {
    const markup = await renderPublicPage(false);
    const t = text(markup);
    expect(t).toContain("Online help requests are not open yet.");
    for (const href of ["/emergency", "/contact", "/events", "/venue", "/schedule"])
      expect(markup).toContain(`href="${href}"`);
    expect(t).toContain("call 112");
    expect(markup).not.toContain("<form");
    expect(markup).not.toContain("cf-turnstile-response");
    expect(t).not.toMatch(/upcoming/i);
    expect(calls.some((c) => c.table === "help_requests")).toBe(false);
  });

  it("all prerequisites met but the switch off → still closed", async () => {
    respond = () => ({ data: { accepting_requests: false }, error: null });
    const markup = await renderPublicPage(true);
    expect(markup).not.toContain("<form");
    expect(calls.map((c) => [c.table, c.tags])).toEqual([
      ["help_desk_settings", ["cms:help-desk"]],
    ]);
  });

  it("prerequisites met and switch on → the form: topics, contact, optional event, consent to the current notice, honeypot, Turnstile", async () => {
    const markup = await renderPublicPage(true);
    expect(markup).toContain("<form");
    for (const c of HELP_CATEGORIES) expect(markup).toContain(`value="${c.value}"`);
    expect(markup).toMatch(/name="email"[^>]*type="email"|type="email"[^>]*name="email"/);
    expect(markup).toContain('name="phone"');
    expect(markup).toContain("Not about a specific event");
    expect(markup).toContain(`name="${CONSENT_FIELD}"`);
    expect(markup).toContain(`name="${CONSENT_VERSION_FIELD}" value="2027-01"`);
    expect(markup).toContain('href="/privacy"');
    expect(markup).toContain(`name="${HONEYPOT_FIELD}"`);
    expect(markup).toContain(`name="${TURNSTILE_RESPONSE_FIELD}"`);
    expect(markup).not.toMatch(/name="privacyConsent"[^>]*checked/);
    expect(calls.some((c) => c.table === "help_requests")).toBe(false);
  });

  it("Help Desk is linked from the Contact page", async () => {
    vi.resetModules();
    const contact = await import("@/app/contact/page");
    expect(html(await contact.default())).toContain('href="/help-desk"');
  });
});

describe("admin view", () => {
  const row = {
    id: U(1),
    reference: "HD-7K2M9QXA",
    category: "registration" as const,
    name: "Asha Patil",
    contact_email: "asha@example.com",
    contact_phone: "+91 98765 43210",
    event_slug: "zero-code",
    message: "Line one\nLine two",
    status: "resolved" as const,
    response: "Sent the details.",
    consent_version: "2027-01",
    created_at: "2026-12-01T04:30:00+00:00",
    updated_at: "2026-12-02T04:30:00+00:00",
    closed_at: "2026-12-02T04:30:00+00:00",
  };

  it("rows → view: IST times, deletion date 90 days after closing, tel link, event name", () => {
    const view = toHelpRequestView(row);
    expect(view).toMatchObject({
      version: row.updated_at,
      telHref: "tel:+919876543210",
      eventName: "Zero Code",
      receivedAt: expect.stringMatching(/1 Dec 2026.*10:00.*IST/i),
      eligibleFrom: expect.stringMatching(/2 Mar 2027.*IST/),
    });
    expect(toHelpRequestView({ ...row, status: "new", closed_at: null }).eligibleFrom).toBeNull();
  });

  it("manager: unmet prerequisites, the request with reply / call links, status and retention", async () => {
    const { HelpDeskManager } = await import("@/components/admin/help-desk-manager");
    const markup = html(
      <HelpDeskManager
        settings={{
          accepting: false,
          version: "s1",
          missing: [
            "The privacy notice has not been approved and published (src/data/privacy.ts).",
          ],
        }}
        requests={[toHelpRequestView({ ...row, status: "new", closed_at: null, response: null })]}
      />,
    );
    const t = text(markup);
    expect(t).toContain("Public submissions are disabled until every security prerequisite is met");
    expect(t).toContain("privacy notice has not been approved");
    expect(t).toContain("Accept requests");
    expect(t).toContain("HD-7K2M9QXA — Registration and participation");
    expect(markup).toContain('href="mailto:asha@example.com?subject=');
    expect(markup).toContain('href="tel:+919876543210"');
    expect(t).toContain("1 in total, 1 open");
    expect(t).toContain("Resolved or Closed starts the 90-day retention period.");
  });

  it("the admin page names unmet prerequisites (setting names only, never values)", async () => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
    respond = (c) =>
      c.table === "help_desk_settings"
        ? { data: { accepting_requests: true, updated_at: "s1" }, error: null }
        : { data: [], error: null };
    vi.resetModules();
    const page = await import("@/app/admin/help-desk/page");
    const t = text(html(await page.default()));
    expect(t).not.toContain("privacy notice has not been approved");
    expect(t).toContain("NEXT_PUBLIC_TURNSTILE_SITE_KEY");
    expect(t).not.toContain("turnstile-secret");
    expect(t).not.toContain("h".repeat(40));
    expect(t).toContain("No requests yet.");
  });
});
