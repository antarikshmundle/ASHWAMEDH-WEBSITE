import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrivacyNotice } from "@/data/privacy";
import { retentionSummary, toLostFoundViews } from "@/lib/cms/lost-found-view";
import {
  CLAIM_REFERENCE_PATTERN,
  CLAIM_TRANSITIONS,
  ITEM_REFERENCE_PATTERN,
  LOST_FOUND_CATEGORIES,
  filterListing,
  newLostFoundReference,
  parseListingFilters,
  personalInfoIn,
  validateApproval,
  validateClaim,
  validateReport,
  type PublicLostFoundItem,
} from "@/lib/lost-found";
import { CONSENT_FIELD, CONSENT_VERSION_FIELD } from "@/lib/privacy/consent";
import { PUBLIC_FORM_LIMITS } from "@/lib/security/limits";
import { HONEYPOT_FIELD } from "@/lib/security/public-write";
import { TURNSTILE_RESPONSE_FIELD } from "@/lib/security/turnstile";

/** Lost & Found (Feature 8): validation, public listing, submissions, admin, pages and privacy. */

const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW = new Date("2026-12-10T06:00:00Z");

const REPORT = {
  reportType: "found",
  category: "bags-wallets",
  itemDate: "2026-12-09",
  title: "  Black   wallet ",
  location: "Main auditorium, row C",
  description: "  Black leather wallet.\r\nCollege ID inside.  ",
  name: " Asha  Patil ",
  email: "asha@example.com",
  phone: "",
};

describe("validation", () => {
  it("a valid report is tidied; contact details required; links, future and old dates refused", () => {
    expect(validateReport(REPORT, NOW)).toEqual({
      ok: true,
      payload: {
        report_type: "found",
        category: "bags-wallets",
        item_date: "2026-12-09",
        title: "Black wallet",
        location: "Main auditorium, row C",
        description: "Black leather wallet.\nCollege ID inside.",
        reporter_name: "Asha Patil",
        contact_email: "asha@example.com",
        contact_phone: null,
      },
    });
    const bad = validateReport(
      {
        reportType: "stolen",
        category: "pets",
        itemDate: "2027-03-01",
        title: "ab",
        location: "x",
        description: "Visit http://spam.example now please",
        name: "",
        email: "",
        phone: "",
      },
      NOW,
    );
    expect(Object.keys(!bad.ok ? bad.errors : {}).sort()).toEqual(
      [
        "category",
        "contact",
        "description",
        "itemDate",
        "location",
        "name",
        "reportType",
        "title",
      ].sort(),
    );
    expect(!bad.ok && bad.errors.description).toMatch(/links/);
    const old = validateReport({ ...REPORT, itemDate: "2025-06-01" }, NOW);
    expect(!old.ok && old.errors.itemDate).toMatch(/last year/);
    for (const junk of [undefined, null, 42, ["a"]])
      expect(validateReport({ ...REPORT, title: junk }, NOW).ok).toBe(false);
  });

  it("a claim needs a listed item id, a name, a way to reach the person and details", () => {
    expect(
      validateClaim({
        itemId: U(1),
        name: "Dev Rao",
        email: "",
        phone: "+91 98765 43210",
        message: "Brown card holder, initials DR on the strap.",
      }),
    ).toEqual({
      ok: true,
      payload: {
        item_id: U(1),
        claimant_name: "Dev Rao",
        contact_email: null,
        contact_phone: "+91 98765 43210",
        message: "Brown card holder, initials DR on the strap.",
      },
    });
    const bad = validateClaim({
      itemId: "1 or 1=1",
      name: "",
      email: "x",
      phone: "",
      message: "mine",
    });
    expect(Object.keys(!bad.ok ? bad.errors : {}).sort()).toEqual([
      "email",
      "itemId",
      "message",
      "name",
    ]);
  });

  it("public listing text is checked for e-mail addresses, phone / ID numbers and links", () => {
    const ok = {
      publicTitle: "Black wallet",
      publicLocation: "Main auditorium",
      publicDescription: "",
    };
    expect(validateApproval(ok)).toMatchObject({
      ok: true,
      payload: { public_title: "Black wallet", public_description: null },
    });
    // The reporter's category and date are never part of the listing payload (immutable report
    // data): extra fields sent by a client are ignored, not written.
    const withReportFields = validateApproval({ ...ok, category: "keys", itemDate: "2026-12-01" });
    expect(withReportFields.ok && Object.keys(withReportFields.payload).sort()).toEqual([
      "public_description",
      "public_location",
      "public_title",
    ]);
    for (const [field, value] of [
      ["publicTitle", "Wallet of asha@example.com"],
      ["publicDescription", "Call 98765 43210"],
      ["publicDescription", "Roll no 2023-CS-1234567"],
      ["publicLocation", "see www.example.com"],
    ] as const) {
      const r = validateApproval({ ...ok, [field]: value });
      expect(!r.ok && r.errors[field], value).toMatch(
        /Remove .* the listing is public|do not include links/,
      );
    }
    expect(personalInfoIn("Blue bottle, 750 ml")).toBeNull();
    const missing = validateApproval({ ...ok, publicTitle: "", publicLocation: "" });
    expect(Object.keys(!missing.ok ? missing.errors : {}).sort()).toEqual([
      "publicLocation",
      "publicTitle",
    ]);
  });

  it("references: LF- / LC- plus 8 random Crockford characters (the database's patterns)", () => {
    for (let i = 0; i < 100; i++) {
      expect(newLostFoundReference("LF")).toMatch(ITEM_REFERENCE_PATTERN);
      expect(newLostFoundReference("LC")).toMatch(CLAIM_REFERENCE_PATTERN);
    }
    expect(newLostFoundReference("LF", (b) => b.fill(255))).toBe("LF-ZZZZZZZZ");
  });

  it("the claim lifecycle and the rate-limit buckets match what was approved earlier", () => {
    expect(CLAIM_TRANSITIONS).toEqual({
      new: ["verified", "rejected"],
      verified: ["handed-over", "rejected"],
      rejected: ["new"],
      "handed-over": [],
    });
    expect(PUBLIC_FORM_LIMITS["lost-report"]).toEqual({ perIp: 5, trustedPerIp: 60, global: 200 });
    expect(PUBLIC_FORM_LIMITS["lost-claim"]).toEqual({ perIp: 5, trustedPerIp: 60, global: 200 });
    expect(LOST_FOUND_CATEGORIES).toHaveLength(8);
  });
});

const ITEMS: PublicLostFoundItem[] = [
  {
    id: U(1),
    type: "found",
    category: "bags-wallets",
    title: "Black wallet",
    location: "Main auditorium",
    description: "Leather.",
    date: "2026-12-09",
    status: "open",
  },
  {
    id: U(2),
    type: "lost",
    category: "phones-electronics",
    title: "Phone",
    location: "Canteen",
    description: null,
    date: "2026-12-08",
    status: "claimed",
  },
  {
    id: U(3),
    type: "found",
    category: "books-stationery",
    title: "Water bottle",
    location: "Ground",
    description: "Steel, blue.",
    date: "2026-12-07",
    status: "returned",
  },
];

describe("search and filters (public fields only)", () => {
  it("unknown filter values are ignored; the query is bounded", () => {
    expect(
      parseListingFilters({
        q: ["  wallet  ", "x"],
        type: "stolen",
        category: "keys",
        status: "lost",
      }),
    ).toEqual({ q: "wallet", type: "", category: "keys", status: "" });
    expect(parseListingFilters({ q: "x".repeat(500) }).q).toHaveLength(80);
  });

  it("filters by type, category and status; every search word must match", () => {
    const f = (over: object) =>
      filterListing(ITEMS, { q: "", type: "", category: "", status: "", ...over });
    expect(f({}).map((i) => i.id)).toEqual([U(1), U(2), U(3)]);
    expect(f({ type: "found" }).map((i) => i.id)).toEqual([U(1), U(3)]);
    expect(f({ status: "returned" }).map((i) => i.id)).toEqual([U(3)]);
    expect(f({ category: "phones-electronics" }).map((i) => i.id)).toEqual([U(2)]);
    expect(f({ q: "BLUE steel" }).map((i) => i.id)).toEqual([U(3)]);
    expect(f({ q: "canteen" }).map((i) => i.id)).toEqual([U(2)]);
    expect(f({ q: "bags" }).map((i) => i.id)).toEqual([U(1)]); // category label
    expect(f({ q: "wallet canteen" })).toEqual([]);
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
  filters: [string, string, unknown][];
  tags?: string[];
}
const calls: Call[] = [];
const rpcCalls: [string, Record<string, unknown>][] = [];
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
    eq: (c: string, v: unknown) => (call.filters.push(["eq", c, v]), b),
    in: (c: string, v: unknown) => (call.filters.push(["in", c, v]), b),
    order: () => b,
    limit: () => b,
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
  rpc: async (fn: string, args: Record<string, unknown>) => (
    rpcCalls.push([fn, args]),
    rpcRespond(fn)
  ),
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
const turnstile = (action: string, success = true) =>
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
const form = (fields: Record<string, string | null>) => {
  const all: Record<string, string | null> = {
    [HONEYPOT_FIELD]: "",
    [CONSENT_FIELD]: "on",
    [CONSENT_VERSION_FIELD]: notice.version,
    [TURNSTILE_RESPONSE_FIELD]: "token",
    ...fields,
  };
  const data = new FormData();
  for (const [k, v] of Object.entries(all)) if (v !== null) data.set(k, v);
  return data;
};
const reportForm = (over: Record<string, string | null> = {}) =>
  form({ ...REPORT, ...over } as Record<string, string | null>);
const claimForm = (over: Record<string, string | null> = {}) =>
  form({
    itemId: U(1),
    name: "Dev Rao",
    email: "dev@example.com",
    phone: "",
    message: "Brown card holder inside, initials DR on the strap.",
    ...over,
  });

/** What the database would hold, including private columns (to prove they never leak). */
const PRIVATE_ROW = {
  id: U(1),
  report_type: "found",
  category: "bags-wallets",
  public_title: "Black wallet",
  public_location: "Main auditorium",
  public_description: "Leather.",
  item_date: "2026-12-09",
  status: "open",
  moderation: "approved",
  title: "SECRET-TITLE",
  location: "SECRET-SEAT-C12",
  description: "SECRET-DESCRIPTION",
  reporter_name: "SECRET-NAME",
  contact_email: "secret@example.com",
  admin_note: "SECRET-NOTE",
  reference: "LF-SECRET00",
};
let listingRows: unknown[] = [PRIVATE_ROW];

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  rpcCalls.length = 0;
  signedIn = true;
  listingRows = [PRIVATE_ROW];
  respond = (c) =>
    c.table === "lost_found_settings"
      ? { data: { accepting_submissions: true, updated_at: "s1" }, error: null }
      : c.table === "lost_found_items" && c.op === "select" && c.select?.includes("public_title")
        ? { data: listingRows, error: null }
        : c.table === "lost_found_items" && c.op === "select"
          ? { data: { moderation: "approved", status: "open" }, error: null }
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

type Svc = typeof import("@/lib/cms/lost-found");
async function run(
  kind: "report" | "claim",
  data: FormData,
  opts: { notice?: PrivacyNotice | null; turnstileOk?: boolean } = {},
) {
  const svc: Svc = await import("@/lib/cms/lost-found");
  const fetchMock = turnstile(
    kind === "report" ? "lost-report" : "lost-claim",
    opts.turnstileOk ?? true,
  );
  const submit = kind === "report" ? svc.submitLostFoundReport : svc.submitLostFoundClaim;
  const result = await submit(data, new Headers({ "cf-connecting-ip": "203.0.113.9" }), {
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

describe("public reports", () => {
  it("today: closed — no approved privacy notice; nothing verified, counted or written", async () => {
    const { result, fetchMock } = await run("report", reportForm(), { notice: null });
    expect(result).toEqual({ ok: false, error: expect.stringContaining("not open") });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpcCalls).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("with the real defaults (no overrides) reports and claims are refused", async () => {
    const svc = await import("@/lib/cms/lost-found");
    const h = new Headers({ "cf-connecting-ip": "203.0.113.9" });
    const deps = { client: () => client as unknown as SupabaseClient };
    expect((await svc.submitLostFoundReport(reportForm(), h, deps)).ok).toBe(false);
    expect((await svc.submitLostFoundClaim(claimForm(), h, deps)).ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it("invalid fields: errors per field before Turnstile or any counting", async () => {
    const { result, fetchMock } = await run("report", reportForm({ email: "", title: "x" }));
    expect(result).toMatchObject({
      ok: false,
      errors: { contact: expect.any(String), title: expect.any(String) },
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpcCalls).toEqual([]);
  });

  it("honeypot, missing consent, failed Turnstile, rate limit, switch off: refused, nothing written", async () => {
    expect((await run("report", reportForm({ [HONEYPOT_FIELD]: "x" }))).result.ok).toBe(false);
    expect((await run("report", reportForm({ [CONSENT_FIELD]: null }))).result.ok).toBe(false);
    expect((await run("report", reportForm(), { turnstileOk: false })).result.ok).toBe(false);
    rpcRespond = () => ({ data: { allowed: false, reason: "ip", reset_at: "x" }, error: null });
    expect((await run("report", reportForm())).result).toMatchObject({
      error: expect.stringMatching(/Too many/),
    });
    rpcRespond = () => ({ data: { allowed: true, reason: null, reset_at: "x" }, error: null });
    respond = (c) =>
      c.table === "lost_found_settings"
        ? { data: { accepting_submissions: false }, error: null }
        : { data: null, error: null };
    expect((await run("report", reportForm())).result).toMatchObject({
      error: expect.stringMatching(/not open/),
    });
    expect(inserts()).toEqual([]);
  });

  it("accepted: bucket lost-report; stored pending with a reference — no status, public text or IP", async () => {
    const { result } = await run("report", reportForm());
    expect(result).toEqual({ ok: true, reference: expect.stringMatching(ITEM_REFERENCE_PATTERN) });
    expect(rpcCalls[0]).toEqual([
      "cms_public_write_hit",
      expect.objectContaining({ p_bucket: "lost-report", p_ip_limit: 5, p_global_limit: 200 }),
    ]);
    const [insert] = inserts();
    expect(insert!.table).toBe("lost_found_items");
    expect(Object.keys(insert!.payload as object).sort()).toEqual(
      [
        "category",
        "consent_version",
        "consented_at",
        "contact_email",
        "contact_phone",
        "description",
        "item_date",
        "location",
        "reference",
        "report_type",
        "reporter_name",
        "title",
      ].sort(),
    );
    expect(JSON.stringify(insert!.payload)).not.toContain("203.0.113.9");
  });

  it("a failed save logs the error code only — never the report", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    respond = (c) =>
      c.table === "lost_found_settings"
        ? { data: { accepting_submissions: true }, error: null }
        : { data: null, error: { message: "boom Asha asha@example.com", code: "57P01" } };
    expect((await run("report", reportForm())).result).toMatchObject({ ok: false });
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("57P01");
    expect(logged).not.toMatch(/Asha|asha@|wallet/i);
    log.mockRestore();
  });
});

describe("public claims", () => {
  it("accepted only for an approved, not returned item; bucket lost-claim; stored as new", async () => {
    const { result } = await run("claim", claimForm());
    expect(result).toEqual({ ok: true, reference: expect.stringMatching(CLAIM_REFERENCE_PATTERN) });
    expect(rpcCalls[0]![1]).toMatchObject({ p_bucket: "lost-claim" });
    const [insert] = inserts();
    expect(insert).toMatchObject({
      table: "lost_found_claims",
      payload: { item_id: U(1), claimant_name: "Dev Rao" },
    });
    expect(insert!.payload).not.toHaveProperty("status");
  });

  it("not claimable: a malformed id (no network), a pending / returned item, the database's refusal", async () => {
    let r = await run("claim", claimForm({ itemId: "abc" }));
    expect(r.result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/can no longer be claimed/),
    });
    expect(r.fetchMock).not.toHaveBeenCalled();
    for (const row of [
      { moderation: "pending", status: "open" },
      { moderation: "approved", status: "returned" },
      null,
    ]) {
      respond = (c) =>
        c.table === "lost_found_settings"
          ? { data: { accepting_submissions: true }, error: null }
          : { data: row, error: null };
      r = await run("claim", claimForm());
      expect(r.result).toMatchObject({
        ok: false,
        error: expect.stringMatching(/can no longer be claimed/),
      });
    }
    expect(inserts()).toEqual([]);
    respond = (c) =>
      c.table === "lost_found_settings"
        ? { data: { accepting_submissions: true }, error: null }
        : c.op === "insert"
          ? { data: null, error: { message: "cms_lost_found_not_claimable", code: "P0001" } }
          : { data: { moderation: "approved", status: "open" }, error: null };
    r = await run("claim", claimForm());
    expect(r.result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/can no longer be claimed/),
    });
  });
});

describe("public listing", () => {
  it("reads only the public columns of approved items (cached, tag cms:lost-found)", async () => {
    vi.stubEnv("CMS_CONTENT_SOURCE", "database");
    vi.resetModules();
    const { loadLostFoundListing, PUBLIC_SELECT } = await import("@/lib/cms/lost-found");
    const items = await loadLostFoundListing();
    expect(PUBLIC_SELECT.split(", ").sort()).toEqual(
      [
        "category",
        "id",
        "item_date",
        "moderation",
        "public_description",
        "public_location",
        "public_title",
        "report_type",
        "status",
      ].sort(),
    );
    const [call] = calls;
    expect(call).toMatchObject({
      table: "lost_found_items",
      select: PUBLIC_SELECT,
      tags: ["cms:lost-found"],
    });
    expect(call!.filters).toEqual([["eq", "moderation", "approved"]]);
    expect(items).toEqual([
      {
        id: U(1),
        type: "found",
        category: "bags-wallets",
        title: "Black wallet",
        location: "Main auditorium",
        description: "Leather.",
        date: "2026-12-09",
        status: "open",
      },
    ]);
    expect(JSON.stringify(items)).not.toContain("SECRET");
  });

  it("defensive: unapproved or incomplete rows are never listed", async () => {
    const { buildPublicItems } = await import("@/lib/cms/lost-found");
    expect(
      buildPublicItems([
        { ...PRIVATE_ROW, moderation: "pending" },
        { ...PRIVATE_ROW, public_location: null },
        { ...PRIVATE_ROW, status: "lost" },
        { ...PRIVATE_ROW, id: "1" },
      ]),
    ).toEqual([]);
  });
});

describe("admin services and actions", () => {
  const LISTING = {
    publicTitle: "Black wallet",
    publicLocation: "Main auditorium",
    publicDescription: "",
  };

  it("every action and service needs the admin session; nothing read or written without it", async () => {
    signedIn = false;
    const a = await import("@/app/admin/lost-found/actions");
    for (const go of [
      () => a.approveLostFoundItemAction(U(1), "v", LISTING),
      () => a.setLostFoundModerationAction(U(1), "v", "rejected"),
      () => a.setLostFoundStatusAction(U(1), "v", "returned"),
      () => a.saveLostFoundNoteAction(U(1), "v", "x"),
      () => a.deleteLostFoundItemAction(U(1), "v"),
      () => a.updateLostFoundClaimAction(U(2), "v", { status: "verified", note: "" }),
      () => a.deleteLostFoundClaimAction(U(2), "v"),
      () => a.setLostFoundAcceptingAction(true, "v"),
    ])
      await expect(go()).rejects.toBeInstanceOf(Redirect);
    const svc = await import("@/lib/cms/lost-found");
    for (const go of [
      () => svc.listLostFoundForAdmin(),
      () => svc.approveLostFoundItem(U(1), "v", LISTING),
      () => svc.deleteLostFoundItem(U(1), "v"),
      () => svc.updateLostFoundClaim(U(2), "v", { status: "verified", note: "" }),
    ])
      await expect(go()).rejects.toBeInstanceOf(Redirect);
    expect(calls).toEqual([]);
  });

  it("approve: validated (personal data refused, nothing sent), version-checked, refreshes the page", async () => {
    const svc = await import("@/lib/cms/lost-found");
    expect(
      await svc.approveLostFoundItem(U(1), "v1", {
        ...LISTING,
        publicDescription: "Call 9876543210",
      }),
    ).toMatchObject({ reason: "invalid", errors: { publicDescription: expect.any(String) } });
    expect(calls).toEqual([]);
    respond = () => ({ data: [{ id: U(1) }], error: null });
    // Category / date sent along (an old form, a crafted request) are never written.
    expect(
      await svc.approveLostFoundItem(U(1), "v1", {
        ...LISTING,
        category: "keys",
        itemDate: "2026-12-01",
      }),
    ).toEqual({ ok: true });
    expect(calls.at(-1)!.payload).toEqual({
      moderation: "approved",
      public_title: "Black wallet",
      public_location: "Main auditorium",
      public_description: null,
    });
    expect(calls.at(-1)).toMatchObject({
      table: "lost_found_items",
      op: "update",
      filters: [
        ["eq", "id", U(1)],
        ["eq", "updated_at", "v1"],
      ],
    });
    expect(updateTag).toHaveBeenCalledWith("cms:lost-found");
    respond = () => ({ data: [], error: null });
    expect(await svc.approveLostFoundItem(U(1), "old", LISTING)).toMatchObject({
      reason: "conflict",
    });
  });

  it("the database's refusals are explained; other errors are generic with the code logged", async () => {
    const svc = await import("@/lib/cms/lost-found");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const refuse =
      (message: string, code = "P0001") =>
      () => ({ data: null, error: { message, code } });
    respond = refuse("cms_lost_found_invalid_transition");
    expect(await svc.updateLostFoundClaim(U(2), "v", { status: "new", note: "" })).toMatchObject({
      error: expect.stringContaining("A handover is final"),
    });
    respond = refuse(
      'duplicate key value violates unique constraint "lost_found_claims_one_active"',
      "23505",
    );
    for (const status of ["verified", "handed-over"])
      expect(await svc.updateLostFoundClaim(U(2), "v", { status, note: "" })).toMatchObject({
        error: expect.stringContaining("already verified or handed over"),
      });
    respond = refuse('violates check constraint "lost_found_items_public"', "23514");
    expect(await svc.setLostFoundStatus(U(1), "v", "open")).toMatchObject({
      error: expect.stringContaining("public title"),
    });
    respond = refuse("contact asha@example.com", "57P01");
    const r = await svc.deleteLostFoundItem(U(1), "v");
    expect(r).toMatchObject({ error: expect.stringContaining("nothing was changed") });
    expect(log.mock.calls.flat().join(" ")).not.toContain("asha@");
    log.mockRestore();
  });

  it("only the allowed values reach the database", async () => {
    const a = await import("@/app/admin/lost-found/actions");
    const svc = await import("@/lib/cms/lost-found");
    expect(await a.setLostFoundModerationAction(U(1), "v", "approved")).toMatchObject({
      reason: "invalid",
    });
    expect(await svc.setLostFoundStatus(U(1), "v", "lost")).toMatchObject({ reason: "invalid" });
    expect(
      await svc.updateLostFoundClaim(U(2), "v", { status: "approved", note: "" }),
    ).toMatchObject({
      reason: "invalid",
    });
    expect(await svc.saveLostFoundNote("not-a-uuid", "v", "x")).toMatchObject({
      reason: "invalid",
    });
    expect(await a.setLostFoundAcceptingAction("yes", "v")).toMatchObject({ reason: "invalid" });
    expect(calls).toEqual([]);
    respond = () => ({ data: [{ id: U(2) }], error: null });
    expect(
      await svc.updateLostFoundClaim(U(2), "v", {
        status: "verified",
        note: " Described the strap. ",
      }),
    ).toEqual({
      ok: true,
    });
    expect(calls.at(-1)).toMatchObject({
      table: "lost_found_claims",
      payload: { status: "verified", admin_note: "Described the strap." },
    });
  });

  it("the switch: version-checked, refreshes /lost-found; before the migration the list is null", async () => {
    const svc = await import("@/lib/cms/lost-found");
    respond = () => ({ data: [{ id: 1 }], error: null });
    expect(await svc.setLostFoundAccepting(true, "s1")).toEqual({ ok: true });
    expect(calls.at(-1)).toMatchObject({
      table: "lost_found_settings",
      payload: { accepting_submissions: true },
      filters: [
        ["eq", "id", "1"],
        ["eq", "updated_at", "s1"],
      ],
    });
    expect(updateTag).toHaveBeenCalledWith("cms:lost-found");
    respond = () => ({ data: null, error: { message: "missing", code: "PGRST205" } });
    expect(await svc.listLostFoundForAdmin()).toBeNull();
  });
});

/* ---------- pages ---------- */

const OPEN_ENV = { ...ENV, NODE_ENV: "test", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site-key" };
async function renderPage(open: boolean, params: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv("CMS_CONTENT_SOURCE", "database");
  vi.stubEnv("SUPABASE_URL", ENV.SUPABASE_URL);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", ENV.SUPABASE_SERVICE_ROLE_KEY);
  if (open) {
    for (const [k, v] of Object.entries(OPEN_ENV)) vi.stubEnv(k, v);
    vi.doMock("@/data/privacy", () => ({ privacyNotice: notice }));
  }
  const page = await import("@/app/lost-found/page");
  const markup = html(await page.default({ searchParams: Promise.resolve(params) }));
  return { markup, t: text(markup), metadata: page.metadata };
}

describe("/lost-found", () => {
  it("today: listed items (public fields only), no forms, no claim links; not indexed", async () => {
    const { markup, t, metadata } = await renderPage(false);
    expect(t).toContain("Black wallet");
    expect(t).toContain("Main auditorium");
    expect(t).toContain("Found items");
    expect(t).toContain("Lost items");
    expect(t).toContain("Online Lost &amp; Found reports and claims are not open right now");
    expect(markup).not.toContain("SECRET");
    expect(markup).not.toContain("secret@example.com");
    expect(markup).not.toContain('name="reportType"');
    expect(markup).not.toContain("?claim=");
    expect(metadata.robots).toEqual({ index: false, follow: true });
  });

  it("no items: the empty notice; a broken listing: an error notice, never details", async () => {
    listingRows = [];
    expect((await renderPage(false)).t).toContain("No items are listed right now.");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    respond = (c) =>
      c.table === "lost_found_items"
        ? { data: null, error: { message: "secret detail", code: "57P01" } }
        : { data: null, error: null };
    const broken = await renderPage(false);
    expect(broken.t).toContain("The listing is not available right now.");
    expect(broken.markup).not.toContain("secret detail");
    log.mockRestore();
  });

  it("open: the report form (Turnstile action lost-report) and claim links", async () => {
    const { markup, t } = await renderPage(true);
    expect(markup).toContain('name="reportType"');
    expect(markup).toContain(`href="/lost-found?claim=${U(1)}#claim"`);
    expect(t).toContain("This is mine");
    expect(markup).toContain('name="company_website"');
  });

  it("?claim=<id>: the claim form for that listed item only", async () => {
    const { markup, t } = await renderPage(true, { claim: U(1) });
    expect(t).toContain("Claim: Black wallet");
    expect(markup).toContain(`name="itemId" value="${U(1)}"`);
    const unknown = await renderPage(true, { claim: U(9) });
    expect(unknown.t).toContain("This item is not available");
    expect(unknown.markup).not.toContain('name="itemId"');
    listingRows = [{ ...PRIVATE_ROW, status: "returned" }];
    const returned = await renderPage(true, { claim: U(1) });
    expect(returned.t).toContain("This item is not available");
    const injected = await renderPage(true, { claim: "<script>x</script>" });
    expect(injected.markup).not.toContain("<script>x");
  });

  it("search and filters are a plain GET form; results are filtered server-side", async () => {
    listingRows = [
      PRIVATE_ROW,
      {
        ...PRIVATE_ROW,
        id: U(2),
        report_type: "lost",
        public_title: "Blue bottle",
        category: "books-stationery",
      },
    ];
    const all = await renderPage(false);
    expect(all.markup).toMatch(/<form[^>]*role="search"/);
    expect(all.t).toContain("2 items listed.");
    const found = await renderPage(false, { type: "found" });
    expect(found.t).not.toContain("Blue bottle");
    expect(found.t).not.toContain("Lost items");
    const searched = await renderPage(false, { q: "bottle" });
    expect(searched.t).toContain("1 of 2 items match.");
    expect(searched.t).toContain("Blue bottle");
    expect(searched.markup).toContain('value="bottle"');
  });

  it("linked from the footer's Contact column and the Contact page", async () => {
    vi.resetModules();
    const contact = await import("@/app/contact/page");
    expect(html(await contact.default())).toContain('href="/lost-found"');
    const { SiteFooter } = await import("@/components/layout/site-footer");
    expect(html(await SiteFooter())).toContain('href="/lost-found"');
  });
});

describe("admin view", () => {
  const item = {
    id: U(1),
    reference: "LF-7K2M9QXA",
    report_type: "found" as const,
    category: "bags-wallets" as const,
    item_date: "2026-12-09",
    title: "Black wallet",
    location: "Main auditorium, seat C12",
    description: "College ID inside.",
    reporter_name: "Asha Patil",
    contact_email: "asha@example.com",
    contact_phone: null,
    public_title: "Black wallet",
    public_location: "Main auditorium",
    public_description: null,
    moderation: "approved" as const,
    status: "claimed" as const,
    approved_at: "2026-12-09T10:00:00Z",
    admin_note: null,
    consent_version: "v1",
    created_at: "2026-12-09T09:00:00Z",
    updated_at: "2026-12-09T11:00:00Z",
  };
  const claim = {
    id: U(2),
    item_id: U(1),
    reference: "LC-AAAAAAAA",
    claimant_name: "Dev Rao",
    contact_email: null,
    contact_phone: "+91 98765 43210",
    message: "Initials DR on the strap.",
    status: "verified" as const,
    handed_over_at: null,
    admin_note: null,
    created_at: "2026-12-09T12:00:00Z",
    updated_at: "2026-12-09T12:30:00Z",
  };
  const history = [
    {
      item_id: U(1),
      claim_id: null,
      change: "reported",
      from_value: null,
      to_value: "found",
      changed_at: "2026-12-09T09:00:00Z",
    },
    {
      item_id: U(1),
      claim_id: null,
      change: "moderation",
      from_value: "pending",
      to_value: "approved",
      changed_at: "2026-12-09T10:00:00Z",
    },
    {
      item_id: U(1),
      claim_id: U(2),
      change: "claim-status",
      from_value: "new",
      to_value: "verified",
      changed_at: "2026-12-09T12:30:00Z",
    },
    {
      item_id: U(1),
      claim_id: null,
      change: "status",
      from_value: "open",
      to_value: "claimed",
      changed_at: "2026-12-09T12:30:00Z",
    },
  ];

  it("views: claims and history per item, in words", () => {
    const [view] = toLostFoundViews([item], [claim], history);
    expect(view!.claims).toHaveLength(1);
    expect(view!.history.map((h) => h.label)).toEqual([
      "Report received (Found)",
      "Approved — listed publicly",
      "Claim LC-AAAAAAAA: New → Verified",
      "Status: Open → Claimed",
    ]);
    expect(retentionSummary(null)).toMatch(/not set yet, so nothing is eligible/);
    expect(retentionSummary("2027-02-01T12:30:00Z")).toMatch(/3 March 2027|03 Mar 2027|Mar/);
  });

  it("manager: switch + prerequisites + retention, private details, claim steps limited to the lifecycle", async () => {
    const { LostFoundManager } = await import("@/components/admin/lost-found-manager");
    const markup = html(
      <LostFoundManager
        settings={{
          accepting: false,
          version: "s1",
          missing: ["The privacy notice has not been approved."],
          retention: retentionSummary(null),
        }}
        items={toLostFoundViews([item], [claim], history)}
      />,
    );
    const t = text(markup);
    expect(t).toContain("Public submissions are disabled until every security prerequisite is met");
    expect(t).toContain("Accept reports and claims");
    expect(t).toContain("nothing is eligible");
    expect(t).toContain("Submitted by the reporter (private)");
    expect(markup).toContain('href="mailto:asha@example.com"');
    expect(t).toContain("Main auditorium, seat C12");
    expect(t).toContain("Save public listing");
    expect(t).toContain("Remove from listing");
    expect(t).toContain("Claims from owners (1)");
    // A verified claim can go to handed over or rejected — never back to new.
    const select =
      markup.match(new RegExp(`id="lc-${U(2)}-status"[^>]*>(.*?)</select>`))?.[1] ?? "";
    expect(select).toContain('value="handed-over"');
    expect(select).toContain('value="rejected"');
    expect(select).not.toContain('value="new"');
    expect(t).toContain("History (4)");
    expect(markup).not.toMatch(/type="file"/);
  });
});
