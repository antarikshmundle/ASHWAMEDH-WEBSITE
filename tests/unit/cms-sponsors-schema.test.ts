import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Sponsors & Partners migration on a real PostgreSQL (PGlite), after every earlier migration. */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
let db: PGlite;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SOURCE = {
  source_kind: "owner-confirmed",
  source_reference: "Sponsorship letter",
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
const insert = (table: string, row: Record<string, unknown>) => {
  const cols = Object.keys(row);
  return fails(
    `insert into public.${table} (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})`,
    Object.values(row),
  );
};
const category = (n: number, over: object = {}) =>
  insert("sponsor_categories", { id: uuid(n), slug: `cat-${n}`, name: `Category ${n}`, ...over });
const sponsor = (n: number, categoryN: number, over: object = {}) =>
  insert("sponsors", {
    id: uuid(n),
    category_id: uuid(categoryN),
    name: `Sponsor ${n}`,
    ...SOURCE,
    ...over,
  });
const ticket = (n: number, path: string, kind = "sponsor-logo", status = "processing") =>
  db.query(
    `insert into public.cms_upload_tickets (id, event_slug, kind, object_path, original_name, declared_type, declared_size, status, processing_at)
     values ($1, null, $2, $3, 'logo.png', 'image/png', 1000, $4, now())`,
    [uuid(n), kind, path, status],
  );
const FILE = JSON.stringify({
  mime_type: "image/png",
  size_bytes: 1000,
  alt_text: " Acme ",
  width: 400,
  height: 200,
});
const finalize = (ticketN: number, sponsorN: number, version: string) =>
  db.query<{ v: { file_id: string; sponsor_id: string; updated_at: string; repeated: boolean } }>(
    "select public.cms_finalize_sponsor_logo($1, $2, $3::timestamptz, $4::jsonb) as v",
    [uuid(ticketN), uuid(sponsorN), version, FILE],
  );
const version = async (n: number) =>
  (
    await one<{ v: string }>("select updated_at::text as v from public.sponsors where id = $1", [
      uuid(n),
    ])
  ).v;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean,
      file_size_limit bigint, allowed_mime_types text[]);`);
  for (const file of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  await db.query("insert into public.events_content (event_slug) values ('hackathon')");
}, 60_000);
afterAll(() => db?.close());

describe("nothing is seeded", () => {
  it("starts with no categories and no sponsors", async () => {
    expect(await one("select count(*)::int as n from public.sponsor_categories")).toEqual({ n: 0 });
    expect(await one("select count(*)::int as n from public.sponsors")).toEqual({ n: 0 });
  });
});

describe("upload tickets", () => {
  it("add sponsor-logo tickets at logos/<uuid>; event and gallery tickets keep their rules", async () => {
    await ticket(1, `logos/${uuid(1)}.png`);
    for (const [slug, kind, path, type] of [
      ["hackathon", "sponsor-logo", `logos/${uuid(2)}.png`, "image/png"], // no event
      [null, "sponsor-logo", `logos/${uuid(3)}.pdf`, "application/pdf"], // images only
      [null, "sponsor-logo", `logos/sub/${uuid(4)}.png`, "image/png"],
      [null, "sponsor-logo", `gallery/${uuid(5)}.png`, "image/png"],
      [null, "sponsor-logo", `logos/${uuid(6)}.svg`, "image/svg+xml"],
      [null, "gallery", `logos/${uuid(7)}.png`, "image/png"], // gallery stays in gallery/
      [null, "image", `logos/${uuid(8)}.png`, "image/png"],
    ] as const)
      expect(
        await fails(
          "insert into public.cms_upload_tickets (event_slug, kind, object_path, original_name, declared_type, declared_size) values ($1, $2, $3, 'a', $4, 1)",
          [slug, kind, path, type],
        ),
        `${kind} ${path}`,
      ).not.toBe("");
    // unchanged: event and gallery tickets
    expect(
      await fails(
        "insert into public.cms_upload_tickets (event_slug, kind, object_path, original_name, declared_type, declared_size) values ('hackathon', 'image', $1, 'a.png', 'image/png', 1)",
        [`events/hackathon/${uuid(10)}.png`],
      ),
    ).toBe("");
    expect(
      await fails(
        "insert into public.cms_upload_tickets (event_slug, kind, object_path, original_name, declared_type, declared_size) values (null, 'gallery', $1, 'a.png', 'image/png', 1)",
        [`gallery/${uuid(11)}.png`],
      ),
    ).toBe("");
    // other finalizers never accept a sponsor-logo ticket
    expect(
      await fails("select public.cms_finalize_gallery_upload($1, '{}'::jsonb, '{}'::jsonb)", [
        uuid(1),
      ]),
    ).toMatch(/cms_invalid_ticket/);
    expect(
      await fails(
        "select public.cms_finalize_upload($1, 'hackathon', 'image', now(), '{}'::jsonb)",
        [uuid(1)],
      ),
    ).toMatch(/cms_invalid_ticket/);
  });
});

describe("categories", () => {
  it("need a name and a unique lowercase slug; OFF by default; style constrained", async () => {
    expect(await category(100)).toBe("");
    expect(
      await one("select is_enabled, display_style, display_order from public.sponsor_categories"),
    ).toEqual({ is_enabled: false, display_style: "medium", display_order: 0 });
    expect(await category(101, { slug: "cat-100" })).toMatch(/unique|duplicate/);
    expect(await category(102, { slug: "Title Sponsor" })).toMatch(/check/);
    expect(await category(103, { name: " " })).toMatch(/check/);
    expect(await category(104, { display_style: "huge" })).toMatch(/check/);
    expect(await category(105, { description: " " })).toMatch(/check/);
    expect(await category(106, { display_style: "featured", display_order: 1 })).toBe("");
  });
});

describe("sponsors", () => {
  it("need name, category and source; status draft / published / hidden; links are https on the right hosts", async () => {
    expect(await sponsor(200, 100)).toBe("");
    expect(
      await one("select status, light_plate from public.sponsors where id = $1", [uuid(200)]),
    ).toEqual({ status: "draft", light_plate: false });
    expect(await sponsor(201, 999)).toMatch(/foreign key/);
    expect(await sponsor(202, 100, { name: "  " })).toMatch(/check/);
    expect(await sponsor(203, 100, { source_kind: null })).toMatch(/null/);
    expect(await sponsor(204, 100, { status: "live" })).toMatch(/check/);
    expect(await sponsor(205, 100, { status: "hidden" })).toBe("");
    for (const [column, value] of [
      ["website_url", "http://acme.example"],
      ["website_url", "javascript:alert(1)"],
      ["website_url", "https://user@acme.example"],
      ["instagram_url", "https://evil.example/instagram.com/acme"],
      ["facebook_url", "https://instagram.com/acme"],
      ["linkedin_url", "https://linkedin.com/"],
      ["youtube_url", "https://youtube.com.evil.example/x"],
    ] as const)
      expect(await sponsor(206, 100, { [column]: value }), `${column} ${value}`).toMatch(/check/);
    expect(
      await sponsor(207, 100, {
        website_url: "https://acme.example/",
        instagram_url: "https://www.instagram.com/acme/",
        facebook_url: "https://www.facebook.com/acme",
        linkedin_url: "https://www.linkedin.com/company/acme",
        youtube_url: "https://www.youtube.com/@acme",
        light_plate: true,
      }),
    ).toBe("");
  });

  it("published needs a logo, and the logo must be a 'logo' file under logos/", async () => {
    expect(await sponsor(210, 100, { status: "published" })).toMatch(/published_needs_logo/);
    await db.query(
      "insert into public.cms_files (id, bucket, path, original_name, mime_type, size_bytes, category, width, height) values ($1, 'ashwamedh-images', $2, 'g.png', 'image/png', 10, 'gallery-image', 1, 1)",
      [uuid(300), `gallery/${uuid(300)}.png`],
    );
    expect(await sponsor(211, 100, { logo_file_id: uuid(300) })).toMatch(/logo file/);
    // cms_files itself allows logos/<sub-folder>/<uuid>; a sponsor logo must be the flat name.
    await db.query(
      "insert into public.cms_files (id, bucket, path, original_name, mime_type, size_bytes, category, width, height) values ($1, 'ashwamedh-images', $2, 'l.png', 'image/png', 10, 'logo', 1, 1)",
      [uuid(301), `logos/old/${uuid(301)}.png`],
    );
    expect(await sponsor(212, 100, { logo_file_id: uuid(301) })).toMatch(/logo file/);
  });

  it("finalize: file row + logo set + ticket finalized in one transaction; version-checked; idempotent", async () => {
    expect(await fails("select 1")).toBe("");
    expect(
      await fails("select public.cms_finalize_sponsor_logo($1, $2, '2000-01-01', $3::jsonb)", [
        uuid(1),
        uuid(200),
        FILE,
      ]),
    ).toMatch(/cms_version_conflict/);
    // the conflict rolled back: the ticket is still processing, no file row
    expect(
      await one("select status from public.cms_upload_tickets where id = $1", [uuid(1)]),
    ).toEqual({ status: "processing" });
    const before = await version(200);
    const { v } = (await finalize(1, 200, before)).rows[0]!;
    expect(v).toMatchObject({ sponsor_id: uuid(200), repeated: false });
    expect(
      await one("select category, bucket, path, alt_text from public.cms_files where id = $1", [
        v.file_id,
      ]),
    ).toEqual({
      category: "logo",
      bucket: "ashwamedh-images",
      path: `logos/${uuid(1)}.png`,
      alt_text: "Acme",
    });
    expect(await version(200)).not.toBe(before);
    expect((await finalize(1, 200, before)).rows[0]!.v).toMatchObject({
      file_id: v.file_id,
      sponsor_id: uuid(200),
      repeated: true,
    });
    // now it may be published
    expect(
      await fails("update public.sponsors set status = 'published' where id = $1", [uuid(200)]),
    ).toBe("");
    // a file in use cannot be deleted
    expect(await fails("delete from public.cms_files where id = $1", [v.file_id])).toMatch(
      /foreign key/,
    );
    // a published sponsor cannot lose its logo
    expect(
      await fails("update public.sponsors set logo_file_id = null where id = $1", [uuid(200)]),
    ).toMatch(/published_needs_logo/);
  });

  it("replacing the logo detaches the previous file (never deletes it)", async () => {
    const old = await one<{ f: string }>(
      "select logo_file_id as f from public.sponsors where id = $1",
      [uuid(200)],
    );
    await ticket(20, `logos/${uuid(20)}.webp`);
    const { v } = (await finalize(20, 200, await version(200))).rows[0]!;
    expect(v.file_id).not.toBe(old.f);
    expect(
      await one<{ d: boolean }>(
        "select detached_at is not null as d from public.cms_files where id = $1",
        [old.f],
      ),
    ).toEqual({ d: true });
    expect(
      await one<{ d: boolean }>(
        "select detached_at is null as d from public.cms_files where id = $1",
        [v.file_id],
      ),
    ).toEqual({ d: true });
    expect(
      await fails("select public.cms_finalize_sponsor_logo($1, $2, now(), $3::jsonb)", [
        uuid(99),
        uuid(200),
        FILE,
      ]),
    ).toMatch(/cms_invalid_ticket/);
    await ticket(21, `logos/${uuid(21)}.png`, "sponsor-logo", "issued");
    expect(
      await fails("select public.cms_finalize_sponsor_logo($1, $2, now(), $3::jsonb)", [
        uuid(21),
        uuid(200),
        FILE,
      ]),
    ).toMatch(/cms_ticket_not_claimed/);
    await ticket(22, `logos/${uuid(22)}.png`);
    expect(
      await fails("select public.cms_finalize_sponsor_logo($1, $2, now(), $3::jsonb)", [
        uuid(22),
        uuid(999),
        FILE,
      ]),
    ).toMatch(/cms_unknown_item/);
  });
});

describe("deleting and ordering", () => {
  it("a category with sponsors cannot be deleted (RPC and foreign key); an empty one can", async () => {
    const v = await one<{ v: string }>(
      "select updated_at::text as v from public.sponsor_categories where id = $1",
      [uuid(100)],
    );
    expect(
      await fails("select public.cms_delete_sponsor_category($1, $2::timestamptz)", [
        uuid(100),
        v.v,
      ]),
    ).toMatch(/cms_category_not_empty/);
    expect(await fails("delete from public.sponsor_categories where id = $1", [uuid(100)])).toMatch(
      /foreign key/,
    );
    expect(
      await fails("select public.cms_delete_sponsor_category($1, '2000-01-01')", [uuid(106)]),
    ).toMatch(/cms_version_conflict/);
    const empty = await one<{ v: string }>(
      "select updated_at::text as v from public.sponsor_categories where id = $1",
      [uuid(106)],
    );
    await db.query("select public.cms_delete_sponsor_category($1, $2::timestamptz)", [
      uuid(106),
      empty.v,
    ]);
    expect(
      await one("select count(*)::int as n from public.sponsor_categories where id = $1", [
        uuid(106),
      ]),
    ).toEqual({ n: 0 });
  });

  it("reorders one category's sponsors, and all categories, refusing partial or foreign lists", async () => {
    await db.query("select public.cms_reorder_sponsors($1, $2::uuid[])", [
      uuid(100),
      [uuid(207), uuid(205), uuid(200)],
    ]);
    const { rows } = await db.query(
      "select id from public.sponsors where category_id = $1 order by display_order",
      [uuid(100)],
    );
    expect(rows).toEqual([{ id: uuid(207) }, { id: uuid(205) }, { id: uuid(200) }]);
    for (const ids of [
      [uuid(200)],
      [uuid(200), uuid(200), uuid(205)],
      [uuid(200), uuid(205), uuid(1)],
    ])
      expect(
        await fails("select public.cms_reorder_sponsors($1, $2::uuid[])", [uuid(100), ids]),
      ).toMatch(/cms_invalid_order/);
    await category(110, { slug: "cat-110" });
    await db.query("select public.cms_reorder_sponsor_categories($1::uuid[])", [
      [uuid(110), uuid(100)],
    ]);
    expect(
      (await db.query("select id from public.sponsor_categories order by display_order")).rows,
    ).toEqual([{ id: uuid(110) }, { id: uuid(100) }]);
    expect(
      await fails("select public.cms_reorder_sponsor_categories($1::uuid[])", [[uuid(110)]]),
    ).toMatch(/cms_invalid_order/);
  });

  it("deleting a sponsor is versioned and only detaches its logo", async () => {
    const row = await one<{ f: string; v: string }>(
      "select logo_file_id as f, updated_at::text as v from public.sponsors where id = $1",
      [uuid(200)],
    );
    expect(await fails("select public.cms_delete_sponsor($1, '2000-01-01')", [uuid(200)])).toMatch(
      /cms_version_conflict/,
    );
    await db.query("select public.cms_delete_sponsor($1, $2::timestamptz)", [uuid(200), row.v]);
    expect(
      await one<{ d: boolean }>(
        "select detached_at is not null as d from public.cms_files where id = $1",
        [row.f],
      ),
    ).toEqual({ d: true });
    expect(await fails("select public.cms_delete_sponsor($1, now())", [uuid(200)])).toMatch(
      /cms_unknown_item/,
    );
  });
});

describe("access", () => {
  it("functions are service-role only, SECURITY INVOKER, with a pinned search_path", async () => {
    const fns = [
      "public.cms_finalize_sponsor_logo(uuid, uuid, timestamptz, jsonb)",
      "public.cms_delete_sponsor(uuid, timestamptz)",
      "public.cms_delete_sponsor_category(uuid, timestamptz)",
      "public.cms_reorder_sponsor_categories(uuid[])",
      "public.cms_reorder_sponsors(uuid, uuid[])",
    ];
    for (const fn of [...fns, "public.cms_check_sponsor_logo()"])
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
      "select proname as f, prosecdef as definer, proconfig as config from pg_proc where proname like '%sponsor%'",
    );
    expect(props.rows.length).toBe(6);
    for (const p of props.rows) {
      expect(p.definer, p.f).toBe(false);
      expect(p.config, p.f).toContain('search_path=""');
    }
  });

  it("tables have RLS on, no policies and nothing for anon / authenticated", async () => {
    const { rows } = await db.query(
      "select relname, relrowsecurity from pg_class where relname in ('sponsor_categories','sponsors') order by relname",
    );
    expect(rows).toEqual([
      { relname: "sponsor_categories", relrowsecurity: true },
      { relname: "sponsors", relrowsecurity: true },
    ]);
    expect(
      (
        await db.query(
          "select 1 from pg_policies where tablename in ('sponsor_categories','sponsors')",
        )
      ).rows,
    ).toEqual([]);
    expect(
      (
        await db.query(
          "select 1 from information_schema.table_privileges where table_name in ('sponsor_categories','sponsors') and grantee in ('anon','authenticated')",
        )
      ).rows,
    ).toEqual([]);
  });
});
