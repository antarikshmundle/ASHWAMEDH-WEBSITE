import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SponsorShowcase } from "@/components/home/home-sponsors";
import { planCleanup, type CleanupFile } from "@/lib/cms/cleanup";
import { validateSponsor, validateSponsorCategory } from "@/lib/cms/sponsor-form";
import type { PublicCategoryRow, PublicSponsorCategory } from "@/lib/cms/sponsors";
import { sponsorLogoSrc } from "@/lib/media";
import { slugFromName, sponsorSocialHref, sponsorWebsiteHref } from "@/lib/sponsors";

/**
 * Sponsors & Partners: link rules, validation, the public filter (published + enabled + logo),
 * the loader, admin services and actions, logo uploads, cleanup and the homepage section.
 */

const ORIGIN = "https://abcdefghijklmnop.supabase.co";
const LOGOS = `${ORIGIN}/storage/v1/object/public/ashwamedh-images/logos`;
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const UUID = "0b9f5d4e-8c5a-4f6e-9a1b-2c3d4e5f6a7b";
const TODAY = new Date("2026-12-09T06:00:00Z");
const SOURCE = {
  sourceKind: "owner-confirmed",
  sourceReference: "Sponsorship letter",
  sourceDate: "2026-12-01",
};
const SPONSOR = {
  categoryId: U(1),
  name: " Acme  Corp ",
  websiteUrl: "",
  instagramUrl: "",
  facebookUrl: "",
  linkedinUrl: "",
  youtubeUrl: "",
  description: "",
  status: "draft",
  lightPlate: "",
  ...SOURCE,
};
const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");

/* ---------- pure rules ---------- */

describe("links", () => {
  it("website: https only, no credentials, port or spaces; normalised", () => {
    expect(sponsorWebsiteHref("https://Acme.example")).toBe("https://acme.example/");
    expect(sponsorWebsiteHref("https://acme.example/about?x=1")).toBe(
      "https://acme.example/about?x=1",
    );
    for (const bad of [
      "http://acme.example",
      "javascript:alert(1)",
      "data:text/html,x",
      "//acme.example",
      "https://user:pw@acme.example",
      "https://acme.example:8443",
      "https://acme example.com",
      "https://localhost",
      `https://acme.example/${"x".repeat(300)}`,
      "",
      null,
    ])
      expect(sponsorWebsiteHref(bad), String(bad)).toBeNull();
  });

  it("social: only that network's hosts, with a path", () => {
    expect(sponsorSocialHref("instagram", "https://www.instagram.com/acme/")).toBe(
      "https://www.instagram.com/acme/",
    );
    expect(sponsorSocialHref("youtube", "https://youtube.com/@acme")).toBe(
      "https://youtube.com/@acme",
    );
    expect(sponsorSocialHref("linkedin", "https://www.linkedin.com/company/acme")).not.toBeNull();
    expect(sponsorSocialHref("facebook", "https://m.facebook.com/acme")).not.toBeNull();
    for (const [kind, bad] of [
      ["instagram", "https://instagram.com/"],
      ["instagram", "https://instagram.com.evil.example/acme"],
      ["instagram", "https://evil.example/instagram.com/acme"],
      ["facebook", "https://instagram.com/acme"],
      ["linkedin", "http://linkedin.com/company/acme"],
      ["youtube", "https://youtu.be/abc"],
    ] as const)
      expect(sponsorSocialHref(kind, bad), bad).toBeNull();
  });

  it("slug suggestions", () => {
    expect(slugFromName("Media Partner")).toBe("media-partner");
    expect(slugFromName("  Café & Co. — Gold!  ")).toBe("cafe-co-gold");
  });
});

describe("validation", () => {
  it("category: name, valid unique-able slug and a known style", () => {
    expect(
      validateSponsorCategory({
        name: " Title Sponsor ",
        slug: "Title-Sponsor",
        description: "",
        displayStyle: "featured",
      }),
    ).toEqual({
      ok: true,
      payload: {
        name: "Title Sponsor",
        slug: "title-sponsor",
        description: null,
        display_style: "featured",
      },
    });
    const bad = validateSponsorCategory({
      name: "",
      slug: "two  words",
      description: "x".repeat(301),
      displayStyle: "huge",
    });
    expect(Object.keys((bad as { errors: object }).errors).sort()).toEqual([
      "description",
      "displayStyle",
      "name",
      "slug",
    ]);
  });

  it("sponsor: required fields and source; links validated; light plate from the checkbox", () => {
    const ok = validateSponsor(
      {
        ...SPONSOR,
        websiteUrl: "https://acme.example",
        instagramUrl: "https://instagram.com/acme",
        lightPlate: "on",
      },
      { hasLogo: false },
      TODAY,
    );
    expect(ok).toMatchObject({
      ok: true,
      payload: {
        category_id: U(1),
        name: "Acme Corp",
        website_url: "https://acme.example/",
        instagram_url: "https://instagram.com/acme",
        facebook_url: null,
        status: "draft",
        light_plate: true,
        source_kind: "owner-confirmed",
      },
    });
    const bad = validateSponsor(
      {
        ...SPONSOR,
        categoryId: "x",
        name: " ",
        websiteUrl: "http://acme.example",
        facebookUrl: "https://evil.example/acme",
        status: "live",
        sourceKind: "",
        sourceReference: "",
        sourceDate: "2026-12-31",
      },
      { hasLogo: true },
      TODAY,
    );
    expect(Object.keys((bad as { errors: object }).errors).sort()).toEqual([
      "categoryId",
      "facebookUrl",
      "name",
      "sourceDate",
      "sourceKind",
      "sourceReference",
      "status",
      "websiteUrl",
    ]);
  });

  it("publishing is blocked without a logo; allowed with one; hidden needs none", () => {
    const published = { ...SPONSOR, status: "published" };
    expect(validateSponsor(published, { hasLogo: false }, TODAY)).toMatchObject({
      ok: false,
      errors: { status: "Upload a logo before publishing this sponsor." },
    });
    expect(validateSponsor(published, { hasLogo: true }, TODAY).ok).toBe(true);
    expect(validateSponsor({ ...SPONSOR, status: "hidden" }, { hasLogo: false }, TODAY).ok).toBe(
      true,
    );
  });
});

/* ---------- the public filter ---------- */

const logo = (n: number, over: object = {}) => ({
  bucket: "ashwamedh-images",
  path: `logos/${U(n)}.png`,
  alt_text: null,
  ...over,
});
const row = (n: number, categoryN: number, over: object = {}) => ({
  id: U(n),
  category_id: U(categoryN),
  name: `Sponsor ${n}`,
  website_url: null,
  instagram_url: null,
  facebook_url: null,
  linkedin_url: null,
  youtube_url: null,
  description: null,
  display_order: 0,
  status: "published",
  light_plate: false,
  created_at: `2026-12-0${(n % 9) + 1}T00:00:00Z`,
  logo: logo(n),
  ...over,
});
const cat = (n: number, sponsors: ReturnType<typeof row>[], over: object = {}) =>
  ({
    id: U(n),
    slug: `cat-${n}`,
    name: `Category ${n}`,
    description: null,
    is_enabled: true,
    display_order: 0,
    display_style: "medium",
    created_at: "2026-12-01T00:00:00Z",
    sponsors,
    ...over,
  }) as PublicCategoryRow;

describe("groupPublicSponsors", () => {
  it("only published sponsors with a valid logo in enabled categories; empty categories dropped; order kept", async () => {
    const { groupPublicSponsors } = await import("@/lib/cms/sponsors");
    const result = groupPublicSponsors(
      [
        cat(2, [row(20, 2)], { display_order: 1, display_style: "compact" }),
        cat(
          1,
          [
            row(10, 1, { display_order: 2 }),
            row(11, 1, { display_order: 0, light_plate: true }),
            row(12, 1, { status: "draft" }),
            row(13, 1, { status: "hidden" }),
            row(14, 1, { logo: null }),
            row(15, 1, { logo: logo(15, { path: `gallery/${U(15)}.png` }) }),
            row(16, 1, { logo: logo(16, { bucket: "ashwamedh-staging" }) }),
            row(17, 1, { logo: logo(17, { path: `logos/${U(17)}.svg` }) }),
            row(18, 2), // belongs to another category
          ],
          { display_order: 0, display_style: "featured" },
        ),
        cat(3, [row(30, 3)], { is_enabled: false }),
        cat(4, [row(40, 4, { status: "draft" })], { display_order: 2 }),
        cat(5, [], { display_order: 3 }),
      ],
      ORIGIN,
    );
    expect(result.map((c) => [c.name, c.style, c.sponsors.map((s) => s.name)])).toEqual([
      ["Category 1", "featured", ["Sponsor 11", "Sponsor 10"]],
      ["Category 2", "compact", ["Sponsor 20"]],
    ]);
    expect(result[0]!.sponsors[0]).toMatchObject({
      lightPlate: true,
      logo: { src: `${LOGOS}/${U(11)}.png`, alt: "Sponsor 11 logo" },
    });
    expect(result[0]!.sponsors[1]!.lightPlate).toBe(false);
  });

  it("drops unsafe links but keeps the sponsor; unknown styles fall back to medium", async () => {
    const { groupPublicSponsors } = await import("@/lib/cms/sponsors");
    const [category] = groupPublicSponsors(
      [
        cat(
          1,
          [
            row(10, 1, {
              website_url: "javascript:alert(1)",
              instagram_url: "https://instagram.com/acme",
              facebook_url: "https://evil.example/acme",
              youtube_url: "https://www.youtube.com/@acme",
            }),
          ],
          { display_style: "giant" },
        ),
      ],
      ORIGIN,
    );
    expect(category!.style).toBe("medium");
    expect(category!.sponsors[0]).toMatchObject({
      website: null,
      links: [
        { kind: "instagram", label: "Instagram", href: "https://instagram.com/acme" },
        { kind: "youtube", label: "YouTube", href: "https://www.youtube.com/@acme" },
      ],
    });
  });
});

describe("sponsorLogoSrc", () => {
  it("accepts only the exact Storage logos URL", () => {
    expect(sponsorLogoSrc(`${LOGOS}/${UUID}.webp`, ORIGIN)).toBe(`${LOGOS}/${UUID}.webp`);
    for (const url of [
      `${LOGOS}/sub/${UUID}.webp`,
      `${LOGOS}/${UUID}.webp?x=1`,
      `${LOGOS}/${UUID}.svg`,
      `${ORIGIN}/storage/v1/object/public/ashwamedh-images/gallery/${UUID}.png`,
      `${ORIGIN}/storage/v1/object/public/ashwamedh-staging/logos/${UUID}.png`,
      `https://evil.example/storage/v1/object/public/ashwamedh-images/logos/${UUID}.png`,
      `${LOGOS}/%2e%2e/${UUID}.png`,
    ])
      expect(sponsorLogoSrc(url, ORIGIN), url).toBeNull();
    expect(sponsorLogoSrc(`${LOGOS}/${UUID}.webp`, null)).toBeNull();
  });
});

/* ---------- cleanup keeps live logos ---------- */

describe("cleanup and sponsor logos", () => {
  const NOW = new Date("2026-12-09T12:00:00Z");
  const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
  const file = (n: number, over: Partial<CleanupFile> = {}): CleanupFile => ({
    id: U(n),
    bucket: "ashwamedh-images",
    path: `logos/${U(n)}.png`,
    uploaded_at: ago(100),
    detached_at: ago(30),
    ...over,
  });

  it("never deletes a logo a sponsor uses; removes a detached one after the grace; leaves other names alone", () => {
    const plan = planCleanup({
      now: NOW,
      files: [
        file(1, { detached_at: null }), // the sponsor's current logo
        file(2, { detached_at: ago(30) }), // replaced 30 h ago — still referenced? no
        file(3, { detached_at: ago(2) }), // replaced 2 h ago (grace)
      ],
      referenced: new Set([U(1)]),
      tickets: [],
      objects: [
        { bucket: "ashwamedh-images", path: `logos/${U(9)}.png`, writtenAt: ago(30) },
        { bucket: "ashwamedh-images", path: "logos/manual-upload.png", writtenAt: ago(900) },
        { bucket: "ashwamedh-images", path: `logos/old/${U(8)}.png`, writtenAt: ago(900) },
        { bucket: "ashwamedh-staging", path: `logos/${U(7)}.png`, writtenAt: ago(5) },
      ],
    });
    expect(plan.files.map((f) => f.id)).toEqual([U(2)]);
    expect(plan.kept.inUse).toBe(1);
    expect(plan.kept.inGrace).toBe(1);
    expect(plan.orphans.map((o) => o.path)).toEqual([`logos/${U(9)}.png`]);
    expect(plan.staging.map((o) => o.path)).toEqual([`logos/${U(7)}.png`]);
  });

  it("loadCleanupInputs counts sponsors' logos as referenced (and tolerates the missing table)", async () => {
    const { loadCleanupInputs } = await import("@/lib/cms/cleanup");
    const make = (sponsors: { data: unknown; error: unknown }) =>
      ({
        from: (table: string) => {
          const reply =
            table === "sponsors"
              ? sponsors
              : table === "events_content"
                ? { data: [{ image_file_id: U(1), guidelines_file_id: null }], error: null }
                : { data: [], error: null };
          const b = {
            select: () => b,
            in: () => b,
            then: (r: (v: unknown) => unknown) => Promise.resolve(reply).then(r),
          };
          return b;
        },
        storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) },
      }) as never;
    const listed: string[] = [];
    const withSponsors = await loadCleanupInputs(
      {
        ...(make({
          data: [{ logo_file_id: U(5) }, { logo_file_id: null }],
          error: null,
        }) as object),
        storage: {
          from: () => ({
            list: async (prefix: string) => (listed.push(prefix), { data: [], error: null }),
          }),
        },
      } as never,
      NOW,
    );
    expect([...withSponsors.referenced].sort()).toEqual([U(1), U(5)]);
    expect(listed).toContain("logos");
    const before = await loadCleanupInputs(
      make({ data: null, error: { message: "missing", code: "PGRST205" } }),
      NOW,
    );
    expect([...before.referenced]).toEqual([U(1)]);
    await expect(
      loadCleanupInputs(make({ data: null, error: { message: "down", code: "57P01" } }), NOW),
    ).rejects.toThrow(/Loading sponsors failed/);
  });
});

/* ---------- loader, services, actions and uploads (mocked Supabase) ---------- */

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

type Reply = { data: unknown; error: { message: string; code?: string } | null };
interface Call {
  table: string;
  op: string;
  select?: string;
  payload?: unknown;
  filters: [string, string, unknown][];
  or?: string;
  tags?: string[];
}
const calls: Call[] = [];
let respond: (call: Call) => Reply;
const query = (table: string, tags?: string[]) => {
  const call: Call = { table, op: "select", filters: [], tags };
  const b = {
    select: (s?: string) => ((call.select = s), b),
    insert: (p: unknown) => ((call.op = "insert"), (call.payload = p), b),
    update: (p: unknown) => ((call.op = "update"), (call.payload = p), b),
    delete: () => ((call.op = "delete"), b),
    eq: (c: string, v: unknown) => (call.filters.push(["eq", c, v]), b),
    is: (c: string, v: unknown) => (call.filters.push(["is", c, v]), b),
    in: (c: string, v: unknown) => (call.filters.push(["in", c, v]), b),
    or: (f: string) => ((call.or = f), b),
    order: () => b,
    limit: () => b,
    maybeSingle: () => b,
    single: () => b,
    then: (resolve: (r: Reply) => unknown) => {
      calls.push(call);
      return Promise.resolve(respond(call)).then(resolve);
    },
  };
  return b;
};
const rpc = vi.fn<(fn: string, args: Record<string, unknown>) => Promise<Reply>>();
const storageCalls: [string, string, ...unknown[]][] = [];
let stagedBytes: Uint8Array;
const storage = (bucket: string) => ({
  createSignedUploadUrl: async (path: string) => (
    storageCalls.push([bucket, "sign", path]),
    { data: { signedUrl: "https://x/sign?token=t", path, token: "t" }, error: null }
  ),
  download: async (path: string) => (
    storageCalls.push([bucket, "download", path]),
    { data: { arrayBuffer: async () => stagedBytes.slice().buffer }, error: null }
  ),
  upload: async (path: string) => (
    storageCalls.push([bucket, "upload", path]),
    { data: { path }, error: null }
  ),
  remove: async (paths: string[]) => (
    storageCalls.push([bucket, "remove", ...paths]),
    { data: [], error: null }
  ),
});
const client = {
  from: (t: string) => query(t),
  rpc: (fn: string, args: Record<string, unknown>) => rpc(fn, args),
  storage: { from: storage },
};
vi.mock("@/lib/cms/server", () => ({
  cmsAdminClient: () => ({ client, credentials: { url: ORIGIN, serviceRoleKey: "k" } }),
  cmsPublicReadClient: (tags: string[]) => ({
    client: { ...client, from: (t: string) => query(t, tags) },
    credentials: { url: ORIGIN, serviceRoleKey: "k" },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  calls.length = 0;
  storageCalls.length = 0;
  signedIn = true;
  respond = () => ({ data: [], error: null });
  rpc.mockResolvedValue({ data: null, error: null });
});

describe("public loader", () => {
  it("repository mode: nothing, no database", async () => {
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "repository");
    const { loadPublishedSponsors } = await import("@/lib/cms/sponsors");
    expect(await loadPublishedSponsors()).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("database mode: filters enabled + published on the server, cache tag cms:sponsors, then re-checks", async () => {
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "database");
    respond = () => ({
      data: [
        cat(1, [row(10, 1), row(11, 1, { status: "draft" })]),
        cat(2, [row(20, 2)], { is_enabled: false }),
      ],
      error: null,
    });
    const { loadPublishedSponsors } = await import("@/lib/cms/sponsors");
    const result = await loadPublishedSponsors();
    expect(result.map((c) => [c.name, c.sponsors.map((s) => s.name)])).toEqual([
      ["Category 1", ["Sponsor 10"]],
    ]);
    expect(calls[0]!.table).toBe("sponsor_categories");
    expect(calls[0]!.tags).toEqual(["cms:sponsors"]);
    expect(calls[0]!.filters).toEqual([
      ["eq", "is_enabled", true],
      ["eq", "sponsors.status", "published"],
    ]);
    expect(calls[0]!.select).toContain("cms_files!sponsors_logo_file_id_fkey");

    vi.resetModules();
    respond = () => ({ data: null, error: { message: "missing", code: "PGRST205" } });
    expect(await (await import("@/lib/cms/sponsors")).loadPublishedSponsors()).toEqual([]);
    vi.resetModules();
    respond = () => ({ data: null, error: { message: "down", code: "57P01" } });
    await expect((await import("@/lib/cms/sponsors")).loadPublishedSponsors()).rejects.toThrow(
      /Reading the sponsors failed/,
    );
  });
});

describe("admin services and actions", () => {
  it("every action needs the admin session", async () => {
    signedIn = false;
    const a = await import("@/app/admin/sponsors/actions");
    for (const run of [
      () => a.createSponsorCategoryAction({}),
      () => a.saveSponsorCategoryAction(U(1), "v", {}),
      () => a.setSponsorCategoryEnabledAction(U(1), "v", true),
      () => a.deleteSponsorCategoryAction(U(1), "v"),
      () => a.reorderSponsorCategoriesAction([U(1)]),
      () => a.createSponsorAction({}),
      () => a.saveSponsorAction(U(1), "v", {}),
      () => a.deleteSponsorAction(U(1), "v"),
      () => a.reorderSponsorsAction(U(1), [U(2)]),
      () =>
        a.requestSponsorLogoUploadAction({
          sponsorId: U(1),
          version: "v",
          filename: "a.png",
          type: "image/png",
          size: 1,
        }),
      () =>
        a.finalizeSponsorLogoUploadAction({
          sponsorId: U(1),
          version: "v",
          ticketId: U(2),
          altText: "",
        }),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    expect(calls).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
    expect(updateTag).not.toHaveBeenCalled();
  });

  it("categories: created OFF at the end; slug clashes reported; toggles and saves are versioned", async () => {
    const svc = await import("@/lib/cms/sponsors");
    respond = (call) =>
      call.op === "select"
        ? { data: [{ display_order: 4 }], error: null }
        : { data: null, error: null };
    expect(
      await svc.createSponsorCategory({
        name: "Gold",
        slug: "gold",
        description: "",
        displayStyle: "medium",
      }),
    ).toEqual({ ok: true });
    expect(calls.at(-1)).toMatchObject({
      op: "insert",
      payload: { name: "Gold", slug: "gold", is_enabled: false, display_order: 5 },
    });
    expect(updateTag.mock.calls).toEqual([["cms:sponsors"]]);

    respond = (call) =>
      call.op === "insert"
        ? {
            data: null,
            error: { code: "23505", message: "duplicate key sponsor_categories_slug_key" },
          }
        : { data: [], error: null };
    expect(
      await svc.createSponsorCategory({
        name: "Gold",
        slug: "gold",
        description: "",
        displayStyle: "medium",
      }),
    ).toMatchObject({ ok: false, reason: "invalid", errors: { slug: expect.any(String) } });

    updateTag.mockClear();
    respond = () => ({ data: [], error: null }); // no row at that version
    expect(await svc.setSponsorCategoryEnabled(U(1), "old", true)).toMatchObject({
      reason: "conflict",
    });
    expect(updateTag).not.toHaveBeenCalled();
    respond = () => ({ data: [{ id: U(1) }], error: null });
    expect(await svc.setSponsorCategoryEnabled(U(1), "v1", true)).toEqual({ ok: true });
    expect(calls.at(-1)).toMatchObject({
      op: "update",
      payload: { is_enabled: true },
      filters: [
        ["eq", "id", U(1)],
        ["eq", "updated_at", "v1"],
      ],
    });
    expect(updateTag.mock.calls).toEqual([["cms:sponsors"]]);
  });

  it("a category with sponsors cannot be deleted", async () => {
    const svc = await import("@/lib/cms/sponsors");
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "cms_category_not_empty", code: "P0001" },
    });
    expect(await svc.deleteSponsorCategory(U(1), "v")).toMatchObject({
      ok: false,
      reason: "invalid",
      error: expect.stringMatching(/still has sponsors/),
    });
    expect(updateTag).not.toHaveBeenCalled();
    expect(await svc.deleteSponsorCategory(U(1), "v")).toEqual({ ok: true });
    expect(rpc).toHaveBeenLastCalledWith("cms_delete_sponsor_category", {
      p_id: U(1),
      p_expected_updated_at: "v",
    });
  });

  it("sponsors: created as given (never published without a logo); saves check the stored logo and version", async () => {
    const svc = await import("@/lib/cms/sponsors");
    expect(await svc.createSponsor({ ...SPONSOR, status: "published" })).toMatchObject({
      ok: false,
      errors: { status: expect.any(String) },
    });
    expect(calls).toEqual([]);
    respond = (call) =>
      call.op === "select" ? { data: [], error: null } : { data: null, error: null };
    expect(await svc.createSponsor(SPONSOR)).toEqual({ ok: true });
    expect(calls.at(-1)).toMatchObject({
      table: "sponsors",
      op: "insert",
      payload: { name: "Acme Corp", status: "draft", display_order: 0, light_plate: false },
    });

    // save: the version matched no row → conflict
    respond = () => ({ data: null, error: null });
    expect(await svc.saveSponsor(U(9), "old", SPONSOR)).toMatchObject({ reason: "conflict" });
    // save: published, but the database holds no logo → refused before any update
    calls.length = 0;
    respond = () => ({ data: { category_id: U(1), logo_file_id: null }, error: null });
    expect(await svc.saveSponsor(U(9), "v1", { ...SPONSOR, status: "published" })).toMatchObject({
      reason: "invalid",
      errors: { status: "Upload a logo before publishing this sponsor." },
    });
    expect(calls.map((c) => c.op)).toEqual(["select"]);
    // save with a logo, moved to another category → appended at its end
    calls.length = 0;
    updateTag.mockClear();
    respond = (call) =>
      call.op === "update"
        ? { data: [{ id: U(9) }], error: null }
        : call.select === "display_order"
          ? { data: [{ display_order: 2 }], error: null }
          : { data: { category_id: U(1), logo_file_id: U(50) }, error: null };
    expect(
      await svc.saveSponsor(U(9), "v1", { ...SPONSOR, categoryId: U(2), status: "published" }),
    ).toEqual({ ok: true });
    const update = calls.at(-1)!;
    expect(update.payload).toMatchObject({
      category_id: U(2),
      status: "published",
      display_order: 3,
    });
    expect(update.filters).toEqual([
      ["eq", "id", U(9)],
      ["eq", "updated_at", "v1"],
    ]);
    expect(updateTag.mock.calls).toEqual([["cms:sponsors"]]);
  });

  it("delete and reorder go through the versioned RPCs", async () => {
    const svc = await import("@/lib/cms/sponsors");
    rpc.mockResolvedValueOnce({ data: null, error: { message: "cms_version_conflict" } });
    expect(await svc.deleteSponsor(U(9), "old")).toMatchObject({ reason: "conflict" });
    expect(await svc.deleteSponsor(U(9), "v")).toEqual({ ok: true });
    rpc.mockResolvedValueOnce({ data: null, error: { message: "cms_invalid_order" } });
    expect(await svc.reorderSponsors(U(1), [U(9)])).toMatchObject({ reason: "conflict" });
    expect(await svc.reorderSponsors(U(1), [U(9), U(8)])).toEqual({ ok: true });
    expect(rpc).toHaveBeenLastCalledWith("cms_reorder_sponsors", {
      p_category_id: U(1),
      p_ids: [U(9), U(8)],
    });
    expect(await svc.reorderSponsorCategories([U(2), U(1)])).toEqual({ ok: true });
    expect(rpc).toHaveBeenLastCalledWith("cms_reorder_sponsor_categories", {
      p_ids: [U(2), U(1)],
    });
    expect(updateTag.mock.calls).toEqual([["cms:sponsors"], ["cms:sponsors"], ["cms:sponsors"]]);
  });
});

describe("logo uploads (10.4 pipeline)", () => {
  const V = "2026-12-09T10:00:00.123456+00:00";

  it("issues a sponsor-logo ticket at logos/<uuid>; no SVG; stale versions refused", async () => {
    const { requestSponsorLogoUpload } = await import("@/lib/cms/media-admin");
    expect(
      await requestSponsorLogoUpload({
        sponsorId: U(9),
        version: V,
        filename: "logo.svg",
        type: "image/svg+xml",
        size: 10,
      }),
    ).toMatchObject({ ok: false, reason: "invalid" });
    respond = () => ({ data: { id: U(9), updated_at: "2026-12-09T09:00:00+00:00" }, error: null });
    expect(
      await requestSponsorLogoUpload({
        sponsorId: U(9),
        version: V,
        filename: "logo.png",
        type: "image/png",
        size: 1000,
      }),
    ).toMatchObject({ ok: false, reason: "conflict", error: expect.stringMatching(/sponsor/) });
    respond = (call) =>
      call.op === "insert"
        ? { data: { id: UUID, expires_at: "later" }, error: null }
        : { data: { id: U(9), updated_at: V }, error: null };
    expect(
      await requestSponsorLogoUpload({
        sponsorId: U(9),
        version: V,
        filename: "Logo.PNG",
        type: "image/png",
        size: 1000,
      }),
    ).toMatchObject({ ok: true, ticketId: UUID });
    const insert = calls.find((c) => c.op === "insert")!;
    expect(insert.payload).toMatchObject({ event_slug: null, kind: "sponsor-logo" });
    expect((insert.payload as { object_path: string }).object_path).toMatch(
      /^logos\/[0-9a-f-]{36}\.png$/,
    );
  });

  async function staged(path: string) {
    stagedBytes = new Uint8Array(
      await sharp({ create: { width: 40, height: 20, channels: 4, background: "#00000000" } })
        .png()
        .toBuffer(),
    );
    respond = (call) =>
      call.op === "update" && call.or
        ? {
            data: {
              id: UUID,
              event_slug: null,
              kind: "sponsor-logo",
              object_path: path,
              original_name: "Logo.png",
              declared_type: "image/png",
              declared_size: stagedBytes.byteLength,
              status: "processing",
              processing_at: "t",
            },
            error: null,
          }
        : { data: [], error: null };
  }

  it("finalize: claims (no event), validates bytes, publishes, links version-checked, refreshes cms:sponsors", async () => {
    const { finalizeSponsorLogoUpload } = await import("@/lib/cms/media-admin");
    const path = `logos/${UUID}.png`;
    await staged(path);
    rpc.mockResolvedValueOnce({
      data: { file_id: U(50), sponsor_id: U(9), updated_at: "new-version", repeated: false },
      error: null,
    });
    expect(
      await finalizeSponsorLogoUpload({
        sponsorId: U(9),
        version: V,
        ticketId: UUID,
        altText: " Acme ",
      }),
    ).toEqual({ ok: true, fileId: U(50), version: "new-version", repeated: false });
    expect(calls[0]!.filters).toEqual([
      ["eq", "id", UUID],
      ["is", "event_slug", null],
      ["eq", "kind", "sponsor-logo"],
    ]);
    expect(storageCalls.map(([b, m]) => `${b}:${m}`)).toEqual([
      "ashwamedh-staging:download",
      "ashwamedh-images:upload",
      "ashwamedh-staging:remove",
    ]);
    expect(rpc).toHaveBeenCalledWith("cms_finalize_sponsor_logo", {
      p_ticket_id: UUID,
      p_sponsor_id: U(9),
      p_expected_updated_at: V,
      p_file: {
        mime_type: "image/png",
        size_bytes: stagedBytes.byteLength,
        alt_text: "Acme",
        width: 40,
        height: 20,
      },
    });
    expect(updateTag.mock.calls).toEqual([["cms:sponsors"]]);
  });

  it("a version conflict rolls back: the public copy is removed again, nothing is refreshed", async () => {
    const { finalizeSponsorLogoUpload } = await import("@/lib/cms/media-admin");
    const path = `logos/${UUID}.png`;
    await staged(path);
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "cms_version_conflict", code: "P0001" },
    });
    expect(
      await finalizeSponsorLogoUpload({ sponsorId: U(9), version: V, ticketId: UUID }),
    ).toMatchObject({
      ok: false,
      reason: "conflict",
      error: "This sponsor was changed elsewhere. Reload the page and try again.",
    });
    expect(storageCalls.filter(([, m]) => m === "remove")).toEqual([
      ["ashwamedh-images", "remove", path],
      ["ashwamedh-staging", "remove", path],
    ]);
    expect(updateTag).not.toHaveBeenCalled();
  });
});

/* ---------- homepage section ---------- */

const pub = (over: Partial<PublicSponsorCategory> = {}): PublicSponsorCategory => ({
  id: U(1),
  slug: "title-sponsor",
  name: "Title Sponsor",
  description: null,
  style: "featured",
  sponsors: [
    {
      id: U(10),
      name: "Acme Corp",
      logo: { src: `${LOGOS}/${U(10)}.png`, alt: "Acme Corp logo" },
      lightPlate: true,
      website: "https://acme.example/",
      links: [{ kind: "instagram", label: "Instagram", href: "https://instagram.com/acme" }],
      description: "Official description.",
    },
    {
      id: U(11),
      name: "Beta Ltd",
      logo: { src: `${LOGOS}/${U(11)}.webp`, alt: "Beta Ltd logo" },
      lightPlate: false,
      website: null,
      links: [],
      description: null,
    },
  ],
  ...over,
});

describe("homepage section", () => {
  it("renders nothing without eligible sponsors (repository mode, or nothing published)", async () => {
    expect(html(<SponsorShowcase categories={[]} />)).toBe("");
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "repository");
    const { HomeSponsors } = await import("@/components/home/home-sponsors");
    expect(await HomeSponsors()).toBeNull();
  });

  it("a failing sponsor query is logged on the server and leaves the section out (homepage not broken)", async () => {
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "database");
    respond = () => ({ data: null, error: { message: "connection lost", code: "57P01" } });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { HomeSponsors } = await import("@/components/home/home-sponsors");
    expect(await HomeSponsors()).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toBe(
      "[cms] homepage sponsors not shown: Reading the sponsors failed: connection lost",
    );
    log.mockRestore();
  });

  it("Next.js control-flow errors are not swallowed by that guard", async () => {
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "database");
    const { notFound } = await import("next/navigation");
    respond = () => notFound();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { HomeSponsors } = await import("@/components/home/home-sponsors");
    await expect(HomeSponsors()).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK/);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("loads normally: the section renders the published sponsors as before", async () => {
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "database");
    vi.stubEnv("SUPABASE_URL", ORIGIN);
    respond = () => ({
      data: [
        cat(1, [row(10, 1, { website_url: "https://acme.example/" })], {
          display_style: "featured",
        }),
      ],
      error: null,
    });
    const { HomeSponsors } = await import("@/components/home/home-sponsors");
    const section = await HomeSponsors();
    expect(section).not.toBeNull();
    const markup = html(section);
    expect(markup).toMatch(/<h2 id="sponsors-title"[^>]*>Sponsors &amp; Partners<\/h2>/);
    expect(markup).toMatch(/<h3[^>]*>Category 1<\/h3>/);
    expect(markup).toContain('data-sponsor-style="featured"');
    expect(markup).toContain('alt="Sponsor 10 logo"');
    expect(markup).toContain(
      'href="https://acme.example/" target="_blank" rel="noopener noreferrer sponsored"',
    );
  });
  it("sits after the Venue / Campus Map preview, as the last homepage section before the footer", () => {
    const page = readFileSync(join(process.cwd(), "src", "app", "page.tsx"), "utf8");
    const body = page.slice(page.indexOf("return ("));
    const venue = body.indexOf("<VenueMap showLink />");
    const sponsors = body.indexOf("<HomeSponsors />");
    expect(venue).toBeGreaterThan(0);
    expect(sponsors).toBeGreaterThan(venue);
    expect(body.slice(sponsors + "<HomeSponsors />".length)).not.toMatch(/<section|<Home[A-Z]/);
    expect(body.match(/<HomeSponsors \/>/g)).toHaveLength(1);
  });

  it("categories in order; style-driven sizes; light plate only where set; safe external links", () => {
    vi.stubEnv("SUPABASE_URL", ORIGIN);
    const markup = html(
      <SponsorShowcase
        categories={[
          pub(),
          pub({
            id: U(2),
            slug: "media-partner",
            name: "Media Partner",
            style: "compact",
            sponsors: [{ ...pub().sponsors[1]!, id: U(12), name: "Gamma News" }],
          }),
          pub({
            id: U(3),
            slug: "dropped",
            name: "Dropped",
            sponsors: [
              {
                ...pub().sponsors[1]!,
                id: U(13),
                logo: { src: "https://evil.example/logo.png", alt: "x" },
              },
            ],
          }),
        ]}
      />,
    );
    expect([...markup.matchAll(/<h3[^>]*>([^<]+)<\/h3>/g)].map((m) => m[1])).toEqual([
      "Title Sponsor",
      "Media Partner",
    ]);
    expect(markup).not.toContain("evil.example");
    expect(markup).toContain('data-sponsor-style="featured"');
    expect(markup).toContain('data-sponsor-style="compact"');
    expect(markup).toContain("sm:w-[calc((100%_-_1rem)/2)]"); // featured: two per row
    expect(markup).toContain("lg:w-[calc((100%_-_5rem)/6)]"); // compact: six per row
    expect(markup.match(/data-light-plate/g)).toHaveLength(1);
    expect(markup.match(/bg-plate/g)).toHaveLength(1);
    expect(markup).toMatch(/object-contain/);
    // website wraps the logo; social links separate; all external links are safe
    expect(markup).toMatch(
      /<a href="https:\/\/acme\.example\/" target="_blank" rel="noopener noreferrer sponsored"[^>]*><span[^>]*data-light-plate/,
    );
    expect(markup).toContain('href="https://instagram.com/acme"');
    const anchors = [...markup.matchAll(/<a [^>]*>/g)].map((m) => m[0]);
    expect(anchors).toHaveLength(2);
    for (const a of anchors) {
      expect(a).toContain('target="_blank"');
      expect(a).toContain('rel="noopener noreferrer sponsored"');
    }
    expect(markup).toContain("(opens in new tab)");
    // names and descriptions only on the larger styles, and only as given
    expect(markup).toContain("Official description.");
    expect(markup).not.toMatch(/>Gamma News</);
    expect(markup).toContain('alt="Beta Ltd logo"');
    vi.unstubAllEnvs();
  });
});
