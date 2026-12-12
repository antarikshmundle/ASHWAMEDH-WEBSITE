import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Exact permission model of cms_rate_limits (Phase 0). Supabase-like setup: the default
 * privileges grant everything to anon / authenticated / service_role, so the migration must take
 * them back explicitly. Checked from the catalog AND by actually calling as each role.
 */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
let db: PGlite;

const FUNCTIONS = [
  "public.cms_rate_limit_hit(text, text, text, integer, integer)",
  "public.cms_public_write_hit(text, text, integer, integer, integer)",
  "public.cms_rate_limit_status(text, text, text, integer)",
  "public.cms_rate_limit_clear(text, text)",
  "public.cms_count_expired_rate_limits()",
  "public.cms_purge_rate_limits(integer)",
] as const;
const CALLS = [
  `select public.cms_rate_limit_hit('perm', 'ip', '${"c".repeat(64)}', 5, 600)`,
  `select public.cms_public_write_hit('perm', '${"c".repeat(64)}', 5, 200, 600)`,
  `select public.cms_rate_limit_status('perm', 'ip', '${"c".repeat(64)}', 600)`,
  `select public.cms_rate_limit_clear('perm', '${"c".repeat(64)}')`,
  "select public.cms_count_expired_rate_limits()",
  "select public.cms_purge_rate_limits(10)",
];

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create role nobody;
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean,
      file_size_limit bigint, allowed_mime_types text[]);
    grant usage on schema public to anon, authenticated, service_role, nobody;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  for (const file of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
}, 60_000);
afterAll(() => db?.close());

async function asRole(role: string, sql: string): Promise<string> {
  try {
    await db.exec(`set role ${role}`);
    await db.query(sql);
    return "ok";
  } catch (error) {
    return (error as Error).message;
  } finally {
    await db.exec("reset role");
  }
}

describe("cms_rate_limits — exact permissions", () => {
  it("table ACL: nothing for PUBLIC / anon / authenticated; service_role exactly S/I/U/D", async () => {
    const { rows } = await db.query<{ grantee: string; privilege: string }>(`
      select case a.grantee when 0 then 'PUBLIC' else a.grantee::regrole::text end as grantee,
             a.privilege_type as privilege
        from pg_class c, aclexplode(c.relacl) a
       where c.oid = 'public.cms_rate_limits'::regclass
         and a.grantee <> c.relowner
       order by 1, 2`);
    expect(rows).toEqual([
      { grantee: "service_role", privilege: "DELETE" },
      { grantee: "service_role", privilege: "INSERT" },
      { grantee: "service_role", privilege: "SELECT" },
      { grantee: "service_role", privilege: "UPDATE" },
    ]);
  });

  it("RLS on, no policies", async () => {
    const { rows } = await db.query<{ rls: boolean; policies: number }>(`
      select c.relrowsecurity as rls,
             (select count(*)::int from pg_policies p
               where p.schemaname = 'public' and p.tablename = 'cms_rate_limits') as policies
        from pg_class c where c.oid = 'public.cms_rate_limits'::regclass`);
    expect(rows).toEqual([{ rls: true, policies: 0 }]);
  });

  it("exactly six functions, SECURITY INVOKER with an empty search_path, service_role only", async () => {
    const { rows } = await db.query<{ sig: string }>(`
      select oid::regprocedure::text as sig from pg_proc
       where pronamespace = 'public'::regnamespace
         and (proname like 'cms\\_%rate\\_limit%' or proname = 'cms_public_write_hit')
       order by 1`);
    const bare = (sig: string) => sig.replace(/^public\./, "").replace(/, /g, ",");
    expect(rows.map((r) => bare(r.sig)).sort()).toEqual(FUNCTIONS.map(bare).sort());
    for (const sig of FUNCTIONS) {
      const {
        rows: [fn],
      } = await db.query<{
        definer: boolean;
        config: string[] | null;
        publicAcl: boolean;
        anon: boolean;
        authenticated: boolean;
        nobody: boolean;
        service: boolean;
      }>(
        `select p.prosecdef as definer, p.proconfig as config,
                exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0) as "publicAcl",
                has_function_privilege('anon', p.oid, 'execute') as anon,
                has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
                has_function_privilege('nobody', p.oid, 'execute') as nobody,
                has_function_privilege('service_role', p.oid, 'execute') as service
           from pg_proc p where p.oid = '${sig}'::regprocedure`,
      );
      expect(fn, sig).toEqual({
        definer: false,
        config: ['search_path=""'],
        publicAcl: false,
        anon: false,
        authenticated: false,
        nobody: false,
        service: true,
      });
    }
  });

  it("service_role can call all six; anon / authenticated / a role without grants cannot", async () => {
    for (const call of CALLS) expect(await asRole("service_role", call), call).toBe("ok");
    for (const role of ["anon", "authenticated", "nobody"])
      for (const call of CALLS)
        expect(await asRole(role, call), `${role}: ${call}`).toMatch(/permission denied/);
  });

  it("anon / authenticated cannot touch the table directly", async () => {
    for (const role of ["anon", "authenticated"])
      for (const sql of [
        "select * from public.cms_rate_limits",
        `insert into public.cms_rate_limits values ('x', 'global', 'global', now(), 60, 1, now())`,
        "delete from public.cms_rate_limits",
      ])
        expect(await asRole(role, sql), `${role}: ${sql}`).toMatch(/permission denied/);
    expect(await asRole("service_role", "truncate public.cms_rate_limits")).toMatch(
      /permission denied/,
    );
  });
});
