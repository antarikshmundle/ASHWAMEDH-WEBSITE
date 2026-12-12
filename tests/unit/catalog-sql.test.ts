import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CATALOG_SQL } from "../supabase/helpers/catalog-sql";

/**
 * The live permission test's catalog query, verified OFFLINE: on PGlite with every migration and
 * Supabase-like default privileges it must report no problems — and it must report each kind of
 * problem once a permission is deliberately broken. No network, no live database.
 */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean,
      file_size_limit bigint, allowed_mime_types text[]);
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  for (const file of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
}, 60_000);
afterAll(() => db?.close());

const problems = async () => {
  const { rows } = await db.query<{ marker: string; problems: string }>(CATALOG_SQL);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.marker).toBe("phase0-catalog");
  return rows[0]!.problems;
};

/** Applies a deliberate break, checks the report, then restores the exact migration state. */
async function broken(breakSql: string, restoreSql: string) {
  await db.exec(breakSql);
  try {
    return await problems();
  } finally {
    await db.exec(restoreSql);
  }
}

describe("CATALOG_SQL (live permission checks), verified on PGlite", () => {
  it("reports no problems for the migrations as written", async () => {
    expect(await problems()).toBe("");
  });

  it("detects RLS turned off", async () => {
    expect(
      await broken(
        "alter table public.cms_rate_limits disable row level security",
        "alter table public.cms_rate_limits enable row level security",
      ),
    ).toContain("rls off");
  });

  it("detects a policy", async () => {
    expect(
      await broken(
        "create policy p on public.cms_rate_limits for select using (true)",
        "drop policy p on public.cms_rate_limits",
      ),
    ).toContain("policy p");
  });

  it("detects a client table grant", async () => {
    const report = await broken(
      "grant select on public.cms_rate_limits to anon",
      "revoke select on public.cms_rate_limits from anon",
    );
    expect(report).toContain("table grant anon SELECT");
    expect(report).toContain("anon has table access");
  });

  it("detects TRUNCATE granted to service_role", async () => {
    expect(
      await broken(
        "grant truncate on public.cms_rate_limits to service_role",
        "revoke truncate on public.cms_rate_limits from service_role",
      ),
    ).toContain("table grant service_role TRUNCATE");
  });

  it("detects EXECUTE for PUBLIC / anon and a missing service_role grant", async () => {
    const report = await broken(
      `grant execute on function public.cms_purge_rate_limits(integer) to public;
       revoke execute on function public.cms_rate_limit_status(text, text, text, integer) from service_role;`,
      `revoke execute on function public.cms_purge_rate_limits(integer) from public;
       grant execute on function public.cms_rate_limit_status(text, text, text, integer) to service_role;`,
    );
    expect(report).toContain("cms_purge_rate_limits executable by PUBLIC");
    expect(report).toContain("cms_purge_rate_limits executable by anon");
    expect(report).toContain("cms_rate_limit_status not executable by service_role");
  });

  it("detects SECURITY DEFINER and an unpinned search_path", async () => {
    const report = await broken(
      `alter function public.cms_rate_limit_clear(text, text) security definer;
       alter function public.cms_count_expired_rate_limits() reset search_path;`,
      `alter function public.cms_rate_limit_clear(text, text) security invoker;
       alter function public.cms_count_expired_rate_limits() set search_path = '';`,
    );
    expect(report).toContain("cms_rate_limit_clear is SECURITY DEFINER");
    expect(report).toContain("cms_count_expired_rate_limits search_path not empty");
  });

  it("is back to no problems after every restore", async () => {
    expect(await problems()).toBe("");
  });
});
