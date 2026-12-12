import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Leaderboard migration on a real PostgreSQL (PGlite), after every earlier one. */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const MIGRATION = "20261213120000_cms_leaderboard.sql";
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
const insert = (table: string, row: Record<string, unknown>) => {
  const cols = Object.keys(row);
  return fails(
    `insert into public.${table} (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})`,
    Object.values(row),
  );
};
const entrant = (n: number, over: object = {}) =>
  insert("leaderboard_entrants", {
    id: uuid(n),
    entrant_type: "team",
    name: `Team ${n}`,
    ...over,
  });
const result = (n: number, entrantN: number, over: object = {}) =>
  insert("leaderboard_results", {
    id: uuid(n),
    entrant_id: uuid(entrantN),
    event_slug: "zero-code",
    points: 10,
    source_kind: "official-pdf",
    source_reference: "Result sheet",
    source_date: "2026-12-01",
    ...over,
  });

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
  // Results reference events_content (the seed creates one row per inventory event).
  await db.exec(
    "insert into public.events_content (event_slug) values ('zero-code'), ('extempore'), ('cricket')",
  );
}, 60_000);
afterAll(() => db?.close());

describe("defaults", () => {
  it("only the hidden settings row is seeded; new entrants and results start unpublished", async () => {
    expect(await rows("select id, is_visible from public.leaderboard_settings")).toEqual([
      { id: 1, is_visible: false },
    ]);
    expect(await rows("select 1 from public.leaderboard_entrants")).toEqual([]);
    expect(await rows("select 1 from public.leaderboard_results")).toEqual([]);
    expect(await entrant(1)).toBe("");
    expect(await result(101, 1)).toBe("");
    expect(
      await rows("select is_published from public.leaderboard_entrants where id = $1", [uuid(1)]),
    ).toEqual([{ is_published: false }]);
    expect(
      await rows("select is_published from public.leaderboard_results where id = $1", [uuid(101)]),
    ).toEqual([{ is_published: false }]);
    expect(await fails("insert into public.leaderboard_settings (id) values (2)")).toMatch(
      /check constraint/,
    );
  });
});

describe("entrants", () => {
  it("no duplicates per type + name + affiliation (case and spaces ignored)", async () => {
    expect(await entrant(2, { name: "Code  Ninjas", affiliation: "IT" })).toBe("");
    expect(await entrant(3, { name: "code ninjas", affiliation: "it" })).toMatch(
      /leaderboard_entrants_unique/,
    );
    // Another affiliation, or the other type, is a different entrant.
    expect(await entrant(4, { name: "Code Ninjas", affiliation: "CSE" })).toBe("");
    expect(
      await entrant(5, { name: "Code Ninjas", affiliation: "IT", entrant_type: "individual" }),
    ).toBe("");
    expect(await entrant(6, { name: "TEAM 1" })).toMatch(/leaderboard_entrants_unique/);
  });

  it("type, name and affiliation rules", async () => {
    expect(await entrant(10, { entrant_type: "college" })).toMatch(/check constraint/);
    expect(await entrant(11, { name: " " })).toMatch(/check constraint/);
    expect(await entrant(12, { name: " Padded" })).toMatch(/check constraint/);
    expect(await entrant(13, { name: "x".repeat(121) })).toMatch(/check constraint/);
    expect(await entrant(14, { affiliation: "" })).toMatch(/check constraint/);
    expect(await entrant(15, { affiliation: "y".repeat(121) })).toMatch(/check constraint/);
  });
});

describe("results", () => {
  it("points are whole numbers from 0 to 100000", async () => {
    await entrant(20);
    expect(await result(200, 20, { points: 0 })).toBe("");
    await db.exec(`delete from public.leaderboard_results where id = '${uuid(200)}'`);
    expect(await result(201, 20, { points: 100000 })).toBe("");
    await db.exec(`delete from public.leaderboard_results where id = '${uuid(201)}'`);
    expect(await result(202, 20, { points: -1 })).toMatch(/check constraint/);
    expect(await result(203, 20, { points: 100001 })).toMatch(/check constraint/);
    expect(await result(204, 20, { points: 1.5 })).toMatch(/invalid input syntax|integer/);
    expect(await result(205, 20, { points: null })).toMatch(/null value/);
  });

  it("one result per entrant and event; unknown events and entrants are refused", async () => {
    expect(await result(210, 20)).toBe("");
    expect(await result(211, 20)).toMatch(/leaderboard_results_one_per_event/);
    expect(await result(212, 20, { event_slug: "extempore" })).toBe("");
    expect(await result(213, 20, { event_slug: "not-an-event" })).toMatch(/foreign key/);
    expect(await result(214, 999)).toMatch(/foreign key/);
  });

  it("source and note rules", async () => {
    expect(await result(220, 20, { event_slug: "cricket", source_kind: "rumour" })).toMatch(
      /check constraint/,
    );
    expect(await result(221, 20, { event_slug: "cricket", source_reference: " " })).toMatch(
      /check constraint/,
    );
    expect(await result(222, 20, { event_slug: "cricket", note: "n".repeat(201) })).toMatch(
      /check constraint/,
    );
    expect(await result(223, 20, { event_slug: "cricket", source_date: null })).toMatch(
      /null value/,
    );
  });

  it("an entrant with results cannot be deleted; after its results are gone it can", async () => {
    expect(await fails(`delete from public.leaderboard_entrants where id = '${uuid(20)}'`)).toMatch(
      /foreign key/,
    );
    await db.exec(`delete from public.leaderboard_results where entrant_id = '${uuid(20)}'`);
    expect(await fails(`delete from public.leaderboard_entrants where id = '${uuid(20)}'`)).toBe(
      "",
    );
    // An event with results cannot be removed from events_content either.
    expect(await fails("delete from public.events_content where event_slug = 'zero-code'")).toMatch(
      /foreign key/,
    );
  });

  it("updated_at moves on every change (the admin's version check)", async () => {
    const version = async () =>
      (
        await rows<{ v: string }>(
          "select updated_at::text as v from public.leaderboard_results where id = $1",
          [uuid(101)],
        )
      )[0]!.v;
    const before = await version();
    await new Promise((r) => setTimeout(r, 5));
    await db.query("update public.leaderboard_results set points = 12 where id = $1", [uuid(101)]);
    expect(await version()).not.toBe(before);
  });
});

describe("access", () => {
  const TABLES = ["leaderboard_settings", "leaderboard_entrants", "leaderboard_results"];

  it("RLS on, no policies, no privileges for anon / authenticated", async () => {
    for (const table of TABLES) {
      expect(
        await rows("select relrowsecurity as rls from pg_class where relname = $1", [table]),
      ).toEqual([{ rls: true }]);
      expect(await rows("select 1 from pg_policies where tablename = $1", [table])).toEqual([]);
      for (const role of ["anon", "authenticated"])
        for (const privilege of ["select", "insert", "update", "delete"])
          expect(
            (
              await rows<{ ok: boolean }>("select has_table_privilege($1, $2, $3) as ok", [
                role,
                `public.${table}`,
                privilege,
              ])
            )[0]!.ok,
            `${role} ${privilege} ${table}`,
          ).toBe(false);
    }
  });

  it("no totals or ranks are stored (they are always calculated)", async () => {
    const columns = await rows<{ c: string }>(
      `select column_name as c from information_schema.columns
        where table_schema = 'public' and table_name like 'leaderboard_%'`,
    );
    expect(columns.some((c) => /total|rank|position|phone|email/.test(c.c))).toBe(false);
  });
});
