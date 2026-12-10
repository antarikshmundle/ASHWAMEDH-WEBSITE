import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Phase 0 track A — event and festival timestamps (20261210120000) on a real PostgreSQL (PGlite).
 * `before` has every migration up to (not including) the timestamp migration; `after` has all of
 * them. Comparing the two proves what the migration preserves.
 */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const TIMESTAMPS = "20261210120000_cms_event_timestamps.sql";
const SOURCE = {
  source_kind: "owner-confirmed",
  source_reference: "Test fixture",
  source_date: "2026-12-01",
};
const ROLES = `
  create role anon; create role authenticated; create role service_role;
  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean,
    file_size_limit bigint, allowed_mime_types text[]);
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`;

let before: PGlite;
let db: PGlite;

async function migrate(target: PGlite, stopBefore?: string) {
  await target.exec(ROLES);
  for (const file of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    if (stopBefore && file >= stopBefore) break;
    await target.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  }
}

beforeAll(async () => {
  before = new PGlite();
  db = new PGlite();
  await migrate(before, TIMESTAMPS);
  await migrate(db);
  // Timestamps are compared as PostgreSQL text: pin the session time zone.
  await db.exec("set time zone 'UTC'");
}, 120_000);
afterAll(async () => {
  await before?.close();
  await db?.close();
});

const one = async <T>(target: PGlite, sql: string, params: unknown[] = []) =>
  (await target.query<T>(sql, params)).rows[0]!;
async function fails(sql: string, params: unknown[] = []): Promise<string> {
  try {
    await db.query(sql, params);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

const FUNCTIONS = {
  cms_save_event: "public.cms_save_event(text, timestamptz, jsonb, jsonb)",
  cms_restore_event: "public.cms_restore_event(text, timestamptz, uuid)",
  cms_save_settings: "public.cms_save_settings(timestamptz, jsonb)",
} as const;

async function describeFunction(target: PGlite, sig: string) {
  return one<{
    args: string;
    result: string;
    definer: boolean;
    config: string[] | null;
    anon: boolean;
    authenticated: boolean;
    service: boolean;
    acl: string;
  }>(
    target,
    `select pg_get_function_identity_arguments(p.oid) as args,
            pg_get_function_result(p.oid) as result,
            p.prosecdef as definer, p.proconfig as config,
            has_function_privilege('anon', p.oid, 'execute') as anon,
            has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
            has_function_privilege('service_role', p.oid, 'execute') as service,
            coalesce(array_to_string(p.proacl, ','), '') as acl
       from pg_proc p where p.oid = '${sig}'::regprocedure`,
  );
}

const constraintDef = async (target: PGlite, table: string, name: string) =>
  (
    await one<{ def: string }>(
      target,
      `select pg_get_constraintdef(oid) as def from pg_constraint
        where conrelid = 'public.${table}'::regclass and conname = $1`,
      [name],
    )
  ).def;

describe("timestamps migration — what it preserves", () => {
  it("keeps the three functions' signatures, results, security and grants", async () => {
    for (const sig of Object.values(FUNCTIONS)) {
      const was = await describeFunction(before, sig);
      const now = await describeFunction(db, sig);
      expect(now.args, sig).toBe(was.args);
      expect(now.result, sig).toBe(was.result);
      expect(now.definer, sig).toBe(false);
      expect(now.config, sig).toEqual(['search_path=""']);
      expect(now.config, sig).toEqual(was.config);
      expect([now.anon, now.authenticated, now.service], sig).toEqual([false, false, true]);
      expect(now.acl, sig).toBe(was.acl);
    }
    expect((await describeFunction(db, FUNCTIONS.cms_save_event)).result).toBe(
      "timestamp with time zone",
    );
    expect((await describeFunction(db, FUNCTIONS.cms_restore_event)).result).toBe("jsonb");
    expect((await describeFunction(db, FUNCTIONS.cms_save_settings)).result).toBe(
      "timestamp with time zone",
    );
  });

  it("re-creates the source constraints with only the new columns added", async () => {
    const events = await constraintDef(db, "events_content", "events_content_content_needs_source");
    const eventsBefore = await constraintDef(
      before,
      "events_content",
      "events_content_content_needs_source",
    );
    expect(events.replace(" AND (starts_at IS NULL) AND (ends_at IS NULL)", "")).toBe(eventsBefore);
    expect(events).toContain("(starts_at IS NULL) AND (ends_at IS NULL)");

    const settings = await constraintDef(
      db,
      "festival_settings",
      "festival_settings_content_needs_source",
    );
    const settingsBefore = await constraintDef(
      before,
      "festival_settings",
      "festival_settings_content_needs_source",
    );
    expect(
      settings.replace(" AND (festival_starts_at IS NULL) AND (festival_ends_at IS NULL)", ""),
    ).toBe(settingsBefore);
    expect(settingsBefore).toContain("homepage_teaser_url IS NULL");

    for (const [table, name] of [
      ["events_content", "events_content_source_complete"],
      ["festival_settings", "festival_settings_source_complete"],
    ] as const)
      expect(await constraintDef(db, table, name), name).toBe(
        await constraintDef(before, table, name),
      );
  });

  it("adds four nullable timestamptz columns and no other column", async () => {
    const columns = async (target: PGlite, table: string) =>
      (
        await target.query<{ c: string; t: string; n: string }>(
          `select column_name as c, data_type as t, is_nullable as n from information_schema.columns
            where table_schema = 'public' and table_name = $1 order by column_name`,
          [table],
        )
      ).rows;
    for (const [table, added] of [
      ["events_content", ["ends_at", "starts_at"]],
      ["festival_settings", ["festival_ends_at", "festival_starts_at"]],
    ] as const) {
      const now = await columns(db, table);
      const was = await columns(before, table);
      expect(now.filter((c) => !added.includes(c.c as never))).toEqual(was);
      for (const name of added)
        expect(now.find((c) => c.c === name)).toEqual({
          c: name,
          t: "timestamp with time zone",
          n: "YES",
        });
    }
  });
});

/* ---------- events ---------- */

let slugCounter = 0;
async function newEvent(extra = "") {
  const slug = `ts-event-${++slugCounter}`;
  await db.query(`insert into public.events_content (event_slug) values ($1)`, [slug]);
  if (extra)
    await db.query(`update public.events_content set ${extra} where event_slug = $1`, [slug]);
  return slug;
}
const eventRow = (slug: string) =>
  one<
    Record<string, unknown> & {
      updated_at: string;
      starts_at: string | null;
      ends_at: string | null;
    }
  >(
    db,
    `select *, updated_at::text as updated_at, starts_at::text as starts_at, ends_at::text as ends_at
       from public.events_content where event_slug = $1`,
    [slug],
  );
const saveEvent = async (slug: string, content: object, coordinators: object[] = []) =>
  (
    await one<{ v: string }>(
      db,
      "select public.cms_save_event($1, $2::timestamptz, $3::jsonb, $4::jsonb)::text as v",
      [
        slug,
        (await eventRow(slug)).updated_at,
        JSON.stringify(content),
        JSON.stringify(coordinators),
      ],
    )
  ).v;
const restore = async (slug: string, revisionId: string) =>
  one<{ r: { updated_at: string; missing: string[] } }>(
    db,
    "select public.cms_restore_event($1, $2::timestamptz, $3::uuid) as r",
    [slug, (await eventRow(slug)).updated_at, revisionId],
  );
const START = "2027-02-10T09:30:00+05:30";
const END = "2027-02-10T17:00:00+05:30";
// PostgreSQL text form in UTC (PGlite's TimeZone is UTC).
const START_DB = "2027-02-10 04:00:00+00";
const END_DB = "2027-02-10 11:30:00+00";

describe("cms_save_event — timestamps", () => {
  it("stores, preserves (key missing) and clears (explicit null) the timestamps", async () => {
    const slug = await newEvent();
    await saveEvent(slug, { ...SOURCE, venue: "Hall A", starts_at: START, ends_at: END });
    expect(await eventRow(slug)).toMatchObject({ starts_at: START_DB, ends_at: END_DB });

    // An older app version (no timestamp keys) keeps the stored values.
    await saveEvent(slug, { ...SOURCE, venue: "Hall B" });
    expect(await eventRow(slug)).toMatchObject({
      venue: "Hall B",
      starts_at: START_DB,
      ends_at: END_DB,
    });

    // Explicit JSON null clears.
    await saveEvent(slug, { ...SOURCE, venue: "Hall B", starts_at: null, ends_at: null });
    expect(await eventRow(slug)).toMatchObject({ starts_at: null, ends_at: null });
  });

  it("enforces the range and the source rule", async () => {
    const slug = await newEvent();
    const version = (await eventRow(slug)).updated_at;
    const call = (content: object) =>
      fails("select public.cms_save_event($1, $2::timestamptz, $3::jsonb, '[]'::jsonb)", [
        slug,
        version,
        JSON.stringify(content),
      ]);
    expect(await call({ ...SOURCE, ends_at: END })).toMatch(/events_content_time_range/);
    expect(await call({ ...SOURCE, starts_at: END, ends_at: START })).toMatch(
      /events_content_time_range/,
    );
    expect(await call({ ...SOURCE, starts_at: START, ends_at: START })).toMatch(
      /events_content_time_range/,
    );
    expect(await call({ starts_at: START })).toMatch(/events_content_content_needs_source/);
    expect(await call({ ...SOURCE, starts_at: "not a time" })).toMatch(/invalid input syntax/);
    // Nothing was written by the failed calls.
    expect((await eventRow(slug)).updated_at).toBe(version);
  });

  it("keeps the existing error codes, media columns, coordinators and revisions", async () => {
    const slug = await newEvent(
      `image_path = '/images/events/x.jpg', ${Object.entries(SOURCE)
        .map(([k, v]) => `${k} = '${v}'`)
        .join(", ")}`,
    );
    expect(
      await fails("select public.cms_save_event('no-such-event', now(), '{}'::jsonb, '[]'::jsonb)"),
    ).toMatch(/cms_unknown_event/);
    expect(
      await fails("select public.cms_save_event($1, now(), '{}'::jsonb, '[]'::jsonb)", [slug]),
    ).toMatch(/cms_version_conflict/);
    expect(
      await fails("select public.cms_save_event($1, now(), '[]'::jsonb, '[]'::jsonb)", [slug]),
    ).toMatch(/cms_invalid_payload/);

    await saveEvent(slug, { ...SOURCE, starts_at: START }, [
      { name: "A. Coordinator", designation: null, phone: null, email: null, sort_order: 0 },
    ]);
    const row = await eventRow(slug);
    expect(row.image_path).toBe("/images/events/x.jpg"); // media untouched by a save
    expect(
      (await db.query("select name from public.event_coordinators where event_slug = $1", [slug]))
        .rows,
    ).toEqual([{ name: "A. Coordinator" }]);

    // The next save records the previous content — including starts_at — as a revision.
    await saveEvent(slug, { ...SOURCE, starts_at: null });
    const revision = await one<{ content: Record<string, unknown>; coordinators: unknown[] }>(
      db,
      `select content, coordinators from public.events_content_revisions
        where event_slug = $1 order by saved_at desc, id limit 1`,
      [slug],
    );
    expect(revision.content).toHaveProperty("starts_at");
    expect(revision.content.starts_at).not.toBeNull();
    expect(revision.content).not.toHaveProperty("updated_at");
    expect(revision.coordinators).toHaveLength(1);
  });
});

describe("cms_restore_event — timestamps", () => {
  it("a revision without timestamp keys keeps the current timestamps", async () => {
    const slug = await newEvent();
    await saveEvent(slug, { ...SOURCE, venue: "Now", starts_at: START, ends_at: END });
    // A revision as written before the migration: no starts_at / ends_at keys at all.
    const { id } = await one<{ id: string }>(
      db,
      `insert into public.events_content_revisions (event_slug, content, coordinators)
       values ($1, $2::jsonb, '[]'::jsonb) returning id`,
      [
        slug,
        JSON.stringify({
          event_slug: slug,
          ...SOURCE,
          venue: "Old",
          registration_status: "not-open",
        }),
      ],
    );
    const { r } = await restore(slug, id);
    expect(r.missing).toEqual([]);
    expect(await eventRow(slug)).toMatchObject({
      venue: "Old",
      starts_at: START_DB,
      ends_at: END_DB,
    });
  });

  it("a revision with timestamp keys restores them (including null)", async () => {
    const slug = await newEvent();
    await saveEvent(slug, { ...SOURCE, venue: "First", starts_at: START, ends_at: END });
    await saveEvent(slug, { ...SOURCE, venue: "Second", starts_at: null, ends_at: null });
    const { id } = await one<{ id: string }>(
      db,
      `select id from public.events_content_revisions where event_slug = $1
         and content ->> 'venue' = 'First'`,
      [slug],
    );
    await restore(slug, id);
    expect(await eventRow(slug)).toMatchObject({
      venue: "First",
      starts_at: START_DB,
      ends_at: END_DB,
    });

    // …and restoring the "Second" revision (explicit nulls) clears them again.
    const second = await one<{ id: string }>(
      db,
      `select id from public.events_content_revisions where event_slug = $1
         and content ->> 'venue' = 'Second'`,
      [slug],
    );
    await restore(slug, second.id);
    expect(await eventRow(slug)).toMatchObject({ venue: "Second", starts_at: null, ends_at: null });
  });

  it("keeps cms_unknown_revision and the lock errors", async () => {
    const slug = await newEvent();
    expect(
      await fails("select public.cms_restore_event($1, now(), gen_random_uuid())", [slug]),
    ).toMatch(/cms_unknown_revision/);
    await saveEvent(slug, { ...SOURCE, venue: "v1" });
    const { id } = await one<{ id: string }>(
      db,
      "select id from public.events_content_revisions where event_slug = $1 limit 1",
      [slug],
    );
    expect(await fails("select public.cms_restore_event($1, now(), $2)", [slug, id])).toMatch(
      /cms_version_conflict/,
    );
  });
});

/* ---------- festival settings ---------- */

const settingsRow = () =>
  one<Record<string, unknown> & { v: string }>(
    db,
    `select *, updated_at::text as v, festival_starts_at::text as festival_starts_at,
            festival_ends_at::text as festival_ends_at from public.festival_settings`,
  );
const saveSettings = async (content: object) =>
  db.query("select public.cms_save_settings($1::timestamptz, $2::jsonb)", [
    (await settingsRow()).v,
    JSON.stringify(content),
  ]);

describe("cms_save_settings — festival timestamps", () => {
  it("stores, preserves (key missing), clears (null) and keeps the teaser semantics", async () => {
    const teaser = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    await saveSettings({
      ...SOURCE,
      homepage_teaser_url: teaser,
      festival_starts_at: START,
      festival_ends_at: END,
    });
    expect(await settingsRow()).toMatchObject({
      homepage_teaser_url: teaser,
      festival_starts_at: START_DB,
      festival_ends_at: END_DB,
    });

    // Neither the teaser key nor the timestamp keys: all three are kept.
    await saveSettings({ ...SOURCE, contact_email: "info@example.org" });
    expect(await settingsRow()).toMatchObject({
      contact_email: "info@example.org",
      homepage_teaser_url: teaser,
      festival_starts_at: START_DB,
      festival_ends_at: END_DB,
    });

    await saveSettings({ ...SOURCE, festival_starts_at: null, festival_ends_at: null });
    expect(await settingsRow()).toMatchObject({
      homepage_teaser_url: teaser,
      festival_starts_at: null,
      festival_ends_at: null,
    });
    // Explicit null still clears the teaser, as before.
    await saveSettings({ ...SOURCE, homepage_teaser_url: null });
    expect((await settingsRow()).homepage_teaser_url).toBeNull();
  });

  it("enforces the range and the source rule; keeps the error codes", async () => {
    const version = (await settingsRow()).v;
    const call = (content: object) =>
      fails("select public.cms_save_settings($1::timestamptz, $2::jsonb)", [
        version,
        JSON.stringify(content),
      ]);
    expect(await call({ ...SOURCE, festival_starts_at: null, festival_ends_at: END })).toMatch(
      /festival_settings_time_range/,
    );
    expect(await call({ ...SOURCE, festival_starts_at: END, festival_ends_at: START })).toMatch(
      /festival_settings_time_range/,
    );
    expect(await call({ festival_starts_at: START })).toMatch(
      /festival_settings_content_needs_source/,
    );
    expect(await call([] as unknown as object)).toMatch(/cms_invalid_payload/);
    expect(
      await fails("select public.cms_save_settings(now() - interval '1 day', '{}'::jsonb)"),
    ).toMatch(/cms_version_conflict/);
    // A revision is still written on every save, with the new columns.
    const latest = await one<{ content: Record<string, unknown> }>(
      db,
      "select content from public.festival_settings_revisions order by saved_at desc limit 1",
    );
    expect(latest.content).toHaveProperty("festival_starts_at");
    expect(latest.content).not.toHaveProperty("id");
  });
});
