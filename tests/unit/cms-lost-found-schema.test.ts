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
      "category = 'keys'",
      "item_date = '2026-11-30'",
      "item_date = null",
      "reference = 'LF-ZZZZZZZZ'",
      "consented_at = now()",
    ])
      expect(await setItem(1, set), set).toMatch(/cms_lost_found_immutable/);
    // Rewriting the same values is not a change (the admin's other updates keep working).
    expect(await setItem(1, "category = category, item_date = item_date")).toBe("");
    expect(
      await rows(
        "select category, item_date::text as d from public.lost_found_items where id = $1",
        [uuid(1)],
      ),
    ).toEqual([{ category: "bags-wallets", d: "2026-12-01" }]);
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

  it("one active (verified / handed-over) claim per item; rejecting it reopens the item; resubmission works", async () => {
    const status = async (n: number) => (await itemRow(n))!.status;
    expect(await item(4)).toBe("");
    expect(await approve(4)).toBe("");
    expect(await claim(3, 4)).toBe("");
    expect(await claim(4, 4)).toBe("");
    expect(await setClaim(3, "status = 'verified'")).toBe("");
    expect(await status(4)).toBe("claimed");
    // Issue 3: a second verification for the same item is refused.
    expect(await setClaim(4, "status = 'verified'")).toMatch(/lost_found_claims_one_active/);
    expect(await status(4)).toBe("claimed");
    // Issue 2: rejecting the verified claim (no other active claim) reopens the item.
    expect(await setClaim(3, "status = 'rejected'")).toBe("");
    expect(await status(4)).toBe("open");
    // Now the other claim may be verified.
    expect(await setClaim(4, "status = 'verified'")).toBe("");
    expect(await status(4)).toBe("claimed");
    // Resubmission: rejected → new is not blocked by the active claim; verifying it again is.
    expect(await setClaim(3, "status = 'new'")).toBe("");
    expect(await setClaim(3, "status = 'verified'")).toMatch(/lost_found_claims_one_active/);
    expect(await setClaim(3, "status = 'rejected'")).toBe(""); // new → rejected: item unchanged
    expect(await status(4)).toBe("claimed");
    expect(await history(4)).toEqual([
      "reported:found",
      "moderation:pending:approved",
      "claim-received:new",
      "claim-received:new",
      "claim-status:new:verified",
      "status:open:claimed",
      "claim-status:verified:rejected",
      "status:claimed:open",
      "claim-status:new:verified",
      "status:open:claimed",
      "claim-status:rejected:new",
      "claim-status:new:rejected",
    ]);
  });

  it("a handed-over claim blocks every other verification; returned items stay returned", async () => {
    const status = async (n: number) => (await itemRow(n))!.status;
    expect(await item(5)).toBe("");
    expect(await approve(5)).toBe("");
    expect(await claim(5, 5)).toBe("");
    expect(await claim(6, 5)).toBe("");
    expect(await setClaim(5, "status = 'verified'")).toBe("");
    expect(await setClaim(5, "status = 'handed-over'")).toBe("");
    expect(await status(5)).toBe("returned");
    // After a handover no other claim can be verified (or handed over) for that item.
    expect(await setClaim(6, "status = 'verified'")).toMatch(/lost_found_claims_one_active/);
    expect(await setClaim(6, "status = 'rejected'")).toBe("");
    expect(await setClaim(6, "status = 'new'")).toBe(""); // resubmission still possible
    expect(await setClaim(6, "status = 'verified'")).toMatch(/lost_found_claims_one_active/);
    expect(await status(5)).toBe("returned");

    // Returned protection on rejection: an item the admin already marked "returned" by hand keeps
    // that status when its verified claim is rejected afterwards.
    expect(await item(6)).toBe("");
    expect(await approve(6)).toBe("");
    expect(await claim(7, 6)).toBe("");
    expect(await setClaim(7, "status = 'verified'")).toBe("");
    expect(await setItem(6, "status = 'returned'")).toBe("");
    expect(await setClaim(7, "status = 'rejected'")).toBe("");
    expect(await status(6)).toBe("returned");

    // Rejection only reopens a "claimed" item: an admin's manual "open" is left alone (no-op), and
    // rejecting a claim that was never verified never touches the item.
    expect(await item(7)).toBe("");
    expect(await approve(7)).toBe("");
    expect(await claim(8, 7)).toBe("");
    expect(await claim(9, 7)).toBe("");
    expect(await setClaim(8, "status = 'verified'")).toBe("");
    expect(await setClaim(9, "status = 'rejected'")).toBe(""); // new → rejected
    expect(await status(7)).toBe("claimed");
    expect(await setItem(7, "status = 'open'")).toBe("");
    expect(await setClaim(8, "status = 'rejected'")).toBe("");
    expect(await status(7)).toBe("open");
    expect((await history(7)).filter((h) => h.startsWith("status:"))).toEqual([
      "status:open:claimed",
      "status:claimed:open", // the admin's manual change; the rejection added none
    ]);
  });

  it("deleting a verified claim reopens a claimed item; history records both", async () => {
    const status = async (n: number) => (await itemRow(n))!.status;
    const del = (n: number) =>
      fails("delete from public.lost_found_claims where id = $1", [uuid(100 + n)]);
    expect(await item(8)).toBe("");
    expect(await approve(8)).toBe("");
    expect(await claim(11, 8)).toBe("");
    expect(await claim(12, 8)).toBe("");
    expect(await setClaim(11, "status = 'verified'")).toBe("");
    expect(await status(8)).toBe("claimed");
    // Deleting a claim that is not verified never touches the item.
    expect(await setClaim(12, "status = 'rejected'")).toBe("");
    expect(await del(12)).toBe("");
    expect(await status(8)).toBe("claimed");
    // Deleting the verified claim reopens it.
    expect(await del(11)).toBe("");
    expect(await status(8)).toBe("open");
    const h = await history(8);
    expect(h.slice(0, -2)).toEqual([
      "reported:found",
      "moderation:pending:approved",
      "claim-received:new",
      "claim-received:new",
      "claim-status:new:verified",
      "status:open:claimed",
      "claim-status:new:rejected",
      "claim-deleted:rejected",
    ]);
    expect(h.slice(-2).sort()).toEqual(["claim-deleted:verified", "status:claimed:open"]);
    // The item can be claimed again afterwards.
    expect(await claim(13, 8)).toBe("");
    expect(await setClaim(13, "status = 'verified'")).toBe("");
    expect(await status(8)).toBe("claimed");
  });

  it("deleting a verified claim keeps the item claimed while another claim is still active", async () => {
    // The unique index already prevents two active claims; this checks the trigger's own guard
    // (defence in depth) by dropping the index inside a transaction that is rolled back.
    await db.exec("begin");
    try {
      await db.exec("drop index public.lost_found_claims_one_active");
      expect(await item(9)).toBe("");
      expect(await approve(9)).toBe("");
      expect(await claim(14, 9)).toBe("");
      expect(await claim(15, 9)).toBe("");
      expect(await setClaim(14, "status = 'verified'")).toBe("");
      expect(await setClaim(15, "status = 'verified'")).toBe("");
      expect(await fails("delete from public.lost_found_claims where id = $1", [uuid(114)])).toBe(
        "",
      );
      expect((await itemRow(9))!.status).toBe("claimed");
      // One transaction: every changed_at is equal, so check content, not order.
      const h = await history(9);
      expect(h).toContain("claim-deleted:verified");
      expect(h).not.toContain("status:claimed:open");
    } finally {
      await db.exec("rollback");
    }
    expect(
      await rows("select count(*)::int as n from public.lost_found_items where id = $1", [uuid(9)]),
    ).toEqual([{ n: 0 }]);
    expect(
      await rows(
        "select count(*)::int as n from pg_indexes where indexname = 'lost_found_claims_one_active'",
      ),
    ).toEqual([{ n: 1 }]);
  });

  it("deleting claims never changes a returned item or a status the admin set by hand", async () => {
    const status = async (n: number) => (await itemRow(n))!.status;
    const del = (n: number) =>
      fails("delete from public.lost_found_claims where id = $1", [uuid(100 + n)]);
    const statusHistory = async (n: number) =>
      (await history(n)).filter((x) => x.startsWith("status:"));

    // Returned by handover: deleting the handed-over claim keeps "returned".
    expect(await item(11)).toBe("");
    expect(await approve(11)).toBe("");
    expect(await claim(16, 11)).toBe("");
    expect(await setClaim(16, "status = 'verified'")).toBe("");
    expect(await setClaim(16, "status = 'handed-over'")).toBe("");
    expect(await del(16)).toBe("");
    expect(await status(11)).toBe("returned");
    expect((await history(11)).at(-1)).toBe("claim-deleted:handed-over");

    // Returned by hand while a claim is verified: deleting that claim keeps "returned".
    expect(await item(12)).toBe("");
    expect(await approve(12)).toBe("");
    expect(await claim(17, 12)).toBe("");
    expect(await setClaim(17, "status = 'verified'")).toBe("");
    expect(await setItem(12, "status = 'returned'")).toBe("");
    expect(await del(17)).toBe("");
    expect(await status(12)).toBe("returned");
    expect(await statusHistory(12)).toEqual(["status:open:claimed", "status:claimed:returned"]);

    // Opened by hand while a claim is verified: deleting it is a no-op for the item.
    expect(await item(13)).toBe("");
    expect(await approve(13)).toBe("");
    expect(await claim(18, 13)).toBe("");
    expect(await setClaim(18, "status = 'verified'")).toBe("");
    expect(await setItem(13, "status = 'open'")).toBe("");
    expect(await del(18)).toBe("");
    expect(await status(13)).toBe("open");
    expect(await statusHistory(13)).toEqual(["status:open:claimed", "status:claimed:open"]);

    // Claimed by hand with only a new claim: deleting that (unverified) claim keeps "claimed".
    expect(await item(14)).toBe("");
    expect(await approve(14)).toBe("");
    expect(await claim(19, 14)).toBe("");
    expect(await setItem(14, "status = 'claimed'")).toBe("");
    expect(await del(19)).toBe("");
    expect(await status(14)).toBe("claimed");
  });

  it("deleting an item with a verified claim still cascades cleanly (no reopen, no history left)", async () => {
    expect(await item(15)).toBe("");
    expect(await approve(15)).toBe("");
    expect(await claim(20, 15)).toBe("");
    expect(await setClaim(20, "status = 'verified'")).toBe("");
    expect(await fails("delete from public.lost_found_items where id = $1", [uuid(15)])).toBe("");
    expect(
      await rows(
        `select (select count(*) from public.lost_found_claims where item_id = $1)::int as c,
                (select count(*) from public.lost_found_history where item_id = $1)::int as h`,
        [uuid(15)],
      ),
    ).toEqual([{ c: 0, h: 0 }]);
  });

  it("the active-claim rule is one partial unique index over verified and handed-over only", async () => {
    const defs = await rows<{ name: string; def: string }>(
      `select indexname as name, indexdef as def from pg_indexes
        where tablename = 'lost_found_claims' and indexdef ilike '%unique%' and indexname <> 'lost_found_claims_pkey'
        order by 1`,
    );
    expect(defs.map((d) => d.name)).toEqual([
      "lost_found_claims_one_active",
      "lost_found_claims_reference_key",
    ]);
    const active = defs.find((d) => d.name === "lost_found_claims_one_active")!.def;
    expect(active).toMatch(/\(item_id\)/);
    expect(active).toMatch(/'verified'/);
    expect(active).toMatch(/'handed-over'/);
    expect(active).not.toMatch(/'new'|'rejected'/);
    // The trigger locks the item row before deciding open / claimed (serialized per item).
    const { src } = (
      await rows<{ src: string }>(
        "select prosrc as src from pg_proc where proname = 'cms_lost_found_claim_apply'",
      )
    )[0]!;
    expect(src).toMatch(/from public\.lost_found_items where id = new\.item_id for update/);
    expect(src).toMatch(/from public\.lost_found_items where id = old\.item_id for update/);
    const { events } = (
      await rows<{ events: string }>(
        `select string_agg(event_manipulation, ',' order by event_manipulation) as events
         from information_schema.triggers where trigger_name = 'lost_found_claims_apply'`,
      )
    )[0]!;
    expect(events).toBe("DELETE,UPDATE");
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
    // Claim 104 was the item's verified claim: the item is reopened in the same statement.
    expect((await history(4)).slice(-2).sort()).toEqual([
      "claim-deleted:verified",
      "status:claimed:open",
    ]);
    expect((await itemRow(4))!.status).toBe("open");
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
