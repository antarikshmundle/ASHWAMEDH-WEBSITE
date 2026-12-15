import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrivacyNotice } from "@/data/privacy";
import {
  CERTIFICATE_CODE_PATTERN,
  newCertificateCode,
  normalizeCertificateCode,
  verificationPath,
} from "@/lib/certificates";
import { validateCertificate } from "@/lib/cms/certificate-form";
import { toCertificateViews } from "@/lib/cms/certificate-view";
import { CERTIFICATE_VERIFY_LIMITS } from "@/lib/security/limits";

/** Digital certificates (Feature 7): IDs, validation, verification, admin, pages and privacy. */

const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CODE = "ASH-7K2M-9QXA-3DFG-H8RT";
const TODAY = new Date("2026-12-10T06:00:00Z");

describe("certificate IDs", () => {
  it("80 random bits in the fixed format; never sequential", () => {
    const codes = Array.from({ length: 500 }, () => newCertificateCode());
    for (const c of codes) expect(c).toMatch(CERTIFICATE_CODE_PATTERN);
    expect(new Set(codes).size).toBe(500);
    expect(newCertificateCode((b) => b.fill(31))).toBe("ASH-ZZZZ-ZZZZ-ZZZZ-ZZZZ");
    expect(newCertificateCode((b) => b.fill(0))).toBe("ASH-0000-0000-0000-0000");
  });

  it("typed IDs are normalised: case, spaces, hyphens and look-alike letters", () => {
    for (const typed of [
      CODE,
      "ash-7k2m-9qxa-3dfg-h8rt",
      " ASH 7K2M 9QXA 3DFG H8RT ",
      "ASH7K2M9QXA3DFGH8RT",
      "ASH-7K2M-9QXA-3DFG-H8RT\n",
    ])
      expect(normalizeCertificateCode(typed), typed).toBe(CODE);
    expect(normalizeCertificateCode("ASH-OOOO-IIII-LLLL-0000")).toBe("ASH-0000-1111-1111-0000");
    for (const bad of [
      "",
      "ASH-7K2M-9QXA-3DFG",
      "ASH-7K2M-9QXA-3DFG-H8RTX",
      "XYZ-7K2M-9QXA-3DFG-H8RT",
      "ASH-UUUU-0000-0000-0000",
      "ASH-7K2M-9QXA-3DFG-H8R%",
      `${CODE}${" ".repeat(30)}`,
      null,
      42,
    ])
      expect(normalizeCertificateCode(bad), String(bad)).toBeNull();
    expect(verificationPath(CODE)).toBe(`/verify-certificate?code=${CODE}`);
  });
});

describe("validation", () => {
  const VALID = {
    participantName: "  Asha   Patil ",
    certificateType: "first-place",
    eventSlug: "zero-code",
    issueDate: "2026-12-01",
    note: "",
    sourceKind: "official-pdf",
    sourceReference: "Hackathon result sheet",
    sourceDate: "2026-12-01",
  };

  it("a valid record: tidied name, every detail required, the official source kept", () => {
    expect(validateCertificate(VALID, TODAY)).toEqual({
      ok: true,
      payload: {
        participant_name: "Asha Patil",
        certificate_type: "first-place",
        event_slug: "zero-code",
        issue_date: "2026-12-01",
        admin_note: null,
        source_kind: "official-pdf",
        source_reference: "Hackathon result sheet",
        source_date: "2026-12-01",
      },
    });
    expect(
      validateCertificate(
        { ...VALID, certificateType: "organising-committee", eventSlug: "" },
        TODAY,
      ),
    ).toMatchObject({ ok: true, payload: { event_slug: null } });
  });

  it("refuses missing names, unknown types / events, event-less event certificates, future dates, no source", () => {
    const bad = validateCertificate(
      {
        participantName: " ",
        certificateType: "best-coder",
        eventSlug: "made-up",
        issueDate: "2027-06-01",
        note: "x".repeat(501),
        sourceKind: "",
        sourceReference: "",
        sourceDate: "",
      },
      TODAY,
    );
    expect(Object.keys(!bad.ok ? bad.errors : {}).sort()).toEqual(
      [
        "certificateType",
        "eventSlug",
        "issueDate",
        "note",
        "participantName",
        "sourceDate",
        "sourceKind",
        "sourceReference",
      ].sort(),
    );
    const noEvent = validateCertificate({ ...VALID, eventSlug: "" }, TODAY);
    expect(!noEvent.ok && noEvent.errors.eventSlug).toMatch(/needs its event/);
  });

  it("rate limits: a new bucket, per IP and global; existing form limits untouched", async () => {
    expect(CERTIFICATE_VERIFY_LIMITS).toMatchObject({
      bucket: "certificate-verify",
      perIp: 20,
      global: 2000,
    });
    const { PUBLIC_FORM_LIMITS } = await import("@/lib/security/limits");
    expect(Object.keys(PUBLIC_FORM_LIMITS)).not.toContain("certificate-verify");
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
let requestHeaders = new Headers({ "cf-connecting-ip": "203.0.113.9" });
vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));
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
  RATE_LIMIT_HASH_SECRET: "h".repeat(40),
  CMS_CONTENT_SOURCE: "database",
  SUPABASE_URL: "https://abcdefghijklmnop.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key-for-tests-only",
};
const issuedRow = {
  certificate_code: CODE,
  participant_name: "Asha Patil",
  certificate_type: "first-place",
  event_slug: "zero-code",
  issue_date: "2026-12-01",
  status: "issued",
};
const lookup =
  (row: unknown) =>
  (c: Call): Reply =>
    c.table === "certificate_settings"
      ? { data: { verification_enabled: true }, error: null }
      : { data: row, error: null };

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  rpcCalls.length = 0;
  signedIn = true;
  requestHeaders = new Headers({ "cf-connecting-ip": "203.0.113.9" });
  respond = lookup(issuedRow);
  rpcRespond = () => ({ data: { allowed: true, reason: null, reset_at: "x" }, error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("@/data/privacy");
});

async function verify(
  input: unknown,
  opts: { notice?: PrivacyNotice | null; env?: object; ip?: string | null } = {},
) {
  const { verifyCertificate } = await import("@/lib/cms/certificates");
  const headers =
    opts.ip === null
      ? new Headers()
      : new Headers({ "cf-connecting-ip": opts.ip ?? "203.0.113.9" });
  return verifyCertificate(input, headers, {
    env: { ...ENV, ...opts.env },
    notice: opts.notice === undefined ? notice : opts.notice,
    client: () => client as unknown as SupabaseClient,
  });
}
const lookups = () => calls.filter((c) => c.table === "certificates");

describe("public verification", () => {
  it("today: unavailable — no approved privacy notice; nothing is counted or read", async () => {
    expect(await verify(CODE, { notice: null })).toEqual({ kind: "unavailable" });
    expect(await verify(CODE, { env: { RATE_LIMIT_HASH_SECRET: "" } })).toEqual({
      kind: "unavailable",
    });
    expect(await verify(CODE, { env: { CMS_CONTENT_SOURCE: "repository" } })).toEqual({
      kind: "unavailable",
    });
    expect(rpcCalls).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("a malformed ID is answered locally; no client address → unavailable", async () => {
    expect(await verify("hello")).toEqual({ kind: "invalid-format" });
    expect(await verify("ASH-1")).toEqual({ kind: "invalid-format" });
    expect(await verify(CODE, { ip: null })).toEqual({ kind: "unavailable" });
    expect(rpcCalls).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("every check is rate-limited per keyed-hash IP and globally; over the limit → no lookup", async () => {
    rpcRespond = () => ({ data: { allowed: false, reason: "ip", reset_at: "x" }, error: null });
    expect(await verify(CODE)).toEqual({ kind: "rate-limited" });
    expect(rpcCalls).toEqual([
      [
        "cms_public_write_hit",
        expect.objectContaining({
          p_bucket: "certificate-verify",
          p_ip_limit: 20,
          p_global_limit: 2000,
          p_window_seconds: 600,
          p_ip_subject: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      ],
    ]);
    expect(JSON.stringify(rpcCalls)).not.toContain("203.0.113.9");
    expect(lookups()).toEqual([]);
  });

  it("trusted campus networks get the higher per-IP limit; the global limit stays", async () => {
    await verify(CODE, { env: { RATE_LIMIT_HIGH_TRUST_NETWORKS: "203.0.113.0/24" } });
    expect(rpcCalls[0]![1]).toMatchObject({ p_ip_limit: 200, p_global_limit: 2000 });
  });

  it("fails closed when the limiter or the switch cannot be read, or the switch is off", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    rpcRespond = () => ({ data: null, error: { message: "down" } });
    expect(await verify(CODE)).toEqual({ kind: "unavailable" });
    rpcRespond = () => ({ data: { allowed: true, reason: null, reset_at: "x" }, error: null });
    respond = (c) =>
      c.table === "certificate_settings"
        ? { data: { verification_enabled: false }, error: null }
        : { data: issuedRow, error: null };
    expect(await verify(CODE)).toEqual({ kind: "unavailable" });
    expect(lookups()).toEqual([]);
    log.mockRestore();
  });

  it("an issued certificate: exact ID, issued / revoked only, public columns only → name, type, event, date", async () => {
    expect(await verify("ash 7k2m 9qxa 3dfg h8rt")).toEqual({
      kind: "valid",
      code: CODE,
      name: "Asha Patil",
      type: "1st place",
      event: "Zero Code",
      issueDate: "2026-12-01",
    });
    const [call] = lookups();
    expect(call!.filters).toEqual([
      ["eq", "certificate_code", CODE],
      ["in", "status", ["issued", "revoked"]],
    ]);
    expect(call!.select).not.toMatch(/\bid\b|admin_note|source|issued_at|revoked_at|created_at/);
    expect(call!.tags).toBeUndefined(); // uncached: a revocation applies at once
  });

  it("revoked → only that it is revoked (no name); unknown and draft IDs look the same", async () => {
    respond = lookup({ ...issuedRow, status: "revoked" });
    expect(await verify(CODE)).toEqual({ kind: "revoked", code: CODE });
    respond = lookup(null);
    expect(await verify(CODE)).toEqual({ kind: "not-found" });
    const { toVerificationResult } = await import("@/lib/cms/certificates");
    expect(toVerificationResult({ ...issuedRow, status: "draft" } as never)).toEqual({
      kind: "not-found",
    });
  });

  it("a lookup error → unavailable; logs never contain the ID or the name", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    respond = (c) =>
      c.table === "certificate_settings"
        ? { data: { verification_enabled: true }, error: null }
        : { data: null, error: { message: `boom ${CODE} Asha`, code: "57P01" } };
    expect(await verify(CODE)).toEqual({ kind: "unavailable" });
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("57P01");
    expect(logged).not.toMatch(/ASH-|Asha/);
    log.mockRestore();
  });

  describe("unexpected failures → unavailable; logs carry no ID, name or error message", () => {
    afterEach(() => vi.restoreAllMocks()); // a failed assertion must not leak a spy
    const secretError = () => new Error(`boom ${CODE} Asha Patil`);
    const expectUnavailable = async (opts?: Parameters<typeof verify>[1]) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await verify("ash 7k2m 9qxa 3dfg h8rt", opts)).toEqual({ kind: "unavailable" });
      const logged = log.mock.calls.flat().join(" ");
      expect(logged).not.toMatch(/ASH|7K2M|Asha|Patil|boom/i);
      log.mockRestore();
      return logged;
    };

    it("the settings read returns an error", async () => {
      respond = (c) =>
        c.table === "certificate_settings"
          ? { data: null, error: { message: `boom ${CODE} Asha`, code: "57P01" } }
          : { data: issuedRow, error: null };
      await expectUnavailable();
      expect(lookups()).toEqual([]);
    });

    it("the settings read rejects", async () => {
      respond = (c) => {
        if (c.table === "certificate_settings") throw secretError();
        return { data: issuedRow, error: null };
      };
      expect(await expectUnavailable()).toContain("Error");
      expect(lookups()).toEqual([]);
    });

    it("the certificate lookup rejects", async () => {
      respond = (c) => {
        if (c.table === "certificates") throw secretError();
        return { data: { verification_enabled: true }, error: null };
      };
      expect(await expectUnavailable()).toContain("Error");
    });

    it("the service-role client cannot be created; nothing is counted or read", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const { verifyCertificate } = await import("@/lib/cms/certificates");
      const result = await verifyCertificate(
        CODE,
        new Headers({ "cf-connecting-ip": "203.0.113.9" }),
        {
          env: ENV,
          notice,
          client: () => {
            throw secretError();
          },
        },
      );
      expect(result).toEqual({ kind: "unavailable" });
      expect(log.mock.calls.flat().join(" ")).not.toMatch(/ASH|Asha|boom/i);
      expect(rpcCalls).toEqual([]);
      expect(calls).toEqual([]);
      log.mockRestore();
    });

    it("the rate-limit key hash fails; fail-closed: no limiter call, no lookup", async () => {
      const importKey = vi.spyOn(crypto.subtle, "importKey").mockRejectedValue(secretError());
      await expectUnavailable();
      expect(rpcCalls).toEqual([]);
      expect(calls).toEqual([]);
      importKey.mockRestore();
    });

    it("the limiter call rejects (not just returns an error); no lookup", async () => {
      rpcRespond = () => {
        throw secretError();
      };
      await expectUnavailable();
      expect(calls).toEqual([]);
    });
  });
});

describe("admin services and actions", () => {
  const VALUES = {
    participantName: "Asha Patil",
    certificateType: "participation",
    eventSlug: "zero-code",
    issueDate: "2026-12-01",
    note: "",
    sourceKind: "official-pdf",
    sourceReference: "Participant list",
    sourceDate: "2026-12-01",
  };

  it("every action and service needs the admin session; nothing read or written without it", async () => {
    signedIn = false;
    const a = await import("@/app/admin/certificates/actions");
    for (const run of [
      () => a.createCertificateAction(VALUES),
      () => a.saveCertificateAction(U(1), "v", VALUES),
      () => a.saveCertificateNoteAction(U(1), "v", "x"),
      () => a.setCertificateStatusAction(U(1), "v", "issued"),
      () => a.deleteCertificateAction(U(1), "v"),
      () => a.setVerificationEnabledAction(true, "v"),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    const svc = await import("@/lib/cms/certificates");
    for (const run of [
      () => svc.listCertificatesForAdmin(),
      () => svc.createCertificate(VALUES),
      () => svc.setCertificateStatus(U(1), "v", "issued"),
      () => svc.deleteCertificate(U(1), "v"),
      () => svc.setVerificationEnabled(true, "v"),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    expect(calls).toEqual([]);
  });

  it("create: validated, a draft with a fresh random ID; an ID collision is retried", async () => {
    const svc = await import("@/lib/cms/certificates");
    expect(await svc.createCertificate({ ...VALUES, eventSlug: "" })).toMatchObject({
      reason: "invalid",
    });
    expect(calls).toEqual([]);
    let n = 0;
    respond = () =>
      n++ === 0
        ? { data: null, error: { message: "duplicate", code: "23505" } }
        : { data: null, error: null };
    const codes = ["ASH-AAAA-AAAA-AAAA-AAAA", "ASH-BBBB-BBBB-BBBB-BBBB"];
    expect(await svc.createCertificate(VALUES, { code: () => codes.shift()! })).toEqual({
      ok: true,
    });
    expect(calls.map((c) => (c.payload as { certificate_code: string }).certificate_code)).toEqual([
      "ASH-AAAA-AAAA-AAAA-AAAA",
      "ASH-BBBB-BBBB-BBBB-BBBB",
    ]);
    expect(calls[1]!.payload).not.toHaveProperty("status"); // the database makes it a draft
    respond = () => ({ data: null, error: null });
    calls.length = 0;
    await svc.createCertificate(VALUES);
    expect((calls[0]!.payload as { certificate_code: string }).certificate_code).toMatch(
      CERTIFICATE_CODE_PATTERN,
    );
  });

  it("issue / revoke / delete: version-checked; the database's lifecycle refusals are explained", async () => {
    const svc = await import("@/lib/cms/certificates");
    respond = () => ({ data: [{ id: U(1) }], error: null });
    expect(await svc.setCertificateStatus(U(1), "v1", "issued")).toEqual({ ok: true });
    expect(calls.at(-1)).toMatchObject({
      op: "update",
      payload: { status: "issued" },
      filters: [
        ["eq", "id", U(1)],
        ["eq", "updated_at", "v1"],
      ],
    });
    respond = () => ({
      data: null,
      error: { message: "cms_certificate_immutable", code: "P0001" },
    });
    expect(await svc.saveCertificate(U(1), "v2", VALUES)).toMatchObject({
      error: expect.stringContaining("cannot be changed"),
    });
    respond = () => ({
      data: null,
      error: { message: "cms_certificate_not_deletable", code: "P0001" },
    });
    expect(await svc.deleteCertificate(U(1), "v2")).toMatchObject({
      error: expect.stringContaining("Only drafts can be deleted"),
    });
    respond = () => ({
      data: null,
      error: { message: "cms_certificate_invalid_transition", code: "P0001" },
    });
    expect(await svc.setCertificateStatus(U(1), "v2", "revoked")).toMatchObject({
      error: expect.stringContaining("draft → issued → revoked"),
    });
    respond = () => ({ data: [], error: null });
    expect(await svc.setCertificateStatus(U(1), "old", "revoked")).toMatchObject({
      reason: "conflict",
    });
    expect(await svc.setCertificateStatus(U(1), "v", "draft" as never)).toMatchObject({
      reason: "invalid",
    });
    const a = await import("@/app/admin/certificates/actions");
    expect(await a.setCertificateStatusAction(U(1), "v", "draft")).toMatchObject({
      reason: "invalid",
    });
    expect(await a.setVerificationEnabledAction("yes", "v")).toMatchObject({ reason: "invalid" });
  });

  it("the note is the only thing sent when an issued certificate is annotated", async () => {
    const svc = await import("@/lib/cms/certificates");
    respond = () => ({ data: [{ id: U(1) }], error: null });
    expect(await svc.saveCertificateNote(U(1), "v1", " Reprinted ")).toEqual({ ok: true });
    expect(calls.at(-1)!.payload).toEqual({ admin_note: "Reprinted" });
  });

  it("the switch refreshes the page and the footer link (cms:certificates)", async () => {
    const svc = await import("@/lib/cms/certificates");
    respond = () => ({ data: [{ id: 1 }], error: null });
    expect(await svc.setVerificationEnabled(true, "v1")).toEqual({ ok: true });
    expect(calls.at(-1)).toMatchObject({
      table: "certificate_settings",
      payload: { verification_enabled: true },
    });
    expect(updateTag).toHaveBeenCalledWith("cms:certificates");
  });

  it("before the migration the admin list is null", async () => {
    const svc = await import("@/lib/cms/certificates");
    respond = () => ({ data: null, error: { message: "missing", code: "PGRST205" } });
    expect(await svc.listCertificatesForAdmin()).toBeNull();
  });
});

/* ---------- pages ---------- */

async function renderPage(available: boolean, code?: string) {
  vi.resetModules();
  if (available) {
    for (const [k, v] of Object.entries({ ...ENV, NODE_ENV: "test" })) vi.stubEnv(k, v);
    vi.doMock("@/data/privacy", () => ({ privacyNotice: notice }));
  }
  const page = await import("@/app/verify-certificate/page");
  const markup = html(
    await page.default({ searchParams: Promise.resolve(code === undefined ? {} : { code }) }),
  );
  return { markup, t: text(markup), metadata: page.metadata };
}

describe("verification page", () => {
  it("today: a notice and no form; nothing is looked up — and it is never indexed", async () => {
    const { markup, t, metadata } = await renderPage(false, CODE);
    expect(t).toContain("Certificate verification is not available yet.");
    expect(markup).not.toContain("<form");
    expect(rpcCalls).toEqual([]);
    expect(lookups()).toEqual([]);
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("available: a GET form; a genuine certificate shows only name, type, event, date", async () => {
    const { markup, t } = await renderPage(true, CODE);
    const form = markup.match(/<form[^>]*>/)?.[0] ?? "";
    expect(form).toContain('method="get"');
    expect(form).toContain('action="/verify-certificate"');
    expect(t).toContain("This certificate is genuine.");
    expect(t).toContain("Asha Patil");
    expect(t).toContain("1st place");
    expect(t).toContain("Zero Code");
    expect(t).toContain("1 December 2026");
    expect(t).not.toMatch(/source|note|issued_at/i);
  });

  it("revoked, unknown and malformed IDs", async () => {
    respond = lookup({ ...issuedRow, status: "revoked" });
    let page = await renderPage(true, CODE);
    expect(page.t).toContain("has been revoked");
    expect(page.t).not.toContain("Asha");
    respond = lookup(null);
    page = await renderPage(true, CODE);
    expect(page.t).toContain("No issued certificate matches this ID.");
    page = await renderPage(true, "<script>alert(1)</script>");
    expect(page.t).toContain("This is not a valid certificate ID.");
    expect(page.markup).not.toContain("<script>alert");
  });

  it("no ID yet: just the form", async () => {
    const { markup, t } = await renderPage(true);
    expect(markup).toContain('name="code"');
    expect(t).not.toMatch(/genuine|revoked|No issued certificate/);
    expect(rpcCalls).toEqual([]);
  });
});

describe("admin view", () => {
  const row = {
    id: U(1),
    certificate_code: CODE,
    participant_name: "Asha Patil",
    certificate_type: "participation" as const,
    event_slug: "zero-code",
    issue_date: "2026-12-01",
    status: "issued" as const,
    issued_at: "2026-12-02T04:30:00+00:00",
    revoked_at: null,
    admin_note: null,
    source_kind: "official-pdf",
    source_reference: "Participant list",
    source_date: "2026-12-01",
    created_at: "2026-12-01T04:30:00+00:00",
    updated_at: "2026-12-02T04:30:00+00:00",
  };

  it("possible duplicates (same name, type and event) are flagged; revoked ones do not count", () => {
    const views = toCertificateViews([
      row,
      {
        ...row,
        id: U(2),
        certificate_code: "ASH-AAAA-AAAA-AAAA-AAAA",
        participant_name: "asha  patil",
        status: "draft" as never,
        issued_at: null,
      },
      {
        ...row,
        id: U(3),
        certificate_code: "ASH-BBBB-BBBB-BBBB-BBBB",
        status: "revoked" as never,
        revoked_at: "2026-12-03T00:00:00Z",
      },
      { ...row, id: U(4), certificate_code: "ASH-CCCC-CCCC-CCCC-CCCC", event_slug: "extempore" },
    ]);
    expect(views.map((v) => v.possibleDuplicate)).toEqual([true, true, false, false]);
    expect(views[0]).toMatchObject({
      code: CODE,
      eventName: "Zero Code",
      issuedAt: expect.stringMatching(/IST/),
    });
  });

  it("manager: prerequisites, the switch, issued (link, Revoke, note only) vs draft (Issue, Delete, Edit)", async () => {
    const { CertificatesManager } = await import("@/components/admin/certificates-manager");
    const markup = html(
      <CertificatesManager
        settings={{
          enabled: false,
          version: "s1",
          missing: ["The privacy notice has not been approved."],
        }}
        certificates={toCertificateViews([
          row,
          {
            ...row,
            id: U(2),
            certificate_code: "ASH-AAAA-AAAA-AAAA-AAAA",
            participant_name: "Dev Rao",
            status: "draft" as never,
            issued_at: null,
          },
        ])}
        events={[{ value: "zero-code", label: "Technomedh — Zero Code" }]}
      />,
    );
    const t = text(markup);
    expect(t).toContain("Public verification is unavailable until every prerequisite is met");
    expect(t).toContain("Turn verification on");
    expect(t).toContain("Add a certificate");
    expect(t).toContain(`/verify-certificate?code=${CODE}`);
    expect(t).toContain("Revoke");
    expect(t).toContain("Issue");
    expect(t).toContain("Delete draft");
    expect(t).toContain("Edit draft");
    expect(t).toContain("2 in total: 1 draft, 1 issued, 0 revoked.");
    expect(markup).not.toMatch(/type="file"/);
  });
});
