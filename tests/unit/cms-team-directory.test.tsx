import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TeamDirectory } from "@/components/sections/team-directory";
import { photoAuthorization, validateTeamMember } from "@/lib/cms/collection-form";
import { planCleanup, type CleanupFile } from "@/lib/cms/cleanup";
import { buildDirectory, type PublicTeamDirectory } from "@/lib/cms/team-directory";
import { teamPhotoSrc } from "@/lib/media";
import { directoryOrder, initials } from "@/lib/team-directory";

/**
 * Leadership & Team Directory: validation, the hierarchy order, the photo URL allowlist, the
 * public loader (published only, visibility, legacy columns), admin services and actions (session,
 * versions), the photo upload pipeline, cleanup and the public page.
 */

const ORIGIN = "https://abcdefghijklmnop.supabase.co";
const TEAM = `${ORIGIN}/storage/v1/object/public/ashwamedh-images/team`;
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const UUID = "0b9f5d4e-8c5a-4f6e-9a1b-2c3d4e5f6a7b";
const TODAY = new Date("2026-12-09T06:00:00Z");
const SOURCE = {
  sourceKind: "owner-confirmed",
  sourceReference: "Committee list",
  sourceDate: "2026-12-01",
};
const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");

/* ---------- validation ---------- */

describe("validation", () => {
  const base = { name: " A  Name ", role: "Principal", groupLabel: "College", ...SOURCE };

  it("authorities need a tier; team profiles never keep one; description optional ≤ 300", () => {
    expect(
      validateTeamMember(
        { ...base, profileType: "authority", authorityTier: "principal", description: " " },
        TODAY,
      ),
    ).toEqual({
      ok: true,
      payload: {
        profile_type: "authority",
        authority_tier: "principal",
        name: "A Name",
        role: "Principal",
        group_label: "College",
        description: null,
        status: "draft",
        source_kind: "owner-confirmed",
        source_reference: "Committee list",
        source_date: "2026-12-01",
      },
    });
    expect(
      validateTeamMember(
        { ...base, profileType: "team", authorityTier: "principal", description: "Leads events." },
        TODAY,
      ),
    ).toMatchObject({ ok: true, payload: { authority_tier: null, description: "Leads events." } });
    const bad = validateTeamMember(
      { ...base, profileType: "authority", authorityTier: "dean", description: "x".repeat(301) },
      TODAY,
    );
    expect(Object.keys((bad as { errors: object }).errors).sort()).toEqual([
      "authorityTier",
      "description",
    ]);
  });

  it("the profile type is required — nothing is defaulted", () => {
    for (const profileType of ["", "guest"])
      expect(validateTeamMember({ ...base, profileType }, TODAY)).toMatchObject({
        ok: false,
        errors: { profileType: expect.any(String) },
      });
  });

  it("a photo authorization is required, trimmed, ≤ 200", () => {
    expect(photoAuthorization("  Principal's  office ")).toEqual({
      ok: true,
      payload: "Principal's office",
    });
    expect(photoAuthorization(" ").ok).toBe(false);
    expect(photoAuthorization(undefined).ok).toBe(false);
    expect(photoAuthorization("x".repeat(201)).ok).toBe(false);
  });
});

/* ---------- order, monogram, photo URL ---------- */

describe("directory order", () => {
  it("authorities first by hierarchy, then the admin's order; team by the admin's order", () => {
    const p = (
      id: string,
      profileType: string,
      authorityTier: string | null,
      sortOrder: number,
    ) => ({
      id,
      profileType,
      authorityTier,
      sortOrder,
    });
    expect(
      directoryOrder([
        p("team-0", "team", null, 0),
        p("hod-1", "authority", "hod", 1),
        p("principal", "authority", "principal", 9),
        p("team-2", "team", null, 2),
        p("other", "authority", "other", 3),
        p("hod-0", "authority", "hod", 0),
        p("vp", "authority", "vice-principal", 5),
        p("fc", "authority", "faculty-coordinator", 4),
      ]).map((x) => x.id),
    ).toEqual(["principal", "vp", "hod-0", "hod-1", "fc", "other", "team-0", "team-2"]);
  });

  it("monogram initials, never a face", () => {
    expect(initials("Asha  Rao")).toBe("AR");
    expect(initials("dr. k. s. menon")).toBe("DM");
    expect(initials("Single")).toBe("S");
    expect(initials("  ")).toBe("");
  });
});

describe("teamPhotoSrc", () => {
  it("accepts only the exact Storage team URL", () => {
    expect(teamPhotoSrc(`${TEAM}/${UUID}.jpg`, ORIGIN)).toBe(`${TEAM}/${UUID}.jpg`);
    for (const url of [
      `${TEAM}/sub/${UUID}.jpg`,
      `${TEAM}/${UUID}.jpg?x=1`,
      `${TEAM}/${UUID}.svg`,
      `${ORIGIN}/storage/v1/object/public/ashwamedh-images/logos/${UUID}.png`,
      `${ORIGIN}/storage/v1/object/public/ashwamedh-staging/team/${UUID}.png`,
      `https://evil.example/storage/v1/object/public/ashwamedh-images/team/${UUID}.png`,
      `${TEAM}/%2e%2e/${UUID}.png`,
    ])
      expect(teamPhotoSrc(url, ORIGIN), url).toBeNull();
    expect(teamPhotoSrc(`${TEAM}/${UUID}.jpg`, null)).toBeNull();
  });
});

/* ---------- building the public directory ---------- */

const row = (n: number, over: Record<string, unknown> = {}) => ({
  id: U(n),
  profile_type: "team",
  authority_tier: null,
  name: `Person ${n}`,
  role: `Role ${n}`,
  group_label: "Core",
  description: null,
  status: "published",
  sort_order: n,
  photo_file_id: null,
  photo_authorization: null,
  source_kind: "owner-confirmed",
  source_reference: "List",
  source_date: "2026-12-01",
  updated_at: "v",
  photo: null,
  ...over,
});

describe("buildDirectory", () => {
  it("authorities before the team; team grouped by category; only exact team photo paths", () => {
    const dir = buildDirectory(
      [
        row(1, { group_label: "Technical" }),
        row(2, { profile_type: "authority", authority_tier: "hod", group_label: "CSE" }),
        row(3, {
          profile_type: "authority",
          authority_tier: "principal",
          group_label: "College",
          photo: { bucket: "ashwamedh-images", path: `team/${UUID}.jpg`, alt_text: null },
        }),
        row(4, { group_label: "Cultural" }),
        row(6, { status: "draft", group_label: "Hidden" }),
        row(5, {
          group_label: "Technical",
          photo: { bucket: "ashwamedh-images", path: `logos/${UUID}.png`, alt_text: "x" },
        }),
      ] as never,
      ORIGIN,
    );
    expect(dir.authorities.map((a) => a.name)).toEqual(["Person 3", "Person 2"]);
    expect(dir.authorities[0]!.photo).toEqual({ src: `${TEAM}/${UUID}.jpg`, alt: "" });
    expect(dir.teamGroups.map((g) => [g.label, g.members.map((m) => m.name)])).toEqual([
      ["Technical", ["Person 1", "Person 5"]],
      ["Cultural", ["Person 4"]],
    ]);
    expect(dir.teamGroups[0]!.members[1]!.photo).toBeNull();
  });

  it("team categories: the fixed order first (case / spaces ignored), then the rest as entered", () => {
    const dir = buildDirectory(
      [
        row(1, { group_label: "President" }),
        row(2, { group_label: "Media" }),
        row(3, { group_label: "technical" }),
        row(4, { group_label: "Core Team" }),
        row(5, { group_label: " Overall  Management Committee " }),
        row(6, { group_label: "Overall Management Committee" }),
        row(7, { group_label: "Hospitality" }),
        row(8, { group_label: "President" }),
      ] as never,
      ORIGIN,
    );
    expect(dir.teamGroups.map((g) => [g.label, g.members.map((m) => m.name)])).toEqual([
      [" Overall  Management Committee ", ["Person 5"]],
      ["Overall Management Committee", ["Person 6"]],
      ["President", ["Person 1", "Person 8"]],
      ["technical", ["Person 3"]],
      ["Core Team", ["Person 4"]],
      ["Media", ["Person 2"]],
      ["Hospitality", ["Person 7"]],
    ]);
  });
});

/* ---------- mocked Supabase: loader, services, actions, uploads ---------- */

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
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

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

const loader = async () => {
  vi.resetModules();
  vi.stubEnv("CMS_CONTENT_SOURCE", "database");
  return (await import("@/lib/cms/team-directory")).loadTeamDirectory;
};

describe("public loader", () => {
  it("repository mode: an empty directory, no database", async () => {
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "repository");
    const { loadTeamDirectory } = await import("@/lib/cms/team-directory");
    expect(await loadTeamDirectory()).toEqual({ authorities: [], teamGroups: [] });
    expect(calls).toEqual([]);
  });

  it("published only, through cms:team, with the photo join; authorities first", async () => {
    respond = (call) =>
      call.table === "team_directory_settings"
        ? { data: { is_visible: true }, error: null }
        : {
            data: [
              row(1),
              row(2, { profile_type: "authority", authority_tier: "faculty-coordinator" }),
            ],
            error: null,
          };
    const result = await (await loader())();
    expect(result!.authorities.map((a) => a.id)).toEqual([U(2)]);
    expect(result!.teamGroups.map((g) => g.members.map((m) => m.id))).toEqual([[U(1)]]);
    const team = calls.find((c) => c.table === "team_members")!;
    expect(team.filters).toEqual([["eq", "status", "published"]]);
    expect(team.tags).toEqual(["cms:team"]);
    expect(team.select).toContain("cms_files!team_members_photo_file_id_fkey");
    expect(team.select).not.toContain("photo_authorization");
    expect(team.select).not.toContain("source_");
  });

  it("hidden directory: null, and the profiles are not even read", async () => {
    respond = (call) =>
      call.table === "team_directory_settings"
        ? { data: { is_visible: false }, error: null }
        : { data: [row(1)], error: null };
    expect(await (await loader())()).toBeNull();
    expect(calls.map((c) => c.table)).toEqual(["team_directory_settings"]);
  });

  it("before the migrations: missing settings table = visible; missing columns = the 10.6 list; missing table = empty", async () => {
    respond = (call) =>
      call.table === "team_directory_settings"
        ? { data: null, error: { message: "missing", code: "PGRST205" } }
        : call.select?.includes("profile_type")
          ? { data: null, error: { message: "column", code: "42703" } }
          : {
              data: [
                {
                  id: U(1),
                  name: "A",
                  role: "R",
                  group_label: "Core",
                  status: "published",
                  sort_order: 0,
                },
              ],
              error: null,
            };
    expect(await (await loader())()).toEqual({
      authorities: [],
      teamGroups: [
        {
          label: "Core",
          members: [
            {
              id: U(1),
              name: "A",
              designation: "R",
              affiliation: "Core",
              description: null,
              photo: null,
            },
          ],
        },
      ],
    });
    // PostgREST reports the missing photo relationship before the missing columns.
    calls.length = 0;
    respond = (call) =>
      call.table === "team_directory_settings"
        ? { data: null, error: { message: "missing", code: "PGRST205" } }
        : call.select?.includes("profile_type")
          ? { data: null, error: { message: "no relationship", code: "PGRST200" } }
          : { data: [], error: null };
    expect(await (await loader())()).toEqual({ authorities: [], teamGroups: [] });
    expect(calls.filter((c) => c.table === "team_members")).toHaveLength(2);
    respond = () => ({ data: null, error: { message: "missing", code: "42P01" } });
    expect(await (await loader())()).toEqual({ authorities: [], teamGroups: [] });
    respond = () => ({ data: null, error: { message: "down", code: "57P01" } });
    await expect((await loader())()).rejects.toThrow(/directory settings failed/);
  });
});

describe("admin services and actions", () => {
  it("every action needs the admin session; nothing is read or written without it", async () => {
    signedIn = false;
    const a = await import("@/app/admin/team/actions");
    for (const run of [
      () => a.createTeamMemberAction({}),
      () => a.saveTeamMemberAction(U(1), "v", {}),
      () => a.deleteTeamMemberAction(U(1), "v"),
      () => a.reorderTeamAction([U(1)]),
      () => a.setTeamDirectoryVisibleAction(false, "v"),
      () => a.removeTeamPhotoAction(U(1), "v"),
      () =>
        a.requestTeamPhotoUploadAction({
          memberId: U(1),
          version: "v",
          authorization: "Letter",
          filename: "a.jpg",
          type: "image/jpeg",
          size: 1,
        }),
      () =>
        a.finalizeTeamPhotoUploadAction({
          memberId: U(1),
          version: "v",
          ticketId: U(2),
          authorization: "Letter",
          altText: "",
        }),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    const svc = await import("@/lib/cms/team-directory");
    await expect(svc.listTeamDirectoryForAdmin()).rejects.toBeInstanceOf(Redirect);
    await expect(svc.setTeamDirectoryVisible(true, "v")).rejects.toBeInstanceOf(Redirect);
    expect(calls).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("create appends to the order with the new fields; invalid input writes nothing", async () => {
    const svc = await import("@/lib/cms/team-directory");
    expect(
      await svc.createTeamMember({
        profileType: "authority",
        name: "A",
        role: "B",
        groupLabel: "C",
        ...SOURCE,
      }),
    ).toMatchObject({
      ok: false,
      reason: "invalid",
      errors: { authorityTier: expect.any(String) },
    });
    expect(calls).toEqual([]);
    respond = (call) =>
      call.op === "select"
        ? { data: [{ sort_order: 6 }], error: null }
        : { data: null, error: null };
    expect(
      await svc.createTeamMember({
        profileType: "authority",
        authorityTier: "hod",
        name: "A",
        role: "B",
        groupLabel: "C",
        description: "D",
        ...SOURCE,
      }),
    ).toEqual({ ok: true });
    expect(calls.at(-1)!.payload).toMatchObject({
      profile_type: "authority",
      authority_tier: "hod",
      description: "D",
      status: "draft",
      sort_order: 7,
    });
    expect(updateTag.mock.calls).toEqual([["cms:team"]]);
  });

  it("delete and photo removal go through versioned RPCs; conflicts are reported", async () => {
    const svc = await import("@/lib/cms/team-directory");
    rpc.mockResolvedValueOnce({ data: null, error: { message: "cms_version_conflict" } });
    expect(await svc.deleteTeamMember(U(1), "old")).toMatchObject({ reason: "conflict" });
    expect(rpc).toHaveBeenLastCalledWith("cms_delete_team_member", {
      p_id: U(1),
      p_expected_updated_at: "old",
    });
    expect(updateTag).not.toHaveBeenCalled();
    expect(await svc.removeTeamPhoto(U(1), "v1")).toEqual({ ok: true });
    expect(rpc).toHaveBeenLastCalledWith("cms_remove_team_photo", {
      p_id: U(1),
      p_expected_updated_at: "v1",
    });
    expect(updateTag.mock.calls).toEqual([["cms:team"]]);
  });

  it("visibility: version-checked update of the single settings row", async () => {
    const svc = await import("@/lib/cms/team-directory");
    respond = () => ({ data: [], error: null });
    expect(await svc.setTeamDirectoryVisible(false, "old")).toMatchObject({ reason: "conflict" });
    respond = () => ({ data: [{ id: 1 }], error: null });
    expect(await svc.setTeamDirectoryVisible(false, "v1")).toEqual({ ok: true });
    expect(calls.at(-1)).toMatchObject({
      table: "team_directory_settings",
      op: "update",
      payload: { is_visible: false },
      filters: [
        ["eq", "id", 1],
        ["eq", "updated_at", "v1"],
      ],
    });
    const a = await import("@/app/admin/team/actions");
    expect(await a.setTeamDirectoryVisibleAction("false", "v1")).toMatchObject({
      ok: false,
      reason: "invalid",
    });
  });

  it("the admin list: every status, directory order, visibility; null before the migration", async () => {
    const svc = await import("@/lib/cms/team-directory");
    respond = (call) =>
      call.table === "team_directory_settings"
        ? { data: { is_visible: false, updated_at: "s1" }, error: null }
        : {
            data: [
              row(1, { status: "draft" }),
              row(2, {
                profile_type: "authority",
                authority_tier: "principal",
                photo_authorization: "Letter",
                photo: { bucket: "ashwamedh-images", path: `team/${UUID}.png`, alt_text: "P" },
              }),
            ],
            error: null,
          };
    const list = await svc.listTeamDirectoryForAdmin();
    expect(list!.members.map((m) => [m.id, m.status, m.photoUrl])).toEqual([
      [U(2), "published", `${TEAM}/${UUID}.png`],
      [U(1), "draft", null],
    ]);
    expect(list).toMatchObject({ visible: false, visibilityVersion: "s1" });
    for (const code of ["42703", "PGRST200"]) {
      respond = () => ({ data: null, error: { message: "before the migration", code } });
      expect(await svc.listTeamDirectoryForAdmin()).toBeNull();
    }
  });
});

describe("photo uploads (10.4 pipeline)", () => {
  const V = "2026-12-09T10:00:00.123456+00:00";

  it("ticket: authorization first, images only, version-checked, at team/<uuid>", async () => {
    const { requestTeamPhotoUpload } = await import("@/lib/cms/media-admin");
    const input = {
      memberId: U(9),
      version: V,
      authorization: "Principal's office",
      filename: "Photo.JPG",
      type: "image/jpeg",
      size: 1000,
    };
    expect(await requestTeamPhotoUpload({ ...input, authorization: " " })).toMatchObject({
      ok: false,
      reason: "invalid",
      error: expect.stringMatching(/authorized/),
    });
    expect(
      await requestTeamPhotoUpload({ ...input, filename: "a.svg", type: "image/svg+xml" }),
    ).toMatchObject({ ok: false, reason: "invalid" });
    expect(calls).toEqual([]);
    respond = () => ({ data: { id: U(9), updated_at: "2026-12-09T09:00:00+00:00" }, error: null });
    expect(await requestTeamPhotoUpload(input)).toMatchObject({
      ok: false,
      reason: "conflict",
      error: expect.stringMatching(/profile/),
    });
    respond = (call) =>
      call.op === "insert"
        ? { data: { id: UUID, expires_at: "later" }, error: null }
        : { data: { id: U(9), updated_at: V }, error: null };
    expect(await requestTeamPhotoUpload(input)).toMatchObject({ ok: true, ticketId: UUID });
    const insert = calls.find((c) => c.op === "insert")!;
    expect(insert.payload).toMatchObject({ event_slug: null, kind: "team-photo" });
    expect((insert.payload as { object_path: string }).object_path).toMatch(
      /^team\/[0-9a-f-]{36}\.jpg$/,
    );
    expect(storageCalls[0]![0]).toBe("ashwamedh-staging");
  });

  async function staged(path: string) {
    stagedBytes = new Uint8Array(
      await sharp({ create: { width: 40, height: 50, channels: 3, background: "#456789" } })
        .jpeg()
        .toBuffer(),
    );
    respond = (call) =>
      call.op === "update" && call.or
        ? {
            data: {
              id: UUID,
              event_slug: null,
              kind: "team-photo",
              object_path: path,
              original_name: "Photo.jpg",
              declared_type: "image/jpeg",
              declared_size: stagedBytes.byteLength,
              status: "processing",
              processing_at: "t",
            },
            error: null,
          }
        : { data: [], error: null };
  }

  it("finalize: claims, validates bytes, publishes, links with the authorization, refreshes cms:team", async () => {
    const { finalizeTeamPhotoUpload } = await import("@/lib/cms/media-admin");
    const path = `team/${UUID}.jpg`;
    await staged(path);
    rpc.mockResolvedValueOnce({
      data: { file_id: U(50), member_id: U(9), updated_at: "new-version", repeated: false },
      error: null,
    });
    expect(
      await finalizeTeamPhotoUpload({
        memberId: U(9),
        version: V,
        ticketId: UUID,
        authorization: "  Principal's   office ",
        altText: " Portrait ",
      }),
    ).toEqual({ ok: true, fileId: U(50), version: "new-version", repeated: false });
    expect(calls[0]!.filters).toEqual([
      ["eq", "id", UUID],
      ["is", "event_slug", null],
      ["eq", "kind", "team-photo"],
    ]);
    expect(storageCalls.map(([b, m]) => `${b}:${m}`)).toEqual([
      "ashwamedh-staging:download",
      "ashwamedh-images:upload",
      "ashwamedh-staging:remove",
    ]);
    expect(rpc).toHaveBeenCalledWith("cms_finalize_team_photo", {
      p_ticket_id: UUID,
      p_member_id: U(9),
      p_expected_updated_at: V,
      p_authorization: "Principal's office",
      p_file: {
        mime_type: "image/jpeg",
        size_bytes: stagedBytes.byteLength,
        alt_text: "Portrait",
        width: 40,
        height: 50,
      },
    });
    expect(updateTag.mock.calls).toEqual([["cms:team"]]);
  });

  it("finalize without an authorization never claims; a conflict removes the public copy", async () => {
    const { finalizeTeamPhotoUpload } = await import("@/lib/cms/media-admin");
    expect(
      await finalizeTeamPhotoUpload({
        memberId: U(9),
        version: V,
        ticketId: UUID,
        authorization: "",
      }),
    ).toMatchObject({ ok: false, reason: "invalid" });
    expect(calls).toEqual([]);
    const path = `team/${UUID}.jpg`;
    await staged(path);
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "cms_version_conflict", code: "P0001" },
    });
    expect(
      await finalizeTeamPhotoUpload({
        memberId: U(9),
        version: V,
        ticketId: UUID,
        authorization: "Letter",
      }),
    ).toMatchObject({
      ok: false,
      reason: "conflict",
      error: "This profile was changed elsewhere. Reload the page and try again.",
    });
    expect(storageCalls.filter(([, m]) => m === "remove")).toEqual([
      ["ashwamedh-images", "remove", path],
      ["ashwamedh-staging", "remove", path],
    ]);
    expect(updateTag).not.toHaveBeenCalled();
  });
});

/* ---------- cleanup keeps photos in use ---------- */

describe("cleanup and team photos", () => {
  const NOW = new Date("2026-12-09T12:00:00Z");
  const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
  const file = (n: number, over: Partial<CleanupFile> = {}): CleanupFile => ({
    id: U(n),
    bucket: "ashwamedh-images",
    path: `team/${U(n)}.jpg`,
    uploaded_at: ago(100),
    detached_at: ago(30),
    ...over,
  });

  it("never deletes a photo in use; removes detached ones after the grace; leaves other names alone", () => {
    const plan = planCleanup({
      now: NOW,
      files: [file(1, { detached_at: null }), file(2), file(3, { detached_at: ago(2) })],
      referenced: new Set([U(1)]),
      tickets: [],
      objects: [
        { bucket: "ashwamedh-images", path: `team/${U(9)}.jpg`, writtenAt: ago(30) },
        { bucket: "ashwamedh-images", path: "team/manual.jpg", writtenAt: ago(900) },
        { bucket: "ashwamedh-images", path: `team/old/${U(8)}.jpg`, writtenAt: ago(900) },
      ],
    });
    expect(plan.files.map((f) => f.id)).toEqual([U(2)]);
    expect(plan.kept.inUse).toBe(1);
    expect(plan.orphans.map((o) => o.path)).toEqual([`team/${U(9)}.jpg`]);
  });

  it("loadCleanupInputs counts profile photos as referenced; tolerates the missing column", async () => {
    const { loadCleanupInputs } = await import("@/lib/cms/cleanup");
    const listed: string[] = [];
    const make = (team: Reply) =>
      ({
        from: (table: string) => {
          const reply =
            table === "team_members"
              ? team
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
        storage: {
          from: () => ({
            list: async (prefix: string) => (listed.push(prefix), { data: [], error: null }),
          }),
        },
      }) as never;
    const withPhotos = await loadCleanupInputs(
      make({ data: [{ photo_file_id: U(5) }, { photo_file_id: null }], error: null }),
      NOW,
    );
    expect([...withPhotos.referenced].sort()).toEqual([U(1), U(5)]);
    expect(listed).toContain("team");
    const before = await loadCleanupInputs(
      make({ data: null, error: { message: "column", code: "42703" } }),
      NOW,
    );
    expect([...before.referenced]).toEqual([U(1)]);
    await expect(
      loadCleanupInputs(make({ data: null, error: { message: "down", code: "57P01" } }), NOW),
    ).rejects.toThrow(/Loading team photos failed/);
  });
});

/* ---------- public rendering ---------- */

const profile = (n: number, over: object = {}) => ({
  id: U(n),
  name: `Person ${n}`,
  designation: `Designation ${n}`,
  affiliation: `Department ${n}`,
  description: null,
  photo: null,
  ...over,
});

describe("public page", () => {
  it("Higher Authorities before the Ashwamedh Team; photos in one frame; monogram without a photo", () => {
    vi.stubEnv("SUPABASE_URL", ORIGIN);
    const directory: PublicTeamDirectory = {
      authorities: [
        profile(1, { photo: { src: `${TEAM}/${UUID}.jpg`, alt: "" }, description: "Welcome." }),
      ],
      teamGroups: [
        { label: "Technical", members: [profile(2)] },
        {
          label: "Cultural",
          members: [profile(3, { photo: { src: `https://evil.example/${UUID}.jpg`, alt: "x" } })],
        },
      ],
    };
    const markup = html(<TeamDirectory directory={directory} />);
    const authorities = markup.indexOf("Higher Authorities");
    const team = markup.indexOf("Ashwamedh Team");
    expect(authorities).toBeGreaterThan(-1);
    expect(team).toBeGreaterThan(authorities);
    expect(markup.indexOf("Person 1")).toBeLessThan(team);
    expect(markup.indexOf("Person 2")).toBeGreaterThan(team);
    expect(markup).toMatch(/<h3[^>]*>Technical<\/h3>/);
    expect(markup).toContain("Welcome.");
    expect(markup.match(/<img/g)).toHaveLength(1);
    expect(markup).toContain(`src="/_next/image?url=${encodeURIComponent(`${TEAM}/${UUID}.jpg`)}`);
    expect(markup).not.toContain("evil.example");
    expect(markup.match(/aspect-\[4\/5\]/g)).toHaveLength(3);
    expect(markup.match(/data-testid="monogram"/g)).toHaveLength(2);
    expect(markup).not.toMatch(/mailto:|tel:/);
  });

  it("a section without profiles is left out", () => {
    const markup = html(
      <TeamDirectory
        directory={{ authorities: [], teamGroups: [{ label: "Core", members: [profile(2)] }] }}
      />,
    );
    expect(markup).not.toContain("Higher Authorities");
    expect(markup).toContain("Ashwamedh Team");
  });

  it("the page: Coming Soon while hidden or empty; the directory once published", async () => {
    respond = (call) =>
      call.table === "team_directory_settings"
        ? { data: { is_visible: false }, error: null }
        : { data: [row(1)], error: null };
    await loader();
    let page = html(await (await import("@/app/team/page")).default());
    expect(page).toContain("Organising committee will be announced.");
    expect(page).not.toContain("Person 1");

    respond = () => ({ data: [], error: null });
    await loader();
    page = html(await (await import("@/app/team/page")).default());
    expect(page).toContain("Organising committee will be announced.");

    respond = (call) =>
      call.table === "team_directory_settings"
        ? { data: { is_visible: true }, error: null }
        : { data: [row(1)], error: null };
    await loader();
    page = html(await (await import("@/app/team/page")).default());
    expect(page).toContain("Person 1");
    expect(page).toContain("Ashwamedh Team");
    expect(page).not.toContain("Organising committee will be announced.");
  });

  it("the loading state shows no names or faces", async () => {
    const loading = html((await import("@/app/team/loading")).default());
    expect(loading).toContain("Loading the team");
    expect(loading).not.toMatch(/<img|Person/);
  });
});

/* ---------- admin manager (rendered on the server) ---------- */

describe("admin manager", () => {
  const view = (n: number, over: object = {}) => ({
    id: U(n),
    version: `v${n}`,
    profileType: "team" as const,
    authorityTier: "",
    name: `Person ${n}`,
    role: `Role ${n}`,
    groupLabel: "Core",
    description: "",
    status: "draft" as const,
    photoUrl: null,
    photoAlt: "",
    photoAuthorization: "",
    ...SOURCE,
    ...over,
  });

  it("two lists, authorities first; the visibility switch; photo upload needs an authorization", async () => {
    const { TeamManager } = await import("@/components/admin/team-manager");
    const markup = html(
      <TeamManager
        directory={{ visible: true, version: "s1" }}
        maxBytes={5 * 1024 * 1024}
        types={["image/jpeg", "image/png", "image/webp"]}
        members={[
          view(1, { profileType: "authority", authorityTier: "principal", status: "published" }),
          view(2, { profileType: "authority", authorityTier: "hod" }),
          view(3, {
            photoUrl: `${TEAM}/${UUID}.jpg`,
            photoAuthorization: "Principal's office",
          }),
        ]}
      />,
    );
    expect(markup).toContain("Hide the directory");
    expect(markup.indexOf("Higher Authorities (2)")).toBeLessThan(
      markup.indexOf("Ashwamedh Team (1)"),
    );
    expect(markup).toContain("Photo authorization (required)");
    expect(markup).toContain("Authorization: Principal&#x27;s office");
    expect(markup).toContain("Remove photo");
    expect(markup).toContain("Enabled — shown on the site");
    // Principal and HOD are different positions: neither can move past the other.
    const moves = [...markup.matchAll(/<button([^>]*)>Move (up|down)/g)];
    expect(moves.slice(0, 4).map((m) => m[1]!.includes("disabled"))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(markup).not.toMatch(/mailto:|tel:/);
  });

  it("hidden directory: offers to show it", async () => {
    const { TeamManager } = await import("@/components/admin/team-manager");
    expect(
      html(
        <TeamManager
          directory={{ visible: false, version: "s1" }}
          maxBytes={1}
          types={[]}
          members={[]}
        />,
      ),
    ).toContain("Show the directory");
  });
});
