import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Feedback migration on a real PostgreSQL (PGlite), after every earlier one. */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const MIGRATION = "20261215120000_cms_feedback.sql";
let db: PGlite;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

async function fails(sql: string, params: unknown[] = []): Promise<string> {
  try {
    await db.query(sql, params);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}
const rows = async <T>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows;
const entry = (n: number, over: Record<string, unknown> = {}) => {
  const row: Record<string, unknown> = {
    id: uuid(n),
    rating: 4,
    comment: "Well organised, great hackathon.",
    publish_consent: true,
    consent_version: "v1",
    consented_at: "2026-12-10T05:00:00Z",
    ...over,
  };
  const cols = Object.keys(row);
  return fails(
    `insert into public.feedback_entries (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})`,
    Object.values(row),
  );
};
const update = (n: number, set: string) =>
  fails(`update public.feedback_entries set ${set} where id = $1`, [uuid(n)]);
const one = async (n: number) =>
  (
    await rows<Record<string, unknown>>(
      "select status, is_published, published_at::text as published_at, event_slug from public.feedback_entries where id = $1",
      [uuid(n)],
    )
  )[0]!;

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
  expect(files).toContain(MIGRATION);
  for (const file of files) await db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  await db.exec(
    "insert into public.events_content (event_slug) values ('zero-code'), ('extempore')",
  );
}, 60_000);
afterAll(() => db?.close());

describe("feedback schema", () => {
  it("settings: one row, form OFF by default", async () => {
    expect(await rows("select id, accepting_submissions from public.feedback_settings")).toEqual([
      { id: 1, accepting_submissions: false },
    ]);
    expect(await fails("insert into public.feedback_settings (id) values (2)")).toMatch(/check/);
  });

  it("a new entry is private: status new, not published, no publication time", async () => {
    expect(await entry(1)).toBe("");
    expect(await one(1)).toEqual({
      status: "new",
      is_published: false,
      published_at: null,
      event_slug: null,
    });
  });

  it("rating 1 – 5, trimmed comment ≤ 1000 (or none), known status, consent recorded", async () => {
    for (const rating of [0, 6, -1])
      expect(await entry(2, { rating }), String(rating)).toMatch(/check/);
    expect(await entry(2, { rating: null })).toMatch(/null/);
    expect(await entry(2, { comment: " padded" })).toMatch(/check/);
    expect(await entry(2, { comment: "" })).toMatch(/check/);
    expect(await entry(2, { comment: "x".repeat(1001) })).toMatch(/check/);
    expect(await entry(2, { status: "deleted" })).toMatch(/check/);
    expect(await entry(2, { consent_version: "" })).toMatch(/check/);
    expect(await entry(2, { admin_note: "" })).toMatch(/check/);
    expect(await entry(2, { comment: null, publish_consent: false, rating: 1 })).toBe("");
  });

  it("event: an existing event or none", async () => {
    expect(await entry(3, { event_slug: "zero-code" })).toBe("");
    expect(await entry(4, { event_slug: "made-up-event" })).toMatch(/foreign key/);
  });

  it("publishable only with the author's permission, a comment and status reviewed", async () => {
    expect(await update(1, "is_published = true")).toMatch(/feedback_entries_publishable/); // still new
    expect(await update(2, "status = 'reviewed', is_published = true")).toMatch(
      /feedback_entries_publishable/,
    ); // no comment, no permission
    expect(await entry(5, { publish_consent: false })).toBe("");
    expect(await update(5, "status = 'reviewed', is_published = true")).toMatch(
      /feedback_entries_publishable/,
    );
    expect(
      await entry(6, { status: "reviewed", is_published: true, publish_consent: false }),
    ).toMatch(/feedback_entries_publishable/);
    expect(await update(1, "status = 'reviewed'")).toBe("");
    expect(await update(1, "is_published = true")).toBe("");
    // A published entry cannot be flagged or reset without unpublishing first.
    expect(await update(1, "status = 'flagged'")).toMatch(/feedback_entries_publishable/);
  });

  it("published_at follows publication (set, kept, cleared) and cannot be backdated", async () => {
    const first = (await one(1)).published_at;
    expect(first).not.toBeNull();
    expect(await update(1, "published_at = '2000-01-01', admin_note = 'ok'")).toBe("");
    expect((await one(1)).published_at).toBe(first);
    expect(await update(1, "is_published = false")).toBe("");
    expect((await one(1)).published_at).toBeNull();
    expect(await entry(7, { published_at: "2000-01-01" })).toBe("");
    expect((await one(7)).published_at).toBeNull();
  });

  it("what the author wrote can never be changed afterwards", async () => {
    for (const set of [
      "rating = 1",
      "comment = 'Edited by someone else'",
      "comment = null",
      "publish_consent = false",
      "event_slug = 'extempore'",
      "consent_version = 'v2'",
      "consented_at = now()",
      "created_at = now()",
    ])
      expect(await update(3, set), set).toMatch(/cms_feedback_immutable/);
    expect(await update(3, "status = 'reviewed', admin_note = 'Thanks'")).toBe("");
  });

  it("deleting an event keeps its feedback (SET NULL), even with the guard", async () => {
    await db.exec("delete from public.events_content where event_slug = 'zero-code'");
    expect((await one(3)).event_slug).toBeNull();
  });

  it("updated_at moves on every change (the admin's version)", async () => {
    await update(5, "updated_at = '2000-01-01'");
    await update(5, "admin_note = 'seen'");
    const [row] = await rows<{ moved: boolean }>(
      "select updated_at > '2001-01-01' as moved from public.feedback_entries where id = $1",
      [uuid(5)],
    );
    expect(row?.moved).toBe(true);
  });

  it("access: RLS on, no policies; anon / authenticated get nothing; service role exactly what it needs", async () => {
    expect(
      await rows(
        "select relname as t, relrowsecurity as rls from pg_class where relname in ('feedback_entries', 'feedback_settings') order by 1",
      ),
    ).toEqual([
      { t: "feedback_entries", rls: true },
      { t: "feedback_settings", rls: true },
    ]);
    expect(
      await rows(
        "select count(*)::int as n from pg_policies where tablename in ('feedback_entries', 'feedback_settings')",
      ),
    ).toEqual([{ n: 0 }]);
    const grants = await rows<{ g: string }>(`
      select table_name || ':' || grantee || ':' || privilege_type as g
        from information_schema.role_table_grants
       where table_name in ('feedback_entries', 'feedback_settings')
         and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
       order by 1`);
    expect(grants.map((r) => r.g)).toEqual([
      "feedback_entries:service_role:DELETE",
      "feedback_entries:service_role:INSERT",
      "feedback_entries:service_role:SELECT",
      "feedback_entries:service_role:UPDATE",
      "feedback_settings:service_role:SELECT",
      "feedback_settings:service_role:UPDATE",
    ]);
    for (const role of ["anon", "authenticated"])
      expect(
        (
          await rows<{ ok: boolean }>(
            `select has_function_privilege('${role}', 'public.cms_feedback_guard()', 'execute') as ok`,
          )
        )[0]!.ok,
      ).toBe(false);
  });

  it("stores no name, contact details, IP address or other tracking column", async () => {
    const columns = await rows<{ c: string }>(
      "select column_name as c from information_schema.columns where table_name = 'feedback_entries' order by ordinal_position",
    );
    expect(columns.map((c) => c.c)).toEqual([
      "id",
      "rating",
      "event_slug",
      "comment",
      "publish_consent",
      "status",
      "is_published",
      "published_at",
      "admin_note",
      "consent_version",
      "consented_at",
      "created_at",
      "updated_at",
    ]);
  });
});
