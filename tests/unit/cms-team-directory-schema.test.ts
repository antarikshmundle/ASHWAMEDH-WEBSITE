import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Leadership & Team Directory migration on a real PostgreSQL (PGlite), after every earlier one. */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const DIRECTORY = "20261211120000_cms_team_directory.sql";
let db: PGlite;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SOURCE = {
  source_kind: "owner-confirmed",
  source_reference: "Committee list",
  source_date: "2026-12-01",
};

async function fails(sql: string, params: unknown[] = []): Promise<string> {
  try {
    await db.query(sql, params);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}
const one = async <T>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows[0]!;
const member = (n: number, over: object = {}) => {
  const row: Record<string, unknown> = {
    id: uuid(n),
    name: `Person ${n}`,
    role: "Role",
    group_label: "Group",
    ...SOURCE,
    ...over,
  };
  const cols = Object.keys(row);
  return fails(
    `insert into public.team_members (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})`,
    Object.values(row),
  );
};
const ticket = (n: number, path: string, kind = "team-photo", status = "processing") =>
  db.query(
    `insert into public.cms_upload_tickets (id, event_slug, kind, object_path, original_name, declared_type, declared_size, status, processing_at)
     values ($1, null, $2, $3, 'photo.jpg', 'image/jpeg', 1000, $4, now())`,
    [uuid(n), kind, path, status],
  );
const FILE = JSON.stringify({
  mime_type: "image/jpeg",
  size_bytes: 1000,
  alt_text: " Portrait ",
  width: 600,
  height: 750,
});
const finalize = (ticketN: number, memberN: number, version: string, auth = "Principal's office") =>
  db.query<{ v: { file_id: string; member_id: string; updated_at: string; repeated: boolean } }>(
    "select public.cms_finalize_team_photo($1, $2, $3::timestamptz, $4, $5::jsonb) as v",
    [uuid(ticketN), uuid(memberN), version, auth, FILE],
  );
const version = async (n: number) =>
  (
    await one<{ v: string }>(
      "select updated_at::text as v from public.team_members where id = $1",
      [uuid(n)],
    )
  ).v;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean,
      file_size_limit bigint, allowed_mime_types text[]);`);
  const files = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  // An existing team row from before the directory migration keeps its content.
  for (const file of files) {
    if (file === DIRECTORY)
      await db.query(
        `insert into public.team_members (id, name, role, group_label, status, source_kind, source_reference, source_date)
         values ($1, 'Existing', 'Coordinator', 'Core', 'published', 'owner-confirmed', 'List', '2026-10-01')`,
        [uuid(1)],
      );
    await db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  }
}, 60_000);
afterAll(() => db?.close());

describe("existing data and seed", () => {
  it("existing rows become team profiles, unchanged; only the settings row is seeded", async () => {
    expect(
      await one(
        "select name, role, group_label, status, profile_type, authority_tier, description, photo_file_id from public.team_members where id = $1",
        [uuid(1)],
      ),
    ).toEqual({
      name: "Existing",
      role: "Coordinator",
      group_label: "Core",
      status: "published",
      profile_type: "team",
      authority_tier: null,
      description: null,
      photo_file_id: null,
    });
    expect(await one("select count(*)::int as n from public.team_members")).toEqual({ n: 1 });
    expect(await one("select id, is_visible from public.team_directory_settings")).toEqual({
      id: 1,
      is_visible: true,
    });
    expect(await fails("insert into public.team_directory_settings (id) values (2)")).toMatch(
      /check/,
    );
  });
});

describe("profiles", () => {
  it("type, tier and description rules", async () => {
    expect(await member(10, { profile_type: "authority", authority_tier: "principal" })).toBe("");
    expect(await member(11, { profile_type: "authority" })).toMatch(/tier_matches_type/);
    expect(await member(12, { authority_tier: "hod" })).toMatch(/tier_matches_type/);
    expect(await member(13, { profile_type: "authority", authority_tier: "dean" })).toMatch(
      /check/,
    );
    expect(await member(14, { profile_type: "guest" })).toMatch(/check/);
    expect(await member(15, { description: "  " })).toMatch(/check/);
    expect(await member(16, { description: "x".repeat(301) })).toMatch(/check/);
    expect(await member(17, { description: "Leads the technical events." })).toBe("");
    for (const [n, tier] of [
      [20, "vice-principal"],
      [21, "hod"],
      [22, "faculty-coordinator"],
      [23, "other"],
    ] as const)
      expect(await member(n, { profile_type: "authority", authority_tier: tier })).toBe("");
  });

  it("a photo needs its authorization, and must be a team-image file under team/", async () => {
    await db.query(
      "insert into public.cms_files (id, bucket, path, original_name, mime_type, size_bytes, category, width, height) values ($1, 'ashwamedh-images', $2, 'g.png', 'image/png', 10, 'gallery-image', 1, 1)",
      [uuid(300), `gallery/${uuid(300)}.png`],
    );
    expect(await member(30, { photo_file_id: uuid(300), photo_authorization: "Letter" })).toMatch(
      /team-image file/,
    );
    await db.query(
      "insert into public.cms_files (id, bucket, path, original_name, mime_type, size_bytes, category, width, height) values ($1, 'ashwamedh-images', $2, 't.png', 'image/png', 10, 'team-image', 1, 1)",
      [uuid(301), `team/old/${uuid(301)}.png`],
    );
    expect(await member(31, { photo_file_id: uuid(301), photo_authorization: "Letter" })).toMatch(
      /team-image file/,
    );
    await db.query(
      "insert into public.cms_files (id, bucket, path, original_name, mime_type, size_bytes, category, width, height) values ($1, 'ashwamedh-images', $2, 't.png', 'image/png', 10, 'team-image', 1, 1)",
      [uuid(302), `team/${uuid(302)}.png`],
    );
    expect(await member(32, { photo_file_id: uuid(302) })).toMatch(/photo_authorized/);
    expect(await member(33, { photo_authorization: "Letter" })).toMatch(/photo_authorized/);
    expect(await member(34, { photo_file_id: uuid(302), photo_authorization: " " })).toMatch(
      /check/,
    );
  });
});

describe("upload tickets", () => {
  it("add team-photo tickets at team/<uuid>; other kinds keep their rules", async () => {
    await ticket(1, `team/${uuid(1)}.jpg`);
    for (const [slug, kind, path, type] of [
      ["zero-code", "team-photo", `team/${uuid(2)}.png`, "image/png"], // no event
      [null, "team-photo", `team/${uuid(3)}.pdf`, "application/pdf"],
      [null, "team-photo", `team/sub/${uuid(4)}.png`, "image/png"],
      [null, "team-photo", `logos/${uuid(5)}.png`, "image/png"],
      [null, "sponsor-logo", `team/${uuid(6)}.png`, "image/png"],
      [null, "gallery", `team/${uuid(7)}.png`, "image/png"],
    ] as const)
      expect(
        await fails(
          "insert into public.cms_upload_tickets (event_slug, kind, object_path, original_name, declared_type, declared_size) values ($1, $2, $3, 'a', $4, 1)",
          [slug, kind, path, type],
        ),
        `${kind} ${path}`,
      ).not.toBe("");
    for (const [kind, path] of [
      ["gallery", `gallery/${uuid(8)}.png`],
      ["sponsor-logo", `logos/${uuid(9)}.png`],
    ])
      expect(
        await fails(
          "insert into public.cms_upload_tickets (event_slug, kind, object_path, original_name, declared_type, declared_size) values (null, $1, $2, 'a.png', 'image/png', 1)",
          [kind, path],
        ),
      ).toBe("");
    // other finalizers never accept a team-photo ticket
    expect(
      await fails("select public.cms_finalize_sponsor_logo($1, $2, now(), '{}'::jsonb)", [
        uuid(1),
        uuid(1),
      ]),
    ).toMatch(/cms_invalid_ticket/);
    expect(
      await fails("select public.cms_finalize_gallery_upload($1, '{}'::jsonb, '{}'::jsonb)", [
        uuid(1),
      ]),
    ).toMatch(/cms_invalid_ticket/);
  });
});

describe("photo finalize, remove and delete", () => {
  it("finalize: version-checked, needs an authorization, idempotent; sets file and authorization", async () => {
    expect(
      await fails(
        "select public.cms_finalize_team_photo($1, $2, '2000-01-01', 'Letter', $3::jsonb)",
        [uuid(1), uuid(10), FILE],
      ),
    ).toMatch(/cms_version_conflict/);
    for (const auth of [null, "  ", "x".repeat(201)])
      expect(
        await fails("select public.cms_finalize_team_photo($1, $2, now(), $3, $4::jsonb)", [
          uuid(1),
          uuid(10),
          auth,
          FILE,
        ]),
      ).toMatch(/cms_photo_not_authorized/);
    expect(
      await one("select status from public.cms_upload_tickets where id = $1", [uuid(1)]),
    ).toEqual({ status: "processing" });
    const before = await version(10);
    const { v } = (await finalize(1, 10, before)).rows[0]!;
    expect(v).toMatchObject({ member_id: uuid(10), repeated: false });
    expect(
      await one("select category, bucket, path, alt_text from public.cms_files where id = $1", [
        v.file_id,
      ]),
    ).toEqual({
      category: "team-image",
      bucket: "ashwamedh-images",
      path: `team/${uuid(1)}.jpg`,
      alt_text: "Portrait",
    });
    expect(
      await one(
        "select photo_file_id, photo_authorization from public.team_members where id = $1",
        [uuid(10)],
      ),
    ).toEqual({ photo_file_id: v.file_id, photo_authorization: "Principal's office" });
    expect((await finalize(1, 10, before)).rows[0]!.v).toMatchObject({
      file_id: v.file_id,
      member_id: uuid(10),
      repeated: true,
    });
    expect(await fails("delete from public.cms_files where id = $1", [v.file_id])).toMatch(
      /foreign key/,
    );
    await ticket(40, `team/${uuid(40)}.png`, "team-photo", "issued");
    expect(
      await fails("select public.cms_finalize_team_photo($1, $2, now(), 'L', $3::jsonb)", [
        uuid(40),
        uuid(10),
        FILE,
      ]),
    ).toMatch(/cms_ticket_not_claimed/);
    await ticket(41, `team/${uuid(41)}.png`);
    expect(
      await fails("select public.cms_finalize_team_photo($1, $2, now(), 'L', $3::jsonb)", [
        uuid(41),
        uuid(999),
        FILE,
      ]),
    ).toMatch(/cms_unknown_item/);
  });

  it("replacing detaches the previous photo; removing clears photo and authorization", async () => {
    const old = await one<{ f: string }>(
      "select photo_file_id as f from public.team_members where id = $1",
      [uuid(10)],
    );
    await ticket(42, `team/${uuid(42)}.webp`);
    const { v } = (await finalize(42, 10, await version(10), "Letter 2")).rows[0]!;
    expect(
      await one<{ d: boolean }>(
        "select detached_at is not null as d from public.cms_files where id = $1",
        [old.f],
      ),
    ).toEqual({ d: true });
    expect(
      await fails("select public.cms_remove_team_photo($1, '2000-01-01')", [uuid(10)]),
    ).toMatch(/cms_version_conflict/);
    await db.query("select public.cms_remove_team_photo($1, $2::timestamptz)", [
      uuid(10),
      await version(10),
    ]);
    expect(
      await one(
        "select photo_file_id, photo_authorization from public.team_members where id = $1",
        [uuid(10)],
      ),
    ).toEqual({ photo_file_id: null, photo_authorization: null });
    expect(
      await one<{ d: boolean }>(
        "select detached_at is not null as d from public.cms_files where id = $1",
        [v.file_id],
      ),
    ).toEqual({ d: true });
  });

  it("deleting a profile is versioned and only detaches its photo", async () => {
    await ticket(43, `team/${uuid(43)}.png`);
    const { v } = (await finalize(43, 17, await version(17))).rows[0]!;
    expect(
      await fails("select public.cms_delete_team_member($1, '2000-01-01')", [uuid(17)]),
    ).toMatch(/cms_version_conflict/);
    await db.query("select public.cms_delete_team_member($1, $2::timestamptz)", [
      uuid(17),
      await version(17),
    ]);
    expect(
      await one<{ d: boolean }>(
        "select detached_at is not null as d from public.cms_files where id = $1",
        [v.file_id],
      ),
    ).toEqual({ d: true });
    expect(await fails("select public.cms_delete_team_member($1, now())", [uuid(17)])).toMatch(
      /cms_unknown_item/,
    );
  });

  it("the existing whole-list reorder still covers every profile", async () => {
    const { rows } = await db.query<{ id: string }>(
      "select id from public.team_members order by sort_order, created_at",
    );
    const ids = rows.map((r) => r.id).reverse();
    await db.query("select public.cms_reorder_team($1::uuid[])", [ids]);
    expect(
      (
        await db.query<{ id: string }>("select id from public.team_members order by sort_order")
      ).rows.map((r) => r.id),
    ).toEqual(ids);
  });
});

describe("access", () => {
  it("functions are service-role only, SECURITY INVOKER, with a pinned search_path", async () => {
    const fns = [
      "public.cms_finalize_team_photo(uuid, uuid, timestamptz, text, jsonb)",
      "public.cms_remove_team_photo(uuid, timestamptz)",
      "public.cms_delete_team_member(uuid, timestamptz)",
    ];
    for (const fn of [...fns, "public.cms_check_team_photo()"])
      for (const role of ["anon", "authenticated"])
        expect(
          (
            await one<{ ok: boolean }>("select has_function_privilege($1, $2, 'execute') as ok", [
              role,
              fn,
            ])
          ).ok,
          `${role} ${fn}`,
        ).toBe(false);
    for (const fn of fns)
      expect(
        (
          await one<{ ok: boolean }>(
            "select has_function_privilege('service_role', $1, 'execute') as ok",
            [fn],
          )
        ).ok,
        fn,
      ).toBe(true);
    const props = await db.query<{ f: string; definer: boolean; config: string[] | null }>(
      "select proname as f, prosecdef as definer, proconfig as config from pg_proc where proname in ('cms_check_team_photo','cms_finalize_team_photo','cms_remove_team_photo','cms_delete_team_member')",
    );
    expect(props.rows.length).toBe(4);
    for (const p of props.rows) {
      expect(p.definer, p.f).toBe(false);
      expect(p.config, p.f).toContain('search_path=""');
    }
  });

  it("the settings table has RLS on, no policies and nothing for anon / authenticated", async () => {
    expect(
      await one("select relrowsecurity from pg_class where relname = 'team_directory_settings'"),
    ).toEqual({ relrowsecurity: true });
    expect(
      (await db.query("select 1 from pg_policies where tablename = 'team_directory_settings'"))
        .rows,
    ).toEqual([]);
    expect(
      (
        await db.query(
          "select 1 from information_schema.table_privileges where table_name = 'team_directory_settings' and grantee in ('anon','authenticated')",
        )
      ).rows,
    ).toEqual([]);
  });
});
