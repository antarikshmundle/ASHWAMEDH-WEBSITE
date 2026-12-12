import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Lost & Found migration on a real PostgreSQL (PGlite), after every earlier one. */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const MIGRATION = "20261217120000_cms_lost_found.sql";
let db: PGlite;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ref = (prefix: string, n: number) => `${prefix}-${String(n).padStart(8, "0")}`;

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
const item = (n: number, over: Record<string, unknown> = {}) =>
  insert("lost_found_items", {
    id: uuid(n),
    reference: ref("LF", n),
    report_type: "found",
    category: "bags-wallets",
    item_date: "2026-12-01",
    title: "Black wallet",
    location: "Second row of the main auditorium, seat C12",
    description: "Black leather wallet with a college ID inside.",
    reporter_name: "Asha Patil",
    contact_email: "asha@example.com",
    consent_version: "v1",
    consented_at: "2026-12-10T05:00:00Z",
    ...over,
  });
const claim = (n: number, itemN: number, over: Record<string, unknown> = {}) =>
  insert("lost_found_claims", {
    id: uuid(100 + n),
    item_id: uuid(itemN),
    reference: ref("LC", n),
    claimant_name: "Dev Rao",
    contact_phone: "+91 98765 43210",
    message: "Brown card holder inside, my initials DR on the strap.",
    consent_version: "v1",
    consented_at: "2026-12-10T06:00:00Z",
    ...over,
  });
const approve = (n: number) =>
  fails(
    `update public.lost_found_items set moderation = 'approved', public_title = 'Wallet',
       public_location = 'Main auditorium' where id = $1`,
    [uuid(n)],
  );
const setItem = (n: number, set: string) =>
  fails(`update public.lost_found_items set ${set} where id = $1`, [uuid(n)]);
const setClaim = (n: number, set: string) =>
  fails(`update public.lost_found_claims set ${set} where id = $1`, [uuid(100 + n)]);
const itemRow = async (n: number) =>
  (
    await rows<Record<string, unknown>>(
      `select moderation, status, public_title, approved_at is not null as approved, admin_note
         from public.lost_found_items where id = $1`,
      [uuid(n)],
    )
  )[0];
const history = async (n: number) =>
  (
    await rows<{ change: string; from_value: string | null; to_value: string | null }>(
      `select change, from_value, to_value from public.lost_found_history where item_id = $1
        order by changed_at, change`,
      [uuid(n)],
    )
  ).map((h) => [h.change, h.from_value, h.to_value].filter(Boolean).join(":"));

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    grant usage on schema public to service_role;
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

describe("lost & found schema", () => {
  it("settings: one row, submissions OFF by default", async () => {
    expect(await rows("select id, accepting_submissions from public.lost_found_settings")).toEqual([
      { id: 1, accepting_submissions: false },
    ]);
    expect(await fails("insert into public.lost_found_settings (id) values (2)")).toMatch(/check/);
  });

  it("a new report is pending, open and has no public text — whatever the insert says", async () => {
    expect(
      await item(1, {
        moderation: "approved",
        status: "returned",
        public_title: "Sneaky",
        public_location: "Somewhere",
        admin_note: "x",
      }),
    ).toBe("");
    expect(await itemRow(1)).toEqual({
      moderation: "pending",
      status: "open",
      public_title: null,
      approved: false,
      admin_note: null,
    });
    expect(await history(1)).toEqual(["reported:found"]);
  });

  it("refuses bad input: references, types, categories, lengths, no contact, future dates", async () => {
    expect(await item(2, { reference: "LF-1" })).toMatch(/check/);
    expect(await item(2, { report_type: "stolen" })).toMatch(/check/);
    expect(await item(2, { category: "pets" })).toMatch(/check/);
    expect(await item(2, { title: "ab" })).toMatch(/check/);
    expect(await item(2, { description: "short" })).toMatch(/check/);
    expect(await item(2, { contact_email: null })).toMatch(/lost_found_items_contact/);
    expect(await item(2, { contact_email: "nope" })).toMatch(/check/);
    expect(await item(2, { item_date: "2099-01-01" })).toMatch(/cms_invalid_payload/);
    expect(await item(2, { reference: ref("LF", 1) })).toMatch(/duplicate|unique/);
  });

  it("the reporter's words and contact details can never change", async () => {
    for (const set of [
      "title = 'Red wallet'",
      "location = 'Hall B'",
      "description = 'Something else entirely.'",
      "reporter_name = 'X'",
      "contact_email = 'x@example.com'",
      "contact_phone = '+91 90000 00000'",
      "report_type = 'lost'",
      "reference = 'LF-ZZZZZZZZ'",
      "consented_at = now()",
    ])
      expect(await setItem(1, set), set).toMatch(/cms_lost_found_immutable/);
  });

  it("approval needs a public title and location; approved_at is the database's", async () => {
    expect(await setItem(1, "moderation = 'approved'")).toMatch(/lost_found_items_public/);
    expect(await approve(1)).toBe("");
    const { at } = (
      await rows<{ at: string }>(
        "select approved_at::text as at from public.lost_found_items where id = $1",
        [uuid(1)],
      )
    )[0]!;
    expect(await setItem(1, "approved_at = '2020-01-01', public_description = 'Black.'")).toBe("");
    expect(
      (
        await rows<{ at: string }>(
          "select approved_at::text as at from public.lost_found_items where id = $1",
          [uuid(1)],
        )
      )[0]!.at,
    ).toBe(at);
    expect(await setItem(1, "moderation = 'rejected'")).toBe("");
    expect(await itemRow(1)).toMatchObject({ moderation: "rejected", approved: false });
    expect(await approve(1)).toBe("");
  });

  it("claims: only for approved, not returned items; always start as new", async () => {
    expect(await item(3)).toBe("");
    expect(await claim(1, 3)).toMatch(/cms_lost_found_not_claimable/); // pending
    expect(await claim(1, 999)).toMatch(/cms_lost_found_not_claimable/);
    expect(await claim(1, 1, { status: "handed-over", admin_note: "x" })).toBe("");
    expect(
      await rows("select status, handed_over_at, admin_note from public.lost_found_claims"),
    ).toEqual([{ status: "new", handed_over_at: null, admin_note: null }]);
    expect(await claim(2, 1, { contact_phone: null })).toMatch(/lost_found_claims_contact/);
    expect(await claim(2, 1, { message: "mine" })).toMatch(/check/);
  });

  it("claim lifecycle: new → verified (item claimed) → handed over (item returned); final", async () => {
    expect(await setClaim(1, "status = 'handed-over'")).toMatch(/invalid_transition/);
    expect(await setClaim(1, "claimant_name = 'Someone'")).toMatch(/immutable/);
    expect(await setClaim(1, "message = 'Changed my story completely.'")).toMatch(/immutable/);
    expect(await setClaim(1, "admin_note = 'Described the strap correctly.'")).toBe("");
    expect(await setClaim(1, "status = 'verified'")).toBe("");
    expect(await itemRow(1)).toMatchObject({ status: "claimed" });
    expect(await setClaim(1, "status = 'handed-over'")).toBe("");
    expect(await itemRow(1)).toMatchObject({ status: "returned" });
    const [c] = await rows<{ status: string; at: boolean }>(
      "select status, handed_over_at is not null as at from public.lost_found_claims where id = $1",
      [uuid(101)],
    );
    expect(c).toEqual({ status: "handed-over", at: true });
    for (const s of ["new", "verified", "rejected"])
      expect(await setClaim(1, `status = '${s}'`)).toMatch(/invalid_transition/);
    expect(await setClaim(1, "handed_over_at = null")).toBe(""); // restored by the database
    expect(
      (await rows("select handed_over_at is not null as at from public.lost_found_claims"))[0],
    ).toEqual({ at: true });
    // Returned: no new claims.
    expect(await claim(2, 1)).toMatch(/cms_lost_found_not_claimable/);
  });

  it("rejected claims can be reopened; only one handover per item", async () => {
    expect(await item(4)).toBe("");
    expect(await approve(4)).toBe("");
    expect(await claim(3, 4)).toBe("");
    expect(await claim(4, 4, { reference: ref("LC", 4) })).toBe("");
    expect(await setClaim(3, "status = 'rejected'")).toBe("");
    expect(await setClaim(3, "status = 'new'")).toBe("");
    expect(await setClaim(3, "status = 'verified'")).toBe("");
    expect(await setClaim(4, "status = 'verified'")).toBe("");
    expect(await setClaim(3, "status = 'handed-over'")).toBe("");
    // The item is returned, but a second handover is refused by the unique index.
    expect(await setClaim(4, "status = 'handed-over'")).toMatch(/one_handover|duplicate|unique/);
  });

  it("audit trail: every moderation, status and claim change, with no personal data", async () => {
    expect(await history(1)).toEqual([
      "reported:found",
      "moderation:pending:approved",
      "moderation:approved:rejected",
      "moderation:rejected:approved",
      "claim-received:new",
      "claim-status:new:verified",
      "status:open:claimed",
      "claim-status:verified:handed-over",
      "status:claimed:returned",
    ]);
    const columns = await rows<{ c: string }>(
      `select column_name as c from information_schema.columns
        where table_schema = 'public' and table_name = 'lost_found_history' order by 1`,
    );
    expect(columns.map((c) => c.c)).toEqual([
      "change",
      "changed_at",
      "claim_id",
      "from_value",
      "id",
      "item_id",
      "to_value",
    ]);
    // Deleting one claim is recorded; deleting the item removes everything about it.
    expect(await fails("delete from public.lost_found_claims where id = $1", [uuid(104)])).toBe("");
    expect((await history(4)).at(-1)).toBe("claim-deleted:verified");
    expect(await fails("delete from public.lost_found_items where id = $1", [uuid(4)])).toBe("");
    expect(
      await rows("select count(*)::int as n from public.lost_found_history where item_id = $1", [
        uuid(4),
      ]),
    ).toEqual([{ n: 0 }]);
    expect(
      await rows("select count(*)::int as n from public.lost_found_claims where item_id = $1", [
        uuid(4),
      ]),
    ).toEqual([{ n: 0 }]);
  });

  it("updated_at is bumped on every change (the admin's version check)", async () => {
    const before = (
      await rows<{ v: string }>(
        "select updated_at::text as v from public.lost_found_items where id = $1",
        [uuid(1)],
      )
    )[0]!.v;
    await new Promise((r) => setTimeout(r, 5));
    expect(await setItem(1, "admin_note = 'Kept at the desk.'")).toBe("");
    const after = (
      await rows<{ v: string }>(
        "select updated_at::text as v from public.lost_found_items where id = $1",
        [uuid(1)],
      )
    )[0]!.v;
    expect(after).not.toBe(before);
  });

  it("retention (SF-09): nothing while the festival end is unset or < 30 days ago; then all", async () => {
    const count = async () =>
      (await rows<{ n: number }>("select public.cms_count_expired_lost_found() as n"))[0]!.n;
    const purge = async (batch: number) =>
      (await rows<{ n: number }>("select public.cms_purge_lost_found($1) as n", [batch]))[0]!.n;
    expect(await count()).toBe(0);
    expect(await purge(10)).toBe(0);
    await db.exec(`update public.festival_settings set
      source_kind = 'owner-confirmed', source_reference = 'Test', source_date = '2026-12-01',
      festival_starts_at = now() - interval '12 days', festival_ends_at = now() - interval '10 days'`);
    expect(await count()).toBe(0);
    await db.exec(`update public.festival_settings set
      festival_starts_at = now() - interval '33 days', festival_ends_at = now() - interval '31 days'`);
    const total = (
      await rows<{ n: number }>("select count(*)::int as n from public.lost_found_items")
    )[0]!.n;
    expect(total).toBeGreaterThan(1);
    expect(await count()).toBe(total);
    expect(await purge(1)).toBe(1);
    expect(await purge(1000)).toBe(total - 1);
    expect(await count()).toBe(0);
    expect(
      await rows(
        "select (select count(*) from public.lost_found_claims)::int as c, (select count(*) from public.lost_found_history)::int as h",
      ),
    ).toEqual([{ c: 0, h: 0 }]);
    expect(await fails("select public.cms_purge_lost_found(0)")).toMatch(/cms_invalid_payload/);
    await db.exec(
      "update public.festival_settings set festival_starts_at = null, festival_ends_at = null, source_kind = null, source_reference = null, source_date = null",
    );
  });

  it("access: service role only; history is append-only for the app; no anon / authenticated", async () => {
    const priv = async (role: string, table: string) =>
      (
        await rows<{ p: string[] }>(
          `select array(select p from unnest(array['SELECT','INSERT','UPDATE','DELETE']) p
             where has_table_privilege($1, 'public.' || $2, p)) as p`,
          [role, table],
        )
      )[0]!.p;
    expect(await priv("service_role", "lost_found_settings")).toEqual(["SELECT", "UPDATE"]);
    expect(await priv("service_role", "lost_found_items")).toEqual([
      "SELECT",
      "INSERT",
      "UPDATE",
      "DELETE",
    ]);
    expect(await priv("service_role", "lost_found_claims")).toEqual([
      "SELECT",
      "INSERT",
      "UPDATE",
      "DELETE",
    ]);
    expect(await priv("service_role", "lost_found_history")).toEqual(["SELECT", "INSERT"]);
    for (const role of ["anon", "authenticated"])
      for (const t of [
        "lost_found_settings",
        "lost_found_items",
        "lost_found_claims",
        "lost_found_history",
      ])
        expect(await priv(role, t), `${role} ${t}`).toEqual([]);
    const rls = await rows<{ t: string; on: boolean }>(
      "select relname as t, relrowsecurity as on from pg_class where relname like 'lost_found_%' and relkind = 'r' order by 1",
    );
    expect(rls.every((r) => r.on)).toBe(true);
    expect(rls).toHaveLength(4);
  });

  it("as the real service role: the whole flow works, and deleting an item cascades", async () => {
    await db.exec("set role service_role");
    try {
      expect(await item(10)).toBe("");
      expect(await approve(10)).toBe("");
      expect(await claim(10, 10)).toBe("");
      expect(await setClaim(10, "status = 'verified'")).toBe("");
      expect(await fails("update public.lost_found_history set to_value = 'x'")).toMatch(
        /permission denied/,
      );
      expect(await fails("delete from public.lost_found_history")).toMatch(/permission denied/);
      expect(await fails("delete from public.lost_found_items where id = $1", [uuid(10)])).toBe("");
      expect(
        await rows("select count(*)::int as n from public.lost_found_history where item_id = $1", [
          uuid(10),
        ]),
      ).toEqual([{ n: 0 }]);
    } finally {
      await db.exec("reset role");
    }
  });

  it("no photo, file or IP columns; storage buckets unchanged", async () => {
    const cols = await rows<{ c: string }>(
      `select column_name as c from information_schema.columns
        where table_schema = 'public' and table_name like 'lost_found_%'`,
    );
    expect(cols.map((c) => c.c).join(" ")).not.toMatch(/photo|image|file|ip_|address/);
    expect(await rows("select id, public from storage.buckets order by id")).toEqual([
      { id: "ashwamedh-documents", public: true },
      { id: "ashwamedh-images", public: true },
      { id: "ashwamedh-staging", public: false },
    ]);
  });
});
