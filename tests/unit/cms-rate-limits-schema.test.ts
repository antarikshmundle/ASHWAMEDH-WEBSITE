import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Phase 0 track B — cms_rate_limits and its six functions (20261210130000) on PGlite.
 * PGlite has one connection, so "parallel" calls here are serialised by the driver: the real
 * row-lock concurrency test is tests/supabase/rate-limit-concurrency.test.ts (never production).
 */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
let db: PGlite;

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
}, 60_000);
afterAll(() => db?.close());

const SUBJECT_A = "a".repeat(64);
const SUBJECT_B = "b".repeat(64);
let n = 0;
const bucket = () => `test-bucket-${++n}`;

type Hit = { allowed: boolean; hits: number; limit: number; reset_at: string };
const hit = async (b: string, scope: string, subject: string, limit: number, window = 600) =>
  (
    await db.query<{ r: Hit }>("select public.cms_rate_limit_hit($1, $2, $3, $4, $5) as r", [
      b,
      scope,
      subject,
      limit,
      window,
    ])
  ).rows[0]!.r;
type WriteHit = { allowed: boolean; reason: "ip" | "global" | null; reset_at: string };
const writeHit = async (b: string, subject: string, ipLimit: number, globalLimit: number) =>
  (
    await db.query<{ r: WriteHit }>(
      "select public.cms_public_write_hit($1, $2, $3, $4, 600) as r",
      [b, subject, ipLimit, globalLimit],
    )
  ).rows[0]!.r;
const rowsFor = async (b: string) =>
  (
    await db.query<{ scope: string; subject: string; hits: number }>(
      "select scope, subject, hits from public.cms_rate_limits where bucket = $1 order by scope, subject",
      [b],
    )
  ).rows;
async function fails(sql: string, params: unknown[] = []): Promise<string> {
  try {
    await db.query(sql, params);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}
const total = async () =>
  (await db.query<{ n: number }>("select count(*)::int as n from public.cms_rate_limits")).rows[0]!
    .n;

describe("cms_rate_limit_hit", () => {
  it("allows exactly `limit` hits in a window (boundary N / N+1)", async () => {
    const b = bucket();
    for (let i = 1; i <= 5; i++)
      expect(await hit(b, "ip", SUBJECT_A, 5)).toMatchObject({ allowed: true, hits: i, limit: 5 });
    expect(await hit(b, "ip", SUBJECT_A, 5)).toMatchObject({ allowed: false, hits: 6 });
    expect(await hit(b, "ip", SUBJECT_A, 5)).toMatchObject({ allowed: false, hits: 7 });
    // Another subject and the global scope have their own counters.
    expect(await hit(b, "ip", SUBJECT_B, 5)).toMatchObject({ allowed: true, hits: 1 });
    expect(await hit(b, "global", "global", 5)).toMatchObject({ allowed: true, hits: 1 });
  });

  it("aligns windows and starts a new window at 1", async () => {
    const b = bucket();
    const first = await hit(b, "ip", SUBJECT_A, 1, 600);
    const resetMs = Date.parse(first.reset_at);
    expect(resetMs % 600_000).toBe(0);
    expect(resetMs).toBeGreaterThan(Date.now() - 1000);
    expect((await hit(b, "ip", SUBJECT_A, 1, 600)).allowed).toBe(false);
    // Move the stored window into the past: the next hit opens a fresh window.
    await db.query(
      `update public.cms_rate_limits set window_start = window_start - interval '600 seconds'
        where bucket = $1`,
      [b],
    );
    expect(await hit(b, "ip", SUBJECT_A, 1, 600)).toMatchObject({ allowed: true, hits: 1 });
    expect(await rowsFor(b)).toHaveLength(2);
  });

  it("serialised parallel hits count exactly (driver-level; see the live concurrency test)", async () => {
    const b = bucket();
    const results = await Promise.all(
      Array.from({ length: 50 }, () => hit(b, "ip", SUBJECT_A, 10)),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
    expect(results.map((r) => r.hits).sort((x, y) => x - y)).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 1),
    );
    expect(await rowsFor(b)).toEqual([{ scope: "ip", subject: SUBJECT_A, hits: 50 }]);
  });

  it("validates its arguments and the subject / bucket shape", async () => {
    const call = (args: unknown[]) =>
      fails("select public.cms_rate_limit_hit($1, $2, $3, $4, $5)", args);
    expect(await call(["b", "ip", SUBJECT_A, 0, 600])).toMatch(/cms_invalid_payload/);
    expect(await call(["b", "ip", SUBJECT_A, 100001, 600])).toMatch(/cms_invalid_payload/);
    expect(await call(["b", "ip", SUBJECT_A, null, 600])).toMatch(/cms_invalid_payload/);
    expect(await call(["b", "ip", SUBJECT_A, 5, 0])).toMatch(/cms_invalid_payload/);
    expect(await call(["b", "ip", SUBJECT_A, 5, 86401])).toMatch(/cms_invalid_payload/);
    expect(await call(["b", "ip", "1.2.3.4", 5, 600])).toMatch(/cms_rate_limits_subject/);
    expect(await call(["b", "ip", "A".repeat(64), 5, 600])).toMatch(/cms_rate_limits_subject/);
    expect(await call(["b", "ip", "global", 5, 600])).toMatch(/cms_rate_limits_subject/);
    expect(await call(["b", "global", SUBJECT_A, 5, 600])).toMatch(/cms_rate_limits_subject/);
    expect(await call(["b", "device", SUBJECT_A, 5, 600])).toMatch(/check/);
    expect(await call(["Bad Bucket", "ip", SUBJECT_A, 5, 600])).toMatch(/check/);
  });

  it("never deletes anything (expired rows stay until a purge)", async () => {
    const b = bucket();
    await db.query(
      `insert into public.cms_rate_limits values
         ($1, 'ip', $2, now() - interval '3 hours', 600, 3, now() - interval '1 hour')`,
      [b, SUBJECT_B],
    );
    const before = await total();
    await hit(b, "ip", SUBJECT_A, 5);
    expect(await total()).toBe(before + 1);
    expect(await rowsFor(b)).toHaveLength(2);
  });
});

describe("cms_public_write_hit", () => {
  it("counts the global hit only when the IP hit is allowed", async () => {
    const b = bucket();
    expect(await writeHit(b, SUBJECT_A, 2, 100)).toMatchObject({ allowed: true, reason: null });
    expect(await writeHit(b, SUBJECT_A, 2, 100)).toMatchObject({ allowed: true, reason: null });
    expect(await writeHit(b, SUBJECT_A, 2, 100)).toMatchObject({ allowed: false, reason: "ip" });
    expect(await writeHit(b, SUBJECT_A, 2, 100)).toMatchObject({ allowed: false, reason: "ip" });
    expect(await rowsFor(b)).toEqual([
      { scope: "global", subject: "global", hits: 2 },
      { scope: "ip", subject: SUBJECT_A, hits: 4 },
    ]);
  });

  it("refuses on the global limit with reason 'global'", async () => {
    const b = bucket();
    expect(await writeHit(b, SUBJECT_A, 5, 1)).toMatchObject({ allowed: true });
    expect(await writeHit(b, SUBJECT_B, 5, 1)).toMatchObject({ allowed: false, reason: "global" });
  });
});

describe("status, clear, count and purge", () => {
  it("status reads without counting", async () => {
    const b = bucket();
    const status = async () =>
      (
        await db.query<{ r: { hits: number; reset_at: string } }>(
          "select public.cms_rate_limit_status($1, 'ip', $2, 600) as r",
          [b, SUBJECT_A],
        )
      ).rows[0]!.r;
    expect((await status()).hits).toBe(0);
    await hit(b, "ip", SUBJECT_A, 5);
    await hit(b, "ip", SUBJECT_A, 5);
    expect((await status()).hits).toBe(2);
    expect((await status()).hits).toBe(2);
    expect(
      await fails("select public.cms_rate_limit_status('b', 'ip', $1, 0)", [SUBJECT_A]),
    ).toMatch(/cms_invalid_payload/);
  });

  it("clear removes only that subject's IP rows in that bucket", async () => {
    const b = bucket();
    const other = bucket();
    await hit(b, "ip", SUBJECT_A, 5);
    await hit(b, "ip", SUBJECT_B, 5);
    await hit(b, "global", "global", 5);
    await hit(other, "ip", SUBJECT_A, 5);
    await db.query("select public.cms_rate_limit_clear($1, $2)", [b, SUBJECT_A]);
    expect(await rowsFor(b)).toEqual([
      { scope: "global", subject: "global", hits: 1 },
      { scope: "ip", subject: SUBJECT_B, hits: 1 },
    ]);
    expect(await rowsFor(other)).toHaveLength(1);
  });

  it("purges only expired rows, at most p_batch per call; count matches", async () => {
    await db.query("delete from public.cms_rate_limits");
    const b = bucket();
    for (let i = 0; i < 5; i++)
      await db.query(
        `insert into public.cms_rate_limits values
           ($1, 'ip', $2, now() - make_interval(hours => 3 + $3), 600, 1, now() - interval '1 minute')`,
        [b, `${i}`.repeat(64), i],
      );
    await hit(b, "ip", SUBJECT_A, 5); // live
    await hit(b, "global", "global", 5); // live
    const count = async () =>
      (await db.query<{ n: number }>("select public.cms_count_expired_rate_limits() as n")).rows[0]!
        .n;
    const purge = async (batch: number) =>
      (await db.query<{ n: number }>("select public.cms_purge_rate_limits($1) as n", [batch]))
        .rows[0]!.n;
    expect(await count()).toBe(5);
    expect(await purge(2)).toBe(2);
    expect(await count()).toBe(3);
    expect(await purge(10)).toBe(3);
    expect(await count()).toBe(0);
    expect(await purge(10)).toBe(0);
    expect(await total()).toBe(2);
    for (const bad of [0, 10001])
      expect(await fails("select public.cms_purge_rate_limits($1)", [bad])).toMatch(
        /cms_invalid_payload/,
      );
    expect(
      (await db.query<{ n: number }>("select public.cms_purge_rate_limits() as n")).rows[0]!.n,
    ).toBe(0);
  });
});
