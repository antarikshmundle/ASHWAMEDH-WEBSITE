import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Help Desk migration on a real PostgreSQL (PGlite), after every earlier one. */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const MIGRATION = "20261214120000_cms_help_desk.sql";
let db: PGlite;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ref = (n: number) => `HD-${String(n).padStart(8, "0")}`;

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
const request = (n: number, over: Record<string, unknown> = {}) => {
  const row: Record<string, unknown> = {
    id: uuid(n),
    reference: ref(n),
    category: "registration",
    name: "Asha Patil",
    contact_email: "asha@example.com",
    message: "How do I register for the hackathon?",
    consent_version: "v1",
    consented_at: "2026-12-10T05:00:00Z",
    ...over,
  };
  const cols = Object.keys(row);
  return fails(
    `insert into public.help_requests (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})`,
    Object.values(row),
  );
};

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
  await db.exec("insert into public.events_content (event_slug) values ('zero-code')");
}, 60_000);
afterAll(() => db?.close());

describe("help desk schema", () => {
  it("settings: one row, form OFF by default", async () => {
    expect(await rows("select id, accepting_requests from public.help_desk_settings")).toEqual([
      { id: 1, accepting_requests: false },
    ]);
    expect(await fails("insert into public.help_desk_settings (id) values (2)")).toMatch(/check/);
  });

  it("a valid request is stored as new, open, with its consent", async () => {
    expect(await request(1)).toBe("");
    const [row] = await rows<Record<string, unknown>>(
      "select status, closed_at, response, event_slug, consent_version from public.help_requests where id = $1",
      [uuid(1)],
    );
    expect(row).toEqual({
      status: "new",
      closed_at: null,
      response: null,
      event_slug: null,
      consent_version: "v1",
    });
  });

  it("contact: an e-mail address or a phone number is required; both are checked", async () => {
    expect(await request(2, { contact_email: null })).toMatch(/help_requests_contact/);
    expect(await request(3, { contact_email: null, contact_phone: "+91 98765 43210" })).toBe("");
    for (const bad of ["no-at-sign", "a@b", "a b@example.com", `${"x".repeat(250)}@example.com`])
      expect(await request(4, { contact_email: bad }), bad).toMatch(/check/);
    for (const bad of ["12", "phone", "+91-98765-43210-12345", "98765 43210 ext 5"])
      expect(await request(5, { contact_email: null, contact_phone: bad }), bad).toMatch(/check/);
  });

  it("text rules: trimmed name ≤ 100, message 10 – 2000, response ≤ 2000, known category", async () => {
    expect(await request(6, { name: " Asha" })).toMatch(/check/);
    expect(await request(6, { name: "x".repeat(101) })).toMatch(/check/);
    expect(await request(6, { message: "short" })).toMatch(/check/);
    expect(await request(6, { message: "x".repeat(2001) })).toMatch(/check/);
    expect(await request(6, { response: "" })).toMatch(/check/);
    expect(await request(6, { category: "lost-and-found" })).toMatch(/check/);
    expect(await request(6, { status: "deleted" })).toMatch(/check/);
    expect(await request(6, { consent_version: "" })).toMatch(/check/);
    expect(await request(6, { consented_at: null })).toMatch(/null/);
  });

  it("reference: HD- plus 8 Crockford characters, unique", async () => {
    for (const bad of ["HD-1234567", "HD-ABCDEFGI", "hd-12345678", "XX-12345678", "HD-ABCDEFGL"])
      expect(await request(7, { reference: bad }), bad).toMatch(/check/);
    expect(await request(7, { reference: ref(1) })).toMatch(/unique|duplicate/);
    expect(await request(7, { reference: "HD-7K2M9QXA" })).toBe("");
  });

  it("event: an existing event or none; an unknown slug is refused", async () => {
    expect(await request(8, { event_slug: "zero-code" })).toBe("");
    expect(await request(9, { event_slug: "made-up-event" })).toMatch(/foreign key/);
  });

  it("closed_at follows the status (set on closing, kept between closed states, cleared on reopening)", async () => {
    const closedAt = async () =>
      (
        await rows<{ c: string | null }>(
          "select closed_at::text as c from public.help_requests where id = $1",
          [uuid(1)],
        )
      )[0]!.c;
    await db.query("update public.help_requests set status = 'in-progress' where id = $1", [
      uuid(1),
    ]);
    expect(await closedAt()).toBeNull();
    await db.query("update public.help_requests set status = 'resolved' where id = $1", [uuid(1)]);
    const first = await closedAt();
    expect(first).not.toBeNull();
    await db.query(
      "update public.help_requests set status = 'closed', closed_at = '2000-01-01' where id = $1",
      [uuid(1)],
    );
    expect(await closedAt()).toBe(first);
    await db.query("update public.help_requests set status = 'new' where id = $1", [uuid(1)]);
    expect(await closedAt()).toBeNull();
    // A client cannot backdate a closure on insert either.
    expect(await request(10, { status: "closed", closed_at: "2000-01-01" })).toBe("");
    const [row] = await rows<{ recent: boolean }>(
      "select closed_at > now() - interval '1 minute' as recent from public.help_requests where id = $1",
      [uuid(10)],
    );
    expect(row?.recent).toBe(true);
  });

  it("updated_at moves on every change (the admin's version)", async () => {
    await db.query("update public.help_requests set updated_at = '2000-01-01' where id = $1", [
      uuid(3),
    ]);
    await db.query("update public.help_requests set response = 'Called back' where id = $1", [
      uuid(3),
    ]);
    const [row] = await rows<{ moved: boolean }>(
      "select updated_at > '2001-01-01' as moved from public.help_requests where id = $1",
      [uuid(3)],
    );
    expect(row?.moved).toBe(true);
  });

  it("retention: only requests closed more than 90 days ago are counted and purged, in bounded batches", async () => {
    await db.exec("alter table public.help_requests disable trigger help_requests_closed_at");
    for (const [n, days] of [
      [20, 91],
      [21, 120],
      [22, 400],
      [23, 89],
    ] as const)
      expect(
        await request(n, {
          status: "closed",
          closed_at: new Date(Date.now() - days * 864e5).toISOString(),
        }),
      ).toBe("");
    await db.exec("alter table public.help_requests enable trigger help_requests_closed_at");
    const count = async () =>
      (await rows<{ n: number }>("select public.cms_count_expired_help_requests() as n"))[0]!.n;
    expect(await count()).toBe(3);
    expect(await fails("select public.cms_purge_help_requests(0)")).toMatch(/cms_invalid_payload/);
    expect(await fails("select public.cms_purge_help_requests(10001)")).toMatch(
      /cms_invalid_payload/,
    );
    expect((await rows<{ n: number }>("select public.cms_purge_help_requests(2) as n"))[0]!.n).toBe(
      2,
    );
    // Oldest closure first.
    expect(
      await rows("select id from public.help_requests where id in ($1, $2, $3) order by id", [
        uuid(20),
        uuid(21),
        uuid(22),
      ]),
    ).toEqual([{ id: uuid(20) }]);
    expect(
      (await rows<{ n: number }>("select public.cms_purge_help_requests(100) as n"))[0]!.n,
    ).toBe(1);
    expect(await count()).toBe(0);
    // Open and recently closed requests are untouched.
    expect(
      await rows("select id from public.help_requests where id in ($1, $2)", [uuid(1), uuid(23)]),
    ).toHaveLength(2);
  });

  it("access: RLS on, no policies; anon / authenticated get nothing; service role exactly what it needs", async () => {
    const tables = await rows<{ t: string; rls: boolean }>(
      "select relname as t, relrowsecurity as rls from pg_class where relname in ('help_requests', 'help_desk_settings') order by 1",
    );
    expect(tables).toEqual([
      { t: "help_desk_settings", rls: true },
      { t: "help_requests", rls: true },
    ]);
    expect(
      await rows(
        "select count(*)::int as n from pg_policies where tablename in ('help_requests', 'help_desk_settings')",
      ),
    ).toEqual([{ n: 0 }]);
    const grants = await rows<{ g: string }>(`
      select table_name || ':' || grantee || ':' || privilege_type as g
        from information_schema.role_table_grants
       where table_name in ('help_requests', 'help_desk_settings')
         and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
       order by 1`);
    expect(grants.map((r) => r.g)).toEqual([
      "help_desk_settings:service_role:SELECT",
      "help_desk_settings:service_role:UPDATE",
      "help_requests:service_role:DELETE",
      "help_requests:service_role:INSERT",
      "help_requests:service_role:SELECT",
      "help_requests:service_role:UPDATE",
    ]);
    for (const role of ["anon", "authenticated"])
      for (const fn of [
        "public.cms_count_expired_help_requests()",
        "public.cms_purge_help_requests(integer)",
        "public.cms_help_request_closed_at()",
      ])
        expect(
          (
            await rows<{ ok: boolean }>(
              `select has_function_privilege('${role}', '${fn}', 'execute') as ok`,
            )
          )[0]!.ok,
          `${role} ${fn}`,
        ).toBe(false);
    for (const fn of [
      "public.cms_count_expired_help_requests()",
      "public.cms_purge_help_requests(integer)",
    ])
      expect(
        (
          await rows<{ ok: boolean }>(
            `select has_function_privilege('service_role', '${fn}', 'execute') as ok`,
          )
        )[0]!.ok,
      ).toBe(true);
  });

  it("stores no IP address or other tracking column", async () => {
    const columns = await rows<{ c: string }>(
      "select column_name as c from information_schema.columns where table_name = 'help_requests' order by ordinal_position",
    );
    expect(columns.map((c) => c.c)).toEqual([
      "id",
      "reference",
      "category",
      "name",
      "contact_email",
      "contact_phone",
      "event_slug",
      "message",
      "status",
      "response",
      "consent_version",
      "consented_at",
      "created_at",
      "updated_at",
      "closed_at",
    ]);
  });
});
