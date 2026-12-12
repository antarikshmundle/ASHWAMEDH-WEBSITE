import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verifiedNationalHelplines } from "@/data/emergency";
import { CATEGORIES } from "@/lib/emergency";

/** Emergency Contacts migration on a real PostgreSQL (PGlite), after every earlier one. */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const MIGRATION = "20261212120000_cms_emergency_contacts.sql";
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
const contact = (n: number, over: object = {}) => {
  const row: Record<string, unknown> = {
    id: uuid(n),
    contact_type: "festival",
    category: "help-desk",
    name: `Desk ${n}`,
    phone: "0712 2222 333",
    source_kind: "owner-confirmed",
    source_reference: "Organising committee notice",
    source_date: "2026-12-01",
    ...over,
  };
  const cols = Object.keys(row);
  return fails(
    `insert into public.emergency_contacts (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})`,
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
}, 60_000);
afterAll(() => db?.close());

describe("seed", () => {
  it("only the verified national helplines, enabled, each with its official source — the same as src/data", async () => {
    const seeded = await rows<Record<string, unknown>>(
      `select contact_type, category, name, phone, description, designation, is_enabled, sort_order,
              source_kind, source_reference, source_date::text as source_date
         from public.emergency_contacts order by sort_order`,
    );
    expect(seeded).toHaveLength(verifiedNationalHelplines.length);
    seeded.forEach((row, i) => {
      const h = verifiedNationalHelplines[i]!;
      expect(row).toMatchObject({
        contact_type: "national",
        category: h.category,
        name: h.name,
        phone: h.phone,
        description: h.description,
        designation: null,
        is_enabled: true,
        sort_order: i,
        source_date: "2026-12-09",
      });
      expect(row.source_reference).toContain(h.sourceUrl);
      expect(["official-pdf", "official-website"]).toContain(row.source_kind);
    });
    expect(seeded.map((r) => r.phone)).toEqual(["112", "100", "101", "102", "108"]);
    expect(
      await rows("select 1 from public.emergency_contacts where contact_type = 'festival'"),
    ).toEqual([]);
    expect(await rows("select id, is_visible from public.emergency_settings")).toEqual([
      { id: 1, is_visible: true },
    ]);
  });
});

describe("constraints", () => {
  it("categories must match the type (the same lists as src/lib/emergency.ts)", async () => {
    for (const type of ["festival", "national"] as const) {
      const allowed = CATEGORIES[type].map((c) => c.value);
      for (const [i, category] of allowed.entries())
        expect(
          await contact(100 + i + (type === "national" ? 50 : 0), { contact_type: type, category }),
        ).toBe("");
    }
    expect(await contact(200, { contact_type: "festival", category: "police" })).toMatch(
      /category_matches_type/,
    );
    expect(await contact(201, { contact_type: "national", category: "help-desk" })).toMatch(
      /category_matches_type/,
    );
    expect(await contact(202, { contact_type: "state" })).toMatch(/check constraint/);
    await db.exec("delete from public.emergency_contacts where id::text like '00000000-%'");
  });

  it("phone numbers: short codes and full numbers; nothing else", async () => {
    for (const [n, phone] of [
      [300, "112"],
      [301, "+91 712 222 2333"],
      [302, "(0712) 222-2333"],
      [303, "1800 11 4000"],
    ] as const)
      expect(await contact(n, { phone })).toBe("");
    for (const [n, phone] of [
      [310, "12"],
      [311, "+91 112"],
      [312, "call 112"],
      [313, "112 ext"],
      [314, "javascript:alert(1)"],
      [315, "1234567890123456"],
      [316, "1".repeat(10) + " ".repeat(21) + "1"],
      [317, ""],
    ] as const)
      expect(await contact(n, { phone })).toMatch(/check constraint/);
    await db.exec("delete from public.emergency_contacts where contact_type = 'festival'");
  });

  it("name, source and description are required / bounded; new contacts start disabled", async () => {
    expect(await contact(400, { name: " " })).toMatch(/check constraint/);
    expect(await contact(401, { source_reference: "" })).toMatch(/check constraint/);
    expect(await contact(402, { source_kind: "rumour" })).toMatch(/check constraint/);
    expect(await contact(403, { description: "x".repeat(301) })).toMatch(/check constraint/);
    expect(await contact(404, { designation: " " })).toMatch(/check constraint/);
    expect(await contact(405, { sort_order: -1 })).toMatch(/check constraint/);
    expect(await contact(406)).toBe("");
    expect(
      await rows("select is_enabled from public.emergency_contacts where id = $1", [uuid(406)]),
    ).toEqual([{ is_enabled: false }]);
    expect(await fails("insert into public.emergency_settings (id) values (2)")).toMatch(
      /check constraint/,
    );
  });

  it("updated_at moves on every change (the admin's version check)", async () => {
    const before = (
      await rows<{ v: string }>(
        "select updated_at::text as v from public.emergency_contacts where id = $1",
        [uuid(406)],
      )
    )[0]!.v;
    await new Promise((r) => setTimeout(r, 5));
    await db.query("update public.emergency_contacts set is_enabled = true where id = $1", [
      uuid(406),
    ]);
    const after = (
      await rows<{ v: string }>(
        "select updated_at::text as v from public.emergency_contacts where id = $1",
        [uuid(406)],
      )
    )[0]!.v;
    expect(after).not.toBe(before);
    await db.exec("delete from public.emergency_contacts where contact_type = 'festival'");
  });
});

describe("cms_reorder_emergency_contacts", () => {
  const ids = async (type: string) =>
    (
      await rows<{ id: string }>(
        "select id::text as id from public.emergency_contacts where contact_type = $1 order by sort_order, created_at",
        [type],
      )
    ).map((r) => r.id);
  const reorder = (type: string, list: string[]) =>
    fails("select public.cms_reorder_emergency_contacts($1, $2::uuid[])", [type, list]);

  it("sets the whole order of one type; the other type is untouched", async () => {
    await contact(500);
    await contact(501);
    const national = await ids("national");
    const reversed = [...national].reverse();
    expect(await reorder("national", reversed)).toBe("");
    expect(await ids("national")).toEqual(reversed);
    expect(await ids("festival")).toEqual([uuid(500), uuid(501)]);
    expect(await reorder("national", national)).toBe("");
  });

  it("rejects partial, duplicated or foreign lists", async () => {
    const national = await ids("national");
    expect(await reorder("national", national.slice(1))).toMatch(/cms_invalid_order/);
    expect(await reorder("national", [...national.slice(1), national[1]!])).toMatch(
      /cms_invalid_order/,
    );
    expect(await reorder("national", [...national.slice(1), uuid(500)])).toMatch(
      /cms_invalid_order/,
    );
    expect(await reorder("festival", [uuid(501)])).toMatch(/cms_invalid_order/);
    expect(await ids("national")).toEqual(national);
  });
});

describe("access", () => {
  it("RLS on, no policies, nothing for anon / authenticated; the function is service-role only", async () => {
    expect(
      await rows(
        `select relname, relrowsecurity from pg_class
          where relname in ('emergency_contacts', 'emergency_settings') order by relname`,
      ),
    ).toEqual([
      { relname: "emergency_contacts", relrowsecurity: true },
      { relname: "emergency_settings", relrowsecurity: true },
    ]);
    expect(
      await rows(
        "select 1 from pg_policies where tablename in ('emergency_contacts', 'emergency_settings')",
      ),
    ).toEqual([]);
    for (const role of ["anon", "authenticated"])
      for (const table of ["emergency_contacts", "emergency_settings"])
        for (const privilege of ["select", "insert", "update", "delete"])
          expect(
            (
              await rows<{ ok: boolean }>("select has_table_privilege($1, $2, $3) as ok", [
                role,
                `public.${table}`,
                privilege,
              ])
            )[0]!.ok,
          ).toBe(false);
    const fn = "public.cms_reorder_emergency_contacts(text, uuid[])";
    for (const [role, ok] of [
      ["anon", false],
      ["authenticated", false],
      ["service_role", true],
    ] as const)
      expect(
        (
          await rows<{ ok: boolean }>("select has_function_privilege($1, $2, 'execute') as ok", [
            role,
            fn,
          ])
        )[0]!.ok,
      ).toBe(ok);
    expect(
      await rows(
        `select prosecdef, proconfig from pg_proc where proname = 'cms_reorder_emergency_contacts'`,
      ),
    ).toEqual([{ prosecdef: false, proconfig: ['search_path=""'] }]);
  });
});
