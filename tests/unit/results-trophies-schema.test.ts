import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { departments } from "@/data/departments";
import { publicResolution, type TieResolutionRow } from "@/lib/tie-resolution";
import { resultSetFingerprint } from "@/lib/trophies";

/**
 * Results & Trophy migration (R2-2) on an in-memory PostgreSQL (PGlite), after every earlier
 * migration in order. No Supabase, no network, no live or disposable server database.
 *
 * TEST FIXTURES ONLY: which department "wins" what, the reasons, notes and points are arbitrary test
 * input, not real results. Events are real live inventory slugs; "hackathon" is a documented REMOVED
 * event (decisions-log INV-03e).
 */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const MIGRATION = "20261218120000_cms_results_trophies.sql";
const RESULT_TABLES = ["event_results", "dance_placings", "dance_points", "winner_only_results"];
const ALL_TABLES = [
  "departments",
  "results_settings",
  ...RESULT_TABLES,
  "trophy_tie_resolutions",
  "results_history",
];
const D = departments.map((d) => d.id);
const FP = (n: number) => n.toString(16).padStart(64, "0");
let db: PGlite;

async function fails(sql: string, params: unknown[] = []): Promise<string> {
  try {
    await db.query(sql, params);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows;
const firstId = async (sql: string, params: unknown[] = []) =>
  String((await rows<{ id: string | number }>(sql, params))[0]!.id);
const insert = async (table: string, row: Record<string, unknown>) => {
  const cols = Object.keys(row);
  const sql = `insert into public.${table} (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")}) returning id`;
  try {
    const result = await db.query<{ id: string }>(sql, Object.values(row));
    return { id: result.rows[0]!.id, error: "" };
  } catch (error) {
    return { id: "", error: (error as Error).message };
  }
};
const ev = (over: Record<string, unknown> = {}) =>
  insert("event_results", {
    event_slug: "zero-code",
    position: 1,
    department_id: D[0],
    changed_by: "admin",
    ...over,
  });
const update = (table: string, id: string, set: string, params: unknown[] = []) =>
  fails(`update public.${table} set ${set} where id = $1`, [id, ...params]);
const one = async (table: string, id: string) =>
  (await rows(`select * from public.${table} where id = $1`, [id]))[0]!;
const resolve = (args: {
  trophy?: string;
  expected?: string | null;
  tied?: unknown;
  resolved?: string[];
  fingerprint?: string;
  reason?: string;
  publish?: boolean;
}) =>
  db.query<{ id: string }>(
    "select public.cms_record_tie_resolution($1, $2, $3::jsonb, $4::text[], $5, $6, $7, $8) as id",
    [
      args.trophy ?? "technomedh",
      args.expected ?? null,
      JSON.stringify(
        args.tied ?? [
          { department_id: D[0], points: 40 },
          { department_id: D[1], points: 40 },
        ],
      ),
      args.resolved ?? [D[0]],
      args.fingerprint ?? FP(1),
      args.reason ?? "Jury decision",
      "admin",
      args.publish ?? false,
    ],
  );
const resolveFails = async (args: Parameters<typeof resolve>[0]) => {
  try {
    await resolve(args);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
};
/** Runs steps in one explicit transaction; returns the error message ("" = committed). */
const txFails = async (steps: (tx: Transaction) => Promise<unknown>) => {
  try {
    await db.transaction(async (tx) => {
      await steps(tx);
    });
    return "";
  } catch (error) {
    return (error as Error).message;
  }
};
const currentResolution = (trophy: string) =>
  firstId(
    "select id from public.trophy_tie_resolutions where trophy = $1 and superseded_at is null",
    [trophy],
  );
const historyCount = async (recordId: string) =>
  (
    await rows<{ n: number }>(
      "select count(*)::int as n from public.results_history where record_id = $1",
      [recordId],
    )
  )[0]!.n;
/** TEST-ONLY row → record mapping (the real one is R2-3): domain version = database revision. */
const eventFingerprint = async (id: string) => {
  const row = await one("event_results", id);
  return resultSetFingerprint("technomedh", {
    events: [
      {
        id,
        version: String(row.revision),
        published: row.is_published as boolean,
        voided: row.voided_at !== null,
        eventSlug: row.event_slug as string,
        position: row.position as number,
        departmentId: row.department_id as string,
      },
    ],
  });
};

beforeAll(async () => {
  db = new PGlite();
  // Supabase-like roles; service_role bypasses RLS as on Supabase.
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean,
      file_size_limit bigint, allowed_mime_types text[]);
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  const files = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  expect(files).toContain(MIGRATION);
  // Later migrations (registration, 2026-12-19) are additive and leave the results tables alone.
  for (const file of files) await db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  await db.exec(
    "insert into public.events_content (event_slug) values ('zero-code'), ('extempore'), ('cricket'), ('hackathon')",
  );
}, 60_000);
afterAll(() => db?.close());

describe("departments master", () => {
  it("holds exactly the 14 canonical departments, in order", async () => {
    const stored = await rows<{ id: string; name: string; sort_order: number }>(
      "select id, name, sort_order from public.departments order by sort_order",
    );
    expect(stored.map((d) => ({ id: d.id, name: d.name }))).toEqual(
      departments.map((d) => ({ id: d.id, name: d.name })),
    );
    expect(stored.map((d) => d.sort_order)).toEqual(D.map((_, i) => i + 1));
    expect(stored.map((d) => d.name)).not.toContain("First Year");
    expect(stored.map((d) => d.name)).not.toContain("Electrical Engineering / E&P");
  });

  it("the seed is idempotent: re-running it changes nothing", async () => {
    const sql = readFileSync(join(MIGRATIONS, MIGRATION), "utf8");
    const seed = sql.match(/insert into public\.departments[\s\S]*?on conflict \(id\) do nothing;/);
    expect(seed).not.toBeNull();
    await db.exec(seed![0]);
    expect(await rows("select count(*)::int as n from public.departments")).toEqual([{ n: 14 }]);
  });

  it("rejects duplicate IDs, names and orders, and malformed IDs", async () => {
    expect(
      await fails("insert into public.departments (id, name, sort_order) values ($1, 'X', 99)", [
        D[0],
      ]),
    ).toMatch(/duplicate key/);
    expect(
      await fails(
        "insert into public.departments (id, name, sort_order) values ('x-dept', 'Biotechnology', 99)",
      ),
    ).toMatch(/duplicate key/);
    expect(
      await fails(
        "insert into public.departments (id, name, sort_order) values ('x-dept', 'X', 1)",
      ),
    ).toMatch(/duplicate key/);
    expect(
      await fails(
        "insert into public.departments (id, name, sort_order) values ('X Dept', 'X', 99)",
      ),
    ).toMatch(/check constraint/);
  });
});

describe("settings", () => {
  it("one row, all four switches OFF by default (A-5)", async () => {
    expect(
      await rows(
        "select id, public_leaderboard_visible, homepage_section_visible, dance_results_visible, dance_points_enabled from public.results_settings",
      ),
    ).toEqual([
      {
        id: 1,
        public_leaderboard_visible: false,
        homepage_section_visible: false,
        dance_results_visible: false,
        dance_points_enabled: false,
      },
    ]);
    expect(await fails("insert into public.results_settings (id) values (2)")).toMatch(/check/);
  });

  it("switches change independently and every change is in the history", async () => {
    await db.query(
      "update public.results_settings set dance_results_visible = true, changed_by = 'admin' where id = 1",
    );
    expect(
      await rows(
        "select public_leaderboard_visible as a, homepage_section_visible as b, dance_results_visible as c, dance_points_enabled as d from public.results_settings",
      ),
    ).toEqual([{ a: false, b: false, c: true, d: false }]);
    const [h] = await rows<{
      action: string;
      changed_by: string;
      before: { dance_results_visible: boolean };
    }>(
      "select action, changed_by, before from public.results_history where table_name = 'results_settings' order by id desc limit 1",
    );
    expect(h).toMatchObject({ action: "update", changed_by: "admin" });
    expect(h!.before.dance_results_visible).toBe(false);
    await db.query("update public.results_settings set dance_results_visible = false where id = 1");
  });
});

describe("event results", () => {
  it("accepts a draft; the database sets revision, published_at and times", async () => {
    const r = await ev({
      event_slug: "extempore",
      department_id: D[2],
      published_at: "2001-01-01",
      revision: 9,
    });
    expect(r.error).toBe("");
    expect(await one("event_results", r.id)).toMatchObject({
      is_published: false,
      published_at: null,
      revision: 1,
      voided_at: null,
    });
  });

  it("rejects bad positions, unknown departments and events not in events_content", async () => {
    expect((await ev({ position: 3 })).error).toMatch(/check constraint/);
    expect((await ev({ position: 0 })).error).toMatch(/check constraint/);
    expect((await ev({ department_id: "first-year" })).error).toMatch(/foreign key/);
    expect((await ev({ event_slug: "not-an-event" })).error).toMatch(/foreign key/);
  });

  it("allows any number of departments to share a position, and joint 1st with a separate 2nd", async () => {
    for (const d of [D[3], D[4], D[5]])
      expect((await ev({ event_slug: "cricket", department_id: d })).error).toBe("");
    expect((await ev({ event_slug: "cricket", position: 2, department_id: D[6] })).error).toBe("");
  });

  it("rejects one department holding two positions in one event (drafts included)", async () => {
    expect((await ev({ event_slug: "cricket", position: 2, department_id: D[3] })).error).toMatch(
      /event_results_one_per_department/,
    );
    expect((await ev({ event_slug: "cricket", position: 1, department_id: D[3] })).error).toMatch(
      /event_results_one_per_department/,
    );
  });

  it("accepts a removed event at database level — rejecting it is an application rule (A-9)", async () => {
    // events_content keeps rows of removed events (INV-03e), so the foreign key cannot tell them apart;
    // validateEventResults() in src/lib/trophies.ts rejects them and excludes them from totals.
    expect((await ev({ event_slug: "hackathon", department_id: D[7] })).error).toBe("");
  });

  it("optional evidence: kind and reference together; a date needs a kind", async () => {
    expect(
      (await ev({ event_slug: "extempore", department_id: D[8], source_kind: "official-pdf" }))
        .error,
    ).toMatch(/event_results_source/);
    expect(
      (await ev({ event_slug: "extempore", department_id: D[8], source_date: "2026-12-01" })).error,
    ).toMatch(/event_results_source/);
    expect(
      (
        await ev({
          event_slug: "extempore",
          department_id: D[8],
          source_kind: "official-pdf",
          source_reference: "Result sheet",
        })
      ).error,
    ).toBe("");
  });

  it("requires the shared admin account identifier", async () => {
    expect(
      (await insert("event_results", { event_slug: "extempore", position: 2, department_id: D[9] }))
        .error,
    ).toMatch(/not-null|null value/);
  });
});

describe("publication, void and versioning", () => {
  it("publish sets published_at; unpublish clears it; every real change bumps revision and updated_at", async () => {
    const { id } = await ev({ event_slug: "zero-code", department_id: D[10] });
    expect(await update("event_results", id, "is_published = true")).toBe("");
    let row = await one("event_results", id);
    expect(row.published_at).not.toBeNull();
    expect(row.revision).toBe(2);
    await update("event_results", id, "is_published = false");
    row = await one("event_results", id);
    expect(row).toMatchObject({ published_at: null, revision: 3 });
    await update("event_results", id, "admin_note = 'checked'");
    expect((await one("event_results", id)).revision).toBe(4);
  });

  it("a no-op update keeps revision, version and fingerprint and writes no history (Finding 5)", async () => {
    const { id } = await ev({ event_slug: "zero-code", department_id: D[1] });
    const before = await one("event_results", id);
    const fp = await eventFingerprint(id);
    const history = await historyCount(id);
    for (const noop of [
      "is_published = false", // already a draft
      "revision = 99", // client cannot set it
      "updated_at = '2000-01-01'", // client cannot set it
      "published_at = now()", // recomputed by the database
      "changed_by = 'admin'",
      "position = 1",
    ]) {
      expect(await update("event_results", id, noop)).toBe("");
      expect(await one("event_results", id)).toEqual(before);
    }
    expect(await eventFingerprint(id)).toBe(fp);
    expect(await historyCount(id)).toBe(history);

    // A real lifecycle change bumps the revision, changes the fingerprint and is recorded …
    await update("event_results", id, "is_published = true");
    const published = await one("event_results", id);
    expect(published.revision).toBe(2);
    expect(await eventFingerprint(id)).not.toBe(fp);
    expect(await historyCount(id)).toBe(history + 1);
    // … a repeated publish is a no-op (published_at kept) …
    await update("event_results", id, "is_published = true");
    expect(await one("event_results", id)).toEqual(published);
    expect(await historyCount(id)).toBe(history + 1);
    // … and so is a real content change.
    const fpPublished = await eventFingerprint(id);
    await update("event_results", id, "position = 2");
    expect((await one("event_results", id)).revision).toBe(3);
    expect(await eventFingerprint(id)).not.toBe(fpPublished);
    expect(await historyCount(id)).toBe(history + 2);
  });

  it("published_at cannot be set by the client", async () => {
    const { id } = await ev({ event_slug: "zero-code", department_id: D[11] });
    await update("event_results", id, "published_at = now()");
    expect((await one("event_results", id)).published_at).toBeNull();
  });

  it("id and created_at are immutable", async () => {
    const { id } = await ev({ event_slug: "zero-code", department_id: D[12] });
    expect(await update("event_results", id, "created_at = '2000-01-01'")).toMatch(
      /results_immutable/,
    );
  });

  it("voiding needs a reason, unpublishes, and is final (U-22)", async () => {
    const { id } = await ev({ event_slug: "zero-code", department_id: D[13], is_published: true });
    expect(await update("event_results", id, "voided_at = now()")).toMatch(/event_results_void/);
    expect(await update("event_results", id, "void_reason = 'Wrong department entered'")).toBe("");
    const row = await one("event_results", id);
    expect(row.voided_at).not.toBeNull();
    expect(row).toMatchObject({
      is_published: false,
      published_at: null,
      void_reason: "Wrong department entered",
    });
    for (const change of [
      "is_published = true",
      "voided_at = null, void_reason = null",
      "position = 2",
      "admin_note = 'x'",
      "void_reason = 'other'",
    ])
      expect(await update("event_results", id, change)).toMatch(/results_voided_final/);
  });

  it("voiding cannot change the content in the same update", async () => {
    const { id } = await ev({ event_slug: "extempore", department_id: D[0] });
    expect(await update("event_results", id, "void_reason = 'x', position = 2")).toMatch(
      /results_void_with_changes/,
    );
  });

  it("voided records cannot be inserted; void reason must be trimmed and non-empty", async () => {
    expect(
      (
        await ev({
          event_slug: "extempore",
          department_id: D[1],
          voided_at: "2026-01-01",
          void_reason: "x",
        })
      ).error,
    ).toMatch(/results_insert_voided/);
    const { id } = await ev({ event_slug: "extempore", department_id: D[1] });
    expect(await update("event_results", id, "void_reason = ' '")).toMatch(/check constraint/);
  });

  it("a voided record frees its slot for a corrected new record", async () => {
    const first = await ev({ event_slug: "extempore", department_id: D[3], position: 1 });
    await update("event_results", first.id, "void_reason = 'Entered in error'");
    expect((await ev({ event_slug: "extempore", department_id: D[3], position: 2 })).error).toBe(
      "",
    );
  });

  it("a published record cannot also be voided (constraint)", async () => {
    // The guard always unpublishes on void; the constraint is a second line of defence.
    const { id } = await ev({ event_slug: "extempore", department_id: D[4] });
    await db.exec("alter table public.event_results disable trigger event_results_guard");
    try {
      expect(
        await update(
          "event_results",
          id,
          "voided_at = now(), void_reason = 'x', is_published = true, published_at = now()",
        ),
      ).toMatch(/event_results_void_unpublished/);
    } finally {
      await db.exec("alter table public.event_results enable trigger event_results_guard");
    }
  });

  it("no hard deletes in any result table", async () => {
    const { id } = await ev({ event_slug: "extempore", department_id: D[5] });
    expect(await fails("delete from public.event_results where id = $1", [id])).toMatch(
      /results_no_delete/,
    );
    for (const table of RESULT_TABLES.slice(1))
      expect(
        (
          await rows<{ n: number }>(
            `select count(*)::int as n from pg_trigger where tgrelid = 'public.${table}'::regclass and tgname = '${table}_no_delete'`,
          )
        )[0]!.n,
      ).toBe(1);
  });
});

describe("Cultural Dance", () => {
  const placing = (position: number, department: string) =>
    insert("dance_placings", { position, department_id: department, changed_by: "admin" });
  const points = (department: string, value: unknown) =>
    insert("dance_points", { department_id: department, points: value, changed_by: "admin" });

  it("placings: positions 1–4 only, partial entry allowed", async () => {
    expect((await placing(1, D[0]!)).error).toBe("");
    expect((await placing(3, D[1]!)).error).toBe("");
    expect((await placing(0, D[2]!)).error).toMatch(/check constraint/);
    expect((await placing(5, D[2]!)).error).toMatch(/check constraint/);
  });

  it("placings: one department per position and one position per department", async () => {
    expect((await placing(1, D[2]!)).error).toMatch(/dance_placings_one_per_position/);
    expect((await placing(2, D[0]!)).error).toMatch(/dance_placings_one_per_department/);
  });

  it("placings: a voided placing frees its position", async () => {
    const id = await firstId(
      "select id from public.dance_placings where position = 3 and voided_at is null",
    );
    await update("dance_placings", id, "void_reason = 'Jury correction'");
    expect((await placing(3, D[2]!)).error).toBe("");
  });

  it("points: whole numbers 0–100; 0 and 100 valid; outside and fractions rejected", async () => {
    expect((await points(D[0]!, 0)).error).toBe("");
    expect((await points(D[1]!, 100)).error).toBe("");
    for (const bad of [-1, 101, 2.5, "99.5", "NaN", "Infinity", "-Infinity"])
      expect((await points(D[2]!, bad)).error).toMatch(/dance_points_points_check/);
  });

  it("points: at most one active entry per department", async () => {
    expect((await points(D[0]!, 50)).error).toMatch(/dance_points_one_per_department/);
    const id = await firstId(
      "select id from public.dance_points where department_id = $1 and voided_at is null",
      [D[0]],
    );
    await update("dance_points", id, "void_reason = 'Re-scored'");
    expect((await points(D[0]!, 50)).error).toBe("");
  });

  it("is not an event: no event column, no events_content row needed", async () => {
    const cols = await rows<{ c: string }>(
      "select column_name as c from information_schema.columns where table_name in ('dance_placings', 'dance_points')",
    );
    expect(cols.map((c) => c.c)).not.toContain("event_slug");
  });
});

describe("winner-only trophies", () => {
  const winner = (trophy: string, department: string) =>
    insert("winner_only_results", { trophy, department_id: department, changed_by: "admin" });

  it("exactly one active winner per trophy; joint winners rejected (A-7)", async () => {
    expect((await winner("marchpast", D[0]!)).error).toBe("");
    expect((await winner("best-ambience-decoration", D[0]!)).error).toBe("");
    expect((await winner("marchpast", D[1]!)).error).toMatch(/winner_only_results_one_per_trophy/);
  });

  it("only the two winner-only trophies; a void frees the slot for a correction", async () => {
    expect((await winner("technomedh", D[0]!)).error).toMatch(/check constraint/);
    const id = await firstId(
      "select id from public.winner_only_results where trophy = 'marchpast' and voided_at is null",
    );
    await update("winner_only_results", id, "void_reason = 'Wrong department'");
    expect((await winner("marchpast", D[1]!)).error).toBe("");
  });

  it("has no points column", async () => {
    const cols = await rows<{ c: string }>(
      "select column_name as c from information_schema.columns where table_name = 'winner_only_results'",
    );
    expect(cols.map((c) => c.c)).not.toContain("points");
  });
});

describe("trophy tie resolutions", () => {
  it("records a single-winner resolution with snapshot, fingerprint, reason and account", async () => {
    const {
      rows: [r],
    } = await resolve({ trophy: "sports", resolved: [D[0]!], fingerprint: FP(10) });
    const row = await one("trophy_tie_resolutions", r!.id);
    expect(row).toMatchObject({
      trophy: "sports",
      outcome: "single",
      resolved_department_ids: [D[0]],
      result_set_fingerprint: FP(10),
      reason: "Jury decision",
      resolved_by: "admin",
      is_published: false,
      stale_at: null,
      superseded_at: null,
    });
    expect(row.tied_snapshot).toEqual([
      { department_id: D[0], points: 40 },
      { department_id: D[1], points: 40 },
    ]);
  });

  it("records a joint award", async () => {
    const {
      rows: [r],
    } = await resolve({
      trophy: "cultural-events",
      resolved: [D[0]!, D[1]!],
    });
    expect((await one("trophy_tie_resolutions", r!.id)).outcome).toBe("joint");
  });

  it("rejects invalid snapshots", async () => {
    const tied = (items: unknown) => resolveFails({ trophy: "cultural-dance", tied: items });
    expect(await tied([{ department_id: D[0], points: 40 }])).toMatch(
      /results_tie_snapshot_invalid/,
    );
    expect(
      await tied([
        { department_id: D[0], points: 40 },
        { department_id: D[1], points: 30 },
      ]),
    ).toMatch(/results_tie_snapshot_invalid/);
    expect(
      await tied([
        { department_id: D[0], points: 40 },
        { department_id: D[0], points: 40 },
      ]),
    ).toMatch(/results_tie_snapshot_invalid/);
    expect(
      await tied([
        { department_id: D[0], points: 40 },
        { department_id: "first-year", points: 40 },
      ]),
    ).toMatch(/results_tie_snapshot_invalid/);
    expect(
      await tied([
        { department_id: D[0], points: 40.5 },
        { department_id: D[1], points: 40.5 },
      ]),
    ).toMatch(/results_tie_snapshot_invalid/);
    expect(await tied(["x", "y"])).toMatch(/results_tie_snapshot_invalid/);
    expect(await tied({ department_id: D[0] })).toMatch(/check constraint|snapshot/);
  });

  it("rejects outcomes outside the tie, repeats, empty outcomes, blank reasons, bad fingerprints and winner-only trophies", async () => {
    expect(await resolveFails({ trophy: "cultural-dance", resolved: [D[5]!] })).toMatch(
      /results_tie_resolution_invalid/,
    );
    expect(await resolveFails({ trophy: "cultural-dance", resolved: [D[0]!, D[0]!] })).toMatch(
      /results_tie_resolution_invalid/,
    );
    expect(await resolveFails({ trophy: "cultural-dance", resolved: [] })).toMatch(
      /check constraint/,
    );
    expect(await resolveFails({ trophy: "cultural-dance", reason: " " })).toMatch(
      /check constraint/,
    );
    expect(await resolveFails({ trophy: "cultural-dance", fingerprint: "abc" })).toMatch(
      /check constraint/,
    );
    expect(await resolveFails({ trophy: "marchpast" })).toMatch(/check constraint/);
  });

  it("supersedes the current resolution and keeps it; checks the expected current one", async () => {
    const {
      rows: [first],
    } = await resolve({ trophy: "technomedh", fingerprint: FP(1) });
    expect(await resolveFails({ trophy: "technomedh", expected: null })).toMatch(
      /cms_version_conflict/,
    );
    const {
      rows: [second],
    } = await resolve({
      trophy: "technomedh",
      expected: first!.id,
      resolved: [D[1]!],
      fingerprint: FP(2),
    });
    const old = await one("trophy_tie_resolutions", first!.id);
    expect(old.superseded_by).toBe(second!.id);
    expect(old.superseded_at).not.toBeNull();
    expect(
      await rows(
        "select id from public.trophy_tie_resolutions where trophy = 'technomedh' and superseded_at is null",
      ),
    ).toEqual([{ id: second!.id }]);
    expect(await resolveFails({ trophy: "technomedh", expected: first!.id })).toMatch(
      /cms_version_conflict/,
    );
  });

  it("allows only one current resolution per trophy (the losing insert of a concurrent first resolution)", async () => {
    // PGlite has ONE connection, so two concurrent cms_record_tie_resolution(…, null, …) calls cannot
    // be run here. This reproduces the second caller's insert deterministically: it is authorised
    // like the function's own insert, finds a current resolution already committed, and fails with
    // 23505 on the one-current index (R2-3 maps that to a version conflict).
    const insertSql =
      "insert into public.trophy_tie_resolutions (id, trophy, tied_snapshot, resolved_department_ids, result_set_fingerprint, reason, resolved_by) values ($1, 'technomedh', $2::jsonb, $3::text[], $4, 'x', 'admin')";
    const params = (id: string) => [
      id,
      JSON.stringify([
        { department_id: D[0], points: 1 },
        { department_id: D[1], points: 1 },
      ]),
      [D[0]],
      FP(3),
    ];
    let code = "";
    const message = await txFails(async (tx) => {
      const id = randomUUID();
      await tx.query("select set_config('cms.tie_resolution_write', $1, true)", [id]);
      try {
        await tx.query(insertSql, params(id));
      } catch (error) {
        code = (error as { code?: string }).code ?? "";
        throw error;
      }
    });
    expect(message).toMatch(/trophy_tie_resolutions_one_current/);
    expect(code).toBe("23505");
  });

  it("the decision is permanent: only publication, stale (once) and superseded (once) change", async () => {
    const id = await firstId(
      "select id from public.trophy_tie_resolutions where trophy = 'sports' and superseded_at is null",
    );
    for (const change of [
      "reason = 'changed'",
      "resolved_department_ids = array['x']",
      "result_set_fingerprint = repeat('f', 64)",
      "tied_snapshot = '[]'::jsonb",
      "resolved_at = now()",
    ])
      expect(await update("trophy_tie_resolutions", id, change)).toMatch(
        /results_resolution_immutable/,
      );
    expect(await update("trophy_tie_resolutions", id, "is_published = true")).toBe("");
    expect(await update("trophy_tie_resolutions", id, "stale_at = '2000-01-01'")).toBe("");
    const row = await one("trophy_tie_resolutions", id);
    expect((row.stale_at as Date).getFullYear()).toBeGreaterThan(2001); // database time, not the client's
    expect(await update("trophy_tie_resolutions", id, "stale_at = null")).toMatch(
      /results_resolution_immutable/,
    );
    expect(await fails("delete from public.trophy_tie_resolutions where id = $1", [id])).toMatch(
      /results_no_delete/,
    );
  });

  it("only cms_record_tie_resolution may insert or supersede (Finding 3)", async () => {
    const technomedh = await currentResolution("technomedh");
    const sports = await currentResolution("sports");
    // Direct INSERT (no function) is refused even for a trophy with no current resolution.
    expect(
      await fails(
        "insert into public.trophy_tie_resolutions (trophy, tied_snapshot, resolved_department_ids, result_set_fingerprint, reason, resolved_by) values ('cultural-dance', $1::jsonb, $2::text[], $3, 'x', 'admin')",
        [
          JSON.stringify([
            { department_id: D[0], points: 1 },
            { department_id: D[1], points: 1 },
          ]),
          [D[0]],
          FP(4),
        ],
      ),
    ).toMatch(/results_resolution_direct_write/);
    // Direct supersession of the current resolution — to another trophy's or to the same trophy's row.
    const direct = (set: string, params: unknown[] = []) =>
      update("trophy_tie_resolutions", technomedh, set, params);
    expect(await direct("superseded_at = now(), superseded_by = $2", [sports])).toMatch(
      /results_resolution_direct_write/,
    );
    expect(await direct("superseded_by = $2", [sports])).toMatch(/results_resolution_direct_write/);
    expect(await direct("superseded_at = now()")).toMatch(/results_resolution_direct_write/);
    expect(await currentResolution("technomedh")).toBe(technomedh);
  });

  it("a superseded resolution can never be superseded again", async () => {
    const older = await firstId(
      "select id from public.trophy_tie_resolutions where trophy = 'technomedh' and superseded_at is not null",
    );
    const current = await currentResolution("technomedh");
    expect(
      await update("trophy_tie_resolutions", older, "superseded_by = $2, superseded_at = now()", [
        current,
      ]),
    ).toMatch(/results_resolution_immutable/);
    // Re-pointing it, even with a forged marker, is refused.
    const other = await currentResolution("sports");
    expect(
      await txFails(async (tx) => {
        await tx.query("select set_config('cms.tie_resolution_write', $1, true)", [other]);
        await tx.query(
          "update public.trophy_tie_resolutions set superseded_by = $2 where id = $1",
          [older, other],
        );
      }),
    ).toMatch(/results_resolution_immutable/);
  });

  it("even with a forged marker, a cross-trophy or older target is rejected at commit", async () => {
    // A role running raw SQL can set the marker itself; the deferred structural check still holds.
    const technomedh = await currentResolution("technomedh");
    const sports = await currentResolution("sports");
    const olderTechnomedh = await firstId(
      "select id from public.trophy_tie_resolutions where trophy = 'technomedh' and superseded_at is not null",
    );
    const forge = (target: string) =>
      txFails(async (tx) => {
        await tx.query("select set_config('cms.tie_resolution_write', $1, true)", [target]);
        await tx.query(
          "update public.trophy_tie_resolutions set superseded_at = now(), superseded_by = $2 where id = $1",
          [technomedh, target],
        );
      });
    expect(await forge(sports)).toMatch(/results_supersession_invalid/); // other trophy
    expect(await forge(olderTechnomedh)).toMatch(/results_supersession_invalid/); // older, same trophy
    expect(await forge(randomUUID())).toMatch(/foreign key|results_supersession_invalid/); // no such row
    // Everything rolled back: the current resolution is still current.
    expect(await currentResolution("technomedh")).toBe(technomedh);
    expect((await one("trophy_tie_resolutions", technomedh)).superseded_by).toBeNull();
  });

  it("the function supersedes and inserts atomically, also several times in one transaction", async () => {
    const current = await currentResolution("cultural-events");
    // A failing insert (invalid snapshot) rolls the supersession back.
    expect(
      await resolveFails({
        trophy: "cultural-events",
        expected: current,
        tied: [{ department_id: D[0], points: 40 }],
      }),
    ).toMatch(/results_tie_snapshot_invalid/);
    expect(await currentResolution("cultural-events")).toBe(current);
    expect((await one("trophy_tie_resolutions", current)).superseded_at).toBeNull();

    // A → B → C in one transaction: both links pass the commit-time check.
    let b = "";
    let c = "";
    const call =
      "select public.cms_record_tie_resolution('cultural-events', $1, $2::jsonb, $3::text[], $4, 'Jury decision', 'admin', false) as id";
    const tied = JSON.stringify([
      { department_id: D[0], points: 40 },
      { department_id: D[1], points: 40 },
    ]);
    let markerAfter: string | null = "unset";
    expect(
      await txFails(async (tx) => {
        const run = async (expected: string, resolved: string, fp: string) =>
          String(
            (await tx.query<{ id: string }>(call, [expected, tied, [resolved], fp])).rows[0]!.id,
          );
        b = await run(current, D[0]!, FP(30));
        c = await run(b, D[1]!, FP(31));
        // The authorisation marker does not outlive the function call.
        markerAfter = (
          await tx.query<{ m: string | null }>(
            "select current_setting('cms.tie_resolution_write', true) as m",
          )
        ).rows[0]!.m;
      }),
    ).toBe("");
    expect(markerAfter).toBe("");
    expect((await one("trophy_tie_resolutions", current)).superseded_by).toBe(b);
    expect((await one("trophy_tie_resolutions", b)).superseded_by).toBe(c);
    expect(await currentResolution("cultural-events")).toBe(c);
  });

  it("superseding a PUBLISHED decision unpublishes it in the same transaction; it can never be republished", async () => {
    const publicIds = async (trophy: string) =>
      (
        await rows<{ id: string }>(
          "select id from public.trophy_tie_resolutions where trophy = $1 and superseded_at is null and is_published",
          [trophy],
        )
      ).map((r) => r.id);
    const old = await currentResolution("sports");
    expect((await one("trophy_tie_resolutions", old)).is_published).toBe(true); // published earlier
    const historyBefore = await historyCount(old);

    // Replaced without publishing: nothing about the old decision stays public.
    const {
      rows: [unpub],
    } = await resolve({ trophy: "sports", expected: old, resolved: [D[1]!], fingerprint: FP(40) });
    expect(await one("trophy_tie_resolutions", old)).toMatchObject({
      is_published: false,
      superseded_by: unpub!.id,
      reason: "Jury decision", // the record itself is kept unchanged
    });
    expect((await one("trophy_tie_resolutions", unpub!.id)).is_published).toBe(false);
    expect(await publicIds("sports")).toEqual([]);
    expect(await historyCount(old)).toBe(historyBefore + 1); // the supersession is in the history

    // Replaced with publishing (the admin's choice for the new decision only).
    const {
      rows: [pub],
    } = await resolve({
      trophy: "sports",
      expected: unpub!.id,
      resolved: [D[0]!, D[1]!],
      fingerprint: FP(41),
      publish: true,
    });
    expect(await publicIds("sports")).toEqual([pub!.id]);

    // A superseded decision can never be published again — directly or with a forged marker.
    for (const id of [old, unpub!.id])
      expect(await update("trophy_tie_resolutions", id, "is_published = true")).toMatch(
        /results_resolution_superseded_publish/,
      );
    expect(
      await txFails(async (tx) => {
        await tx.query("select set_config('cms.tie_resolution_write', $1, true)", [old]);
        await tx.query(
          "update public.trophy_tie_resolutions set is_published = true where id = $1",
          [old],
        );
      }),
    ).toMatch(/results_resolution_superseded_publish/);
    // Owner with the guard disabled still hits the table constraint.
    await db.exec(
      "alter table public.trophy_tie_resolutions disable trigger trophy_tie_resolutions_guard",
    );
    try {
      expect(await update("trophy_tie_resolutions", old, "is_published = true")).toMatch(
        /trophy_tie_resolutions_superseded_unpublished/,
      );
    } finally {
      await db.exec(
        "alter table public.trophy_tie_resolutions enable trigger trophy_tie_resolutions_guard",
      );
    }

    // The chain is intact and the public read (current + published + fingerprint) finds only `pub`.
    expect((await one("trophy_tie_resolutions", unpub!.id)).superseded_by).toBe(pub!.id);
    const all = await rows<TieResolutionRow>(
      "select id, trophy, resolved_department_ids, result_set_fingerprint, is_published, superseded_at from public.trophy_tie_resolutions where trophy = 'sports'",
    );
    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(publicResolution(all, "sports", FP(41))?.id).toBe(pub!.id);
    expect(publicResolution(all, "sports", FP(40))).toBeNull(); // the old result set is not current
  });
});

describe("append-only history", () => {
  it("records inserts, updates and voids with the account identifier", async () => {
    const { id } = await ev({ event_slug: "zero-code", department_id: D[6] });
    await update("event_results", id, "is_published = true");
    await update("event_results", id, "void_reason = 'Duplicate entry'");
    const history = await rows<{
      action: string;
      changed_by: string;
      before: { is_published: boolean } | null;
      after: { voided_at: string | null };
    }>(
      "select action, changed_by, before, after from public.results_history where table_name = 'event_results' and record_id = $1 order by id",
      [id],
    );
    expect(history.map((h) => h.action)).toEqual(["insert", "update", "update"]);
    expect(history.every((h) => h.changed_by === "admin")).toBe(true);
    expect(history[0]!.before).toBeNull();
    expect(history[1]!.before!.is_published).toBe(false);
    expect(history[2]!.after.voided_at).not.toBeNull();
  });

  it("records tie resolutions and their superseding", async () => {
    const n = await rows<{ n: number }>(
      "select count(*)::int as n from public.results_history where table_name = 'trophy_tie_resolutions'",
    );
    expect(n[0]!.n).toBeGreaterThanOrEqual(4);
  });

  it("cannot be changed, deleted or truncated", async () => {
    const id = await firstId("select id from public.results_history limit 1");
    expect(
      await fails("update public.results_history set changed_by = 'x' where id = $1", [id]),
    ).toMatch(/results_history_append_only/);
    expect(await fails("delete from public.results_history where id = $1", [id])).toMatch(
      /results_history_append_only/,
    );
    expect(await fails("truncate public.results_history")).toMatch(/results_history_append_only/);
  });

  it("only the audit trigger can insert history; direct inserts are refused (Finding 2)", async () => {
    const forged =
      "insert into public.results_history (table_name, record_id, action, changed_by, after) values ('event_results', 'forged', 'insert', 'admin', '{}'::jsonb)";
    expect(await fails(forged)).toMatch(/results_history_direct_insert/); // even the owner
    // Also when hidden in a data-modifying CTE next to an audited update (still trigger depth 1).
    expect(
      await fails(
        `with x as (${forged} returning id) update public.results_settings set changed_by = 'admin' where id = 1`,
      ),
    ).toMatch(/results_history_direct_insert/);
    expect(await rows("select 1 from public.results_history where record_id = 'forged'")).toEqual(
      [],
    );
    // The legitimate path still writes history.
    const { id } = await ev({ event_slug: "cricket", department_id: D[11] });
    expect(await historyCount(id)).toBe(1);
  });
});

describe("access", () => {
  it("RLS on every new table, no policies", async () => {
    expect(
      await rows(
        `select relname as t, relrowsecurity as rls from pg_class
          where relnamespace = 'public'::regnamespace and relname = any($1) order by 1`,
        [ALL_TABLES],
      ),
    ).toEqual([...ALL_TABLES].sort().map((t) => ({ t, rls: true })));
    expect(
      await rows("select count(*)::int as n from pg_policies where tablename = any($1)", [
        ALL_TABLES,
      ]),
    ).toEqual([{ n: 0 }]);
  });

  it("anon / authenticated / PUBLIC get nothing; service_role exactly what it needs", async () => {
    const grants = await rows<{ g: string }>(
      `select table_name || ':' || grantee || ':' || privilege_type as g
         from information_schema.role_table_grants
        where table_name = any($1) and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
        order by 1`,
      [ALL_TABLES],
    );
    const expected = [
      "dance_placings:service_role:INSERT",
      "dance_placings:service_role:SELECT",
      "dance_placings:service_role:UPDATE",
      "dance_points:service_role:INSERT",
      "dance_points:service_role:SELECT",
      "dance_points:service_role:UPDATE",
      "departments:service_role:SELECT",
      "event_results:service_role:INSERT",
      "event_results:service_role:SELECT",
      "event_results:service_role:UPDATE",
      "results_history:service_role:INSERT",
      "results_history:service_role:SELECT",
      "results_settings:service_role:SELECT",
      "results_settings:service_role:UPDATE",
      "trophy_tie_resolutions:service_role:INSERT",
      "trophy_tie_resolutions:service_role:SELECT",
      "trophy_tie_resolutions:service_role:UPDATE",
      "winner_only_results:service_role:INSERT",
      "winner_only_results:service_role:SELECT",
      "winner_only_results:service_role:UPDATE",
    ];
    expect(grants.map((r) => r.g)).toEqual(expected);
  });

  it("functions: SECURITY INVOKER, empty search_path, no EXECUTE for client roles", async () => {
    const fns = await rows<{
      name: string;
      definer: boolean;
      config: string[] | null;
      anon: boolean;
      auth: boolean;
      pub: boolean;
      svc: boolean;
    }>(`
      select p.proname as name, p.prosecdef as definer, p.proconfig as config,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as auth,
             exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0) as pub,
             has_function_privilege('service_role', p.oid, 'execute') as svc
        from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and p.proname in ('cms_results_record_guard', 'cms_results_no_delete', 'cms_tie_resolution_guard',
                           'cms_tie_supersession_check', 'cms_results_history_record',
                           'cms_results_history_guard', 'cms_results_history_insert_guard',
                           'cms_record_tie_resolution')
       order by 1`);
    expect(fns).toHaveLength(8);
    for (const f of fns) {
      expect(f.definer).toBe(false);
      expect(f.config).toContain('search_path=""');
      expect(f.anon).toBe(false);
      expect(f.auth).toBe(false);
      expect(f.pub).toBe(false);
    }
    expect(fns.find((f) => f.name === "cms_record_tie_resolution")!.svc).toBe(true);
  });

  it("as service_role: full lifecycle works, deletes and master / history writes are refused", async () => {
    await db.exec("set role service_role");
    try {
      const { id, error } = await ev({ event_slug: "cricket", department_id: D[12] });
      expect(error).toBe("");
      expect(await update("event_results", id, "is_published = true")).toBe("");
      expect(await update("event_results", id, "void_reason = 'Test void'")).toBe("");
      expect(await fails("delete from public.event_results where id = $1", [id])).toMatch(
        /permission denied/,
      );
      expect(await fails("update public.departments set name = 'X' where id = $1", [D[0]])).toMatch(
        /permission denied/,
      );
      expect(await fails("delete from public.results_history")).toMatch(/permission denied/);
      expect(await fails("update public.results_history set changed_by = 'x'")).toMatch(
        /permission denied/,
      );
      expect(await fails("truncate public.results_history")).toMatch(/permission denied/);
      // service_role holds INSERT (the audit trigger runs as the invoker), but a direct insert is refused.
      expect(
        await fails(
          "insert into public.results_history (table_name, record_id, action, changed_by, after) values ('event_results', $1, 'insert', 'admin', '{}'::jsonb)",
          [id],
        ),
      ).toMatch(/results_history_direct_insert/);
      // Direct tie-resolution writes are refused for service_role too.
      expect(
        await fails(
          "update public.trophy_tie_resolutions set superseded_at = now(), superseded_by = id where superseded_at is null",
        ),
      ).toMatch(/results_resolution_direct_write/);
      expect(
        (
          await rows<{ n: number }>(
            "select count(*)::int as n from public.results_history where record_id = $1",
            [id],
          )
        )[0]!.n,
      ).toBe(3);
      const {
        rows: [r],
      } = await resolve({ trophy: "cultural-dance", fingerprint: FP(20) });
      expect(r!.id).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      await db.exec("reset role");
    }
  });

  it("as anon: no table can be read or written", async () => {
    await db.exec("set role anon");
    try {
      for (const t of ALL_TABLES)
        expect(await fails(`select 1 from public.${t} limit 1`)).toMatch(/permission denied/);
      expect(
        await fails(
          "select public.cms_record_tie_resolution(null, null, null, null, null, null, null, null)",
        ),
      ).toMatch(/permission denied/);
    } finally {
      await db.exec("reset role");
    }
  });

  it("stores no totals, ranks or scores (calculated, never stored)", async () => {
    const cols = await rows<{ t: string; c: string }>(
      "select table_name as t, column_name as c from information_schema.columns where table_name = any($1)",
      [ALL_TABLES],
    );
    expect(cols.filter((c) => /total|rank|score/.test(c.c))).toEqual([]);
    expect(cols.filter((c) => c.c === "points").map((c) => c.t)).toEqual(["dance_points"]);
  });
});
