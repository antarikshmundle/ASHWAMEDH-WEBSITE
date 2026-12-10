import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CERTIFICATE_CODE_PATTERN, newCertificateCode } from "@/lib/certificates";

/** Certificates migration on a real PostgreSQL (PGlite), after every earlier one. */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const MIGRATION = "20261216120000_cms_certificates.sql";
let db: PGlite;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const code = (n: number) => `ASH-0000-0000-0000-${String(n).padStart(4, "0")}`;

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
const create = (n: number, over: Record<string, unknown> = {}) => {
  const row: Record<string, unknown> = {
    id: uuid(n),
    certificate_code: code(n),
    participant_name: "Asha Patil",
    certificate_type: "participation",
    event_slug: "zero-code",
    issue_date: "2026-12-01",
    source_kind: "official-pdf",
    source_reference: "Hackathon participant list",
    source_date: "2026-12-01",
    ...over,
  };
  const cols = Object.keys(row);
  return fails(
    `insert into public.certificates (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})`,
    Object.values(row),
  );
};
const update = (n: number, set: string) =>
  fails(`update public.certificates set ${set} where id = $1`, [uuid(n)]);
const one = async (n: number) =>
  (
    await rows<Record<string, unknown>>(
      "select status, issued_at is not null as issued, revoked_at is not null as revoked, issued_at::text as issued_at from public.certificates where id = $1",
      [uuid(n)],
    )
  )[0];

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

describe("certificates schema", () => {
  it("settings: one row, verification OFF by default", async () => {
    expect(await rows("select id, verification_enabled from public.certificate_settings")).toEqual([
      { id: 1, verification_enabled: false },
    ]);
  });

  it("a new record is a draft with no issue / revocation time, even if the client says otherwise", async () => {
    expect(await create(1, { issued_at: "2026-01-01", revoked_at: "2026-01-01" })).toBe("");
    expect(await one(1)).toMatchObject({ status: "draft", issued: false, revoked: false });
    expect(await create(2, { status: "issued" })).toMatch(/cms_certificate_invalid_transition/);
  });

  it("IDs: the random format only, unique; generated IDs always match the database's pattern", async () => {
    for (const bad of [
      "ASH-0000-0000-0000-000",
      "ash-0000-0000-0000-0001",
      "ASH-0000-0000-0000-000I",
      "ASH-0000-0000-0000-000U",
      "ASH000000000000001",
      "1",
    ])
      expect(await create(3, { certificate_code: bad }), bad).toMatch(/check/);
    expect(await create(3, { certificate_code: code(1) })).toMatch(/unique|duplicate/);
    for (let i = 0; i < 50; i++) {
      const generated = newCertificateCode();
      expect(generated).toMatch(CERTIFICATE_CODE_PATTERN);
      expect(await create(100 + i, { certificate_code: generated })).toBe("");
    }
  });

  it("required details: trimmed name ≤ 120, known type, event for event certificates, source", async () => {
    expect(await create(4, { participant_name: " Asha" })).toMatch(/check/);
    expect(await create(4, { participant_name: "x".repeat(121) })).toMatch(/check/);
    expect(await create(4, { certificate_type: "best-coder" })).toMatch(/check/);
    expect(await create(4, { event_slug: null })).toMatch(/certificates_event/);
    expect(await create(4, { event_slug: "made-up" })).toMatch(/foreign key/);
    expect(await create(4, { source_kind: "rumour" })).toMatch(/check/);
    expect(await create(4, { source_reference: "" })).toMatch(/check/);
    expect(await create(4, { issue_date: null })).toMatch(/null/);
    expect(await create(4, { admin_note: "" })).toMatch(/check/);
    expect(await create(4, { certificate_type: "volunteer", event_slug: null })).toBe("");
  });

  it("lifecycle: draft → issued → revoked only; times set by the database", async () => {
    expect(await update(1, "participant_name = 'Asha R. Patil'")).toBe(""); // drafts can be edited
    expect(await update(1, "status = 'revoked'")).toMatch(/cms_certificate_invalid_transition/);
    expect(await update(1, "status = 'issued', issued_at = '2000-01-01'")).toBe("");
    const issued = await one(1);
    expect(issued).toMatchObject({ status: "issued", issued: true, revoked: false });
    expect(String(issued!.issued_at)).not.toMatch(/^2000/);
    expect(await update(1, "status = 'draft'")).toMatch(/cms_certificate_invalid_transition/);
    expect(await update(1, "status = 'revoked'")).toBe("");
    expect(await one(1)).toMatchObject({ status: "revoked", revoked: true });
    expect(await update(1, "status = 'issued'")).toMatch(/cms_certificate_invalid_transition/);
    // The database keeps its own times: clearing revoked_at is silently restored.
    expect(await update(1, "revoked_at = null")).toBe("");
    expect(await one(1)).toMatchObject({ status: "revoked", revoked: true });
  });

  it("an issued or revoked certificate cannot be changed — only its note", async () => {
    expect(await create(5)).toBe("");
    expect(await update(5, "status = 'issued'")).toBe("");
    for (const set of [
      "participant_name = 'Someone Else'",
      "certificate_type = 'first-place'",
      "event_slug = 'extempore'",
      "issue_date = '2026-11-01'",
      "source_reference = 'Other list'",
      "certificate_code = 'ASH-0000-0000-0000-9999'",
      "created_at = now()",
    ])
      expect(await update(5, set), set).toMatch(/cms_certificate_immutable/);
    expect(await update(5, "admin_note = 'Printed and handed over'")).toBe("");
    expect(await update(4, "certificate_code = 'ASH-0000-0000-0000-9998'")).toMatch(
      /cms_certificate_immutable/,
    ); // even for drafts
  });

  it("only drafts can be deleted; an event with certificates cannot be removed", async () => {
    expect(await fails("delete from public.certificates where id = $1", [uuid(5)])).toMatch(
      /cms_certificate_not_deletable/,
    );
    expect(await fails("delete from public.certificates where id = $1", [uuid(1)])).toMatch(
      /cms_certificate_not_deletable/,
    );
    expect(await create(6)).toBe("");
    expect(await fails("delete from public.certificates where id = $1", [uuid(6)])).toBe("");
    expect(await fails("delete from public.events_content where event_slug = 'zero-code'")).toMatch(
      /foreign key/,
    );
  });

  it("updated_at moves on every change (the admin's version)", async () => {
    await update(5, "updated_at = '2000-01-01'");
    await update(5, "admin_note = 'seen'");
    const [row] = await rows<{ moved: boolean }>(
      "select updated_at > '2001-01-01' as moved from public.certificates where id = $1",
      [uuid(5)],
    );
    expect(row?.moved).toBe(true);
  });

  it("access: RLS on, no policies; anon / authenticated get nothing; service role exactly what it needs", async () => {
    expect(
      await rows(
        "select relname as t, relrowsecurity as rls from pg_class where relname in ('certificates', 'certificate_settings') order by 1",
      ),
    ).toEqual([
      { t: "certificate_settings", rls: true },
      { t: "certificates", rls: true },
    ]);
    expect(
      await rows(
        "select count(*)::int as n from pg_policies where tablename in ('certificates', 'certificate_settings')",
      ),
    ).toEqual([{ n: 0 }]);
    const grants = await rows<{ g: string }>(`
      select table_name || ':' || grantee || ':' || privilege_type as g
        from information_schema.role_table_grants
       where table_name in ('certificates', 'certificate_settings')
         and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
       order by 1`);
    expect(grants.map((r) => r.g)).toEqual([
      "certificate_settings:service_role:SELECT",
      "certificate_settings:service_role:UPDATE",
      "certificates:service_role:DELETE",
      "certificates:service_role:INSERT",
      "certificates:service_role:SELECT",
      "certificates:service_role:UPDATE",
    ]);
    for (const role of ["anon", "authenticated"])
      for (const fn of ["public.cms_certificate_guard()", "public.cms_certificate_delete_guard()"])
        expect(
          (
            await rows<{ ok: boolean }>(
              `select has_function_privilege('${role}', '${fn}', 'execute') as ok`,
            )
          )[0]!.ok,
        ).toBe(false);
  });

  it("stores no contact details and no files", async () => {
    const columns = await rows<{ c: string }>(
      "select column_name as c from information_schema.columns where table_name = 'certificates'",
    );
    expect(
      columns.map((c) => c.c).filter((c) => /mail|phone|contact|file|path|url/.test(c)),
    ).toEqual([]);
    expect(await rows("select id from storage.buckets order by id")).toEqual([
      { id: "ashwamedh-documents" },
      { id: "ashwamedh-images" },
      { id: "ashwamedh-staging" },
    ]);
  });
});
