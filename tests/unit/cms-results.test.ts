import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { departments } from "@/data/departments";
import { resultSetFingerprint } from "@/lib/trophies";
import {
  calls,
  from,
  owner,
  resetResultsDb,
  serverMock,
  startResultsDb,
  state,
  stopResultsDb,
} from "../helpers/results-db";

/**
 * Results & Trophy server layer (R2-3) against the REAL migrations on an in-memory PostgreSQL
 * (PGlite), acting as `service_role` like the production server. A tiny PostgREST-like adapter turns
 * the supabase-js calls the service makes into SQL (rows are returned through json_agg, so types
 * look like PostgREST's: timestamps as text, numeric as JSON numbers). Database guards, triggers,
 * grants and history are therefore the real ones. No Supabase, no network.
 *
 * Not simulated: real PostgREST / Supabase roles, and real concurrency (PGlite has one connection) —
 * a concurrent first tie decision is simulated by injecting the 23505 error the database returns.
 *
 * TEST FIXTURES ONLY: which department "wins" what is arbitrary, not real results. Events are live
 * inventory slugs; "hackathon" is a documented REMOVED event (decisions-log INV-03e).
 */

const [A, B, C, Dd] = departments.map((d) => d.id) as string[];
const REMOVED = "hackathon";

/* ---------- mocks: session, cache, clients ---------- */

class Redirect extends Error {}
let session: unknown = { sub: "admin" };
vi.mock("@/lib/admin/auth", () => ({
  requireAdmin: async () => {
    if (session === null) throw new Redirect("/admin/login");
    return session;
  },
}));
const updateTag = vi.fn();
vi.mock("next/cache", () => ({ updateTag: (t: string) => updateTag(t) }));
vi.mock("@/lib/cms/server", () => serverMock);

const svc = await import("@/lib/cms/results");
const actions = await import("@/app/admin/results/actions");
const { describeHistory } = await import("@/lib/cms/results-admin-view");

/* ---------- database lifecycle ---------- */

beforeAll(() => startResultsDb(), 60_000);
afterAll(() => stopResultsDb());

beforeEach(async () => {
  await resetResultsDb();
  session = { sub: "admin" };
  updateTag.mockClear();
  vi.stubEnv("CMS_CONTENT_SOURCE", "database");
});

/* ---------- helpers ---------- */

const ok = { ok: true };
const ev = (over: Record<string, unknown> = {}) => ({
  eventSlug: "zero-code",
  position: "1",
  departmentId: A!,
  ...over,
});
const rowsOf = (table: string, where = "true", params: unknown[] = []) =>
  owner(
    `select * from public.${table} where ${where} order by ${table === "trophy_tie_resolutions" ? "resolved_at, superseded_at nulls last" : "created_at"}`,
    params,
  );
const only = async (table: string, where = "true", params: unknown[] = []) => {
  const list = await rowsOf(table, where, params);
  expect(list).toHaveLength(1);
  return list[0]!;
};
const writes = () => calls.filter((c) => c.op !== "select");
const historyInserts = () =>
  calls.filter((c) => c.table === "results_history" && c.op !== "select");
/** Owner-only insert of a row the application would never create (e.g. a removed event). */
const ownerInsertEvent = async (slug: string, department: string, published = false) =>
  String(
    (
      await owner(
        "insert into public.event_results (event_slug, position, department_id, is_published, changed_by) values ($1, 1, $2, $3, 'admin') returning id",
        [slug, department, published],
      )
    )[0]!.id,
  );
const publishedFirst = async (slug: string, department: string) => {
  expect(
    await svc.createEventResult(
      ev({ eventSlug: slug, departmentId: department, status: "published" }),
    ),
  ).toEqual(ok);
};
const admin = async () => (await svc.listResultsForAdmin())!;

/* ---------- tests ---------- */

describe("authentication and authorization", () => {
  it("signed out: every action and service is refused before any database access", async () => {
    session = null;
    const ID = "00000000-0000-4000-8000-000000000001";
    for (const run of [
      () => actions.createEventResultAction(ev()),
      () => actions.saveEventResultAction(ID, "1", ev()),
      () => actions.setEventResultPublishedAction(ID, "1", true),
      () => actions.voidEventResultAction(ID, "1", "x"),
      () => actions.createDancePlacingAction({ position: "1", departmentId: A }),
      () => actions.createDancePointsAction({ departmentId: A, points: "5" }),
      () => actions.createWinnerOnlyResultAction({ trophy: "marchpast", departmentId: A }),
      () => actions.setResultsSettingAction("danceResults", true, "v"),
      () => actions.recordTieResolutionAction({ trophy: "technomedh" }),
      () => actions.setTieResolutionPublishedAction(ID, "v", true),
      () => svc.createEventResult(ev()),
      () => svc.voidDancePoints(ID, "1", "x"),
      () =>
        svc.recordTieResolution({
          trophy: "technomedh",
          departmentIds: [],
          reason: "",
          expectedCurrentId: null,
          seenFingerprint: "",
        }),
      () => svc.listResultsForAdmin(),
      () => svc.listResultsHistoryForAdmin(),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    expect(calls).toEqual([]);
    expect(updateTag).not.toHaveBeenCalled();
  });

  it("a session without a valid account identifier writes nothing (missing / malformed changed_by)", async () => {
    for (const bad of [{}, { sub: "" }, { sub: " admin" }, { sub: "x".repeat(61) }, { sub: 7 }]) {
      session = bad;
      for (const run of [
        () => svc.createEventResult(ev()),
        () => svc.createDancePoints({ departmentId: A!, points: "5" }),
        () => svc.setResultsSetting("danceResults", true, "v"),
        () =>
          svc.recordTieResolution({
            trophy: "technomedh",
            departmentIds: [A],
            reason: "r",
            expectedCurrentId: null,
            seenFingerprint: "x",
          }),
      ])
        expect(await run()).toMatchObject({
          ok: false,
          reason: "failed",
          error: expect.stringContaining("session"),
        });
    }
    expect(calls).toEqual([]);
  });
});

describe("changed_by (req. 1) and history through triggers only (req. 5)", () => {
  it("every insert and update sends the session's account identifier; a client value is ignored", async () => {
    session = { sub: "results-admin" };
    expect(
      await svc.createEventResult({
        ...ev(),
        changed_by: "mallory",
        changedBy: "mallory",
      } as never),
    ).toEqual(ok);
    const created = await only("event_results");
    expect(created.changed_by).toBe("results-admin");
    const id = String(created.id);
    expect(await svc.setEventResultPublished(id, "1", true)).toEqual(ok);
    expect(await svc.saveEventResult(id, "2", ev({ position: "2", adminNote: "checked" }))).toEqual(
      ok,
    );
    expect(await svc.voidEventResult(id, "3", "Entered twice")).toEqual(ok);
    const settingsVersion = (await admin()).settingsVersion!;
    expect(await svc.setResultsSetting("danceResults", true, settingsVersion)).toEqual(ok);

    for (const c of writes().filter(
      (c) => c.op === "insert" || (c.op === "update" && c.table !== "trophy_tie_resolutions"),
    ))
      expect(c.payload, `${c.op} ${c.table}`).toMatchObject({ changed_by: "results-admin" });
    expect((await owner("select changed_by from public.results_settings"))[0]!.changed_by).toBe(
      "results-admin",
    );

    const history = await owner(
      "select table_name, action, changed_by from public.results_history order by id",
    );
    expect(history.map((h) => [h.table_name, h.action])).toEqual([
      ["event_results", "insert"],
      ["event_results", "update"],
      ["event_results", "update"],
      ["event_results", "update"],
      ["results_settings", "update"],
    ]);
    expect(history.every((h) => h.changed_by === "results-admin")).toBe(true);
    expect(historyInserts()).toEqual([]); // the application never writes history
  });
});

describe("event results (req. 2, 4)", () => {
  it("valid lifecycle: draft → publish → note edit → unpublish → void; revision is the version", async () => {
    expect(
      await svc.createEventResult(
        ev({ adminNote: "first", sourceKind: "official-pdf", sourceReference: "Sheet" }),
      ),
    ).toEqual(ok);
    let row = await only("event_results");
    const id = String(row.id);
    expect(row).toMatchObject({ is_published: false, revision: 1, source_kind: "official-pdf" });
    const list = await admin();
    expect(list.eventResults[0]).toMatchObject({ id, version: "1" });

    expect(await svc.setEventResultPublished(id, "1", true)).toEqual(ok);
    expect(await svc.saveEventResult(id, "2", ev({ adminNote: "checked" }))).toEqual(ok);
    expect(await only("event_results")).toMatchObject({ is_published: true, revision: 3 });
    expect(await svc.setEventResultPublished(id, "3", false)).toEqual(ok);
    row = await only("event_results");
    expect(row).toMatchObject({ admin_note: "checked", is_published: false, revision: 4 });
    expect(await svc.voidEventResult(id, "4", "  Wrong sheet  ")).toEqual(ok);
    row = await only("event_results");
    expect(row).toMatchObject({ void_reason: "Wrong sheet", is_published: false, revision: 5 });
    expect(row.voided_at).not.toBeNull();
    expect(updateTag).toHaveBeenCalledWith("cms:results");
    // Every update was version-checked on the revision.
    for (const c of writes().filter((c) => c.op === "update"))
      expect(c.filters).toEqual(["id=", "revision="]);
  });

  it("joint 1st with a separate 2nd is accepted; the same department twice in one event is not", async () => {
    expect(await svc.createEventResult(ev({ departmentId: A }))).toEqual(ok);
    expect(await svc.createEventResult(ev({ departmentId: B }))).toEqual(ok);
    expect(await svc.createEventResult(ev({ departmentId: C, position: "2" }))).toEqual(ok);
    calls.length = 0;
    expect(await svc.createEventResult(ev({ departmentId: A, position: "2" }))).toMatchObject({
      ok: false,
      reason: "invalid",
      errors: { departmentId: "This department already has a position in this event." },
    });
    expect(writes()).toEqual([]); // rejected by validateEventResults before the database
  });

  it("invalid input is rejected without a write", async () => {
    for (const bad of [
      ev({ position: "3" }),
      ev({ departmentId: "first-year" }),
      ev({ eventSlug: "" }),
      ev({ status: "live" }),
    ])
      expect(await svc.createEventResult(bad)).toMatchObject({ ok: false, reason: "invalid" });
    expect(writes()).toEqual([]);
  });

  it("removed and unknown events: no create, publish or edit (A-9)", async () => {
    const reject = {
      ok: false,
      reason: "invalid",
      errors: { eventSlug: "Choose an event from the list." },
    };
    for (const slug of [REMOVED, "not-an-event"])
      expect(await svc.createEventResult(ev({ eventSlug: slug }))).toMatchObject(reject);
    const draft = await ownerInsertEvent(REMOVED, B!);
    calls.length = 0;
    expect(await svc.setEventResultPublished(draft, "1", true)).toMatchObject(reject);
    // editing (even keeping the event) is not retirement → still refused
    expect(
      await svc.saveEventResult(draft, "1", ev({ eventSlug: REMOVED, departmentId: B })),
    ).toMatchObject(reject);
    expect(writes()).toEqual([]);
    expect(await only("event_results", "id = $1", [draft])).toMatchObject({
      revision: 1,
      is_published: false,
    });
  });

  it("the event of a result can never change through an edit (correction = void + new)", async () => {
    await svc.createEventResult(ev());
    const id = String((await only("event_results")).id);
    calls.length = 0;
    for (const eventSlug of [REMOVED, "blind-c", "not-an-event"])
      expect(await svc.saveEventResult(id, "1", ev({ eventSlug }))).toMatchObject({
        ok: false,
        reason: "invalid",
        errors: { eventSlug: expect.stringContaining("cannot be changed") },
      });
    expect(writes()).toEqual([]);
    expect(await only("event_results")).toMatchObject({ event_slug: "zero-code", revision: 1 });
    expect(await svc.voidEventResult(id, "1", "Wrong event")).toEqual(ok);
    expect(await svc.createEventResult(ev({ eventSlug: "blind-c" }))).toEqual(ok);
  });

  it("a removed-event result can still be unpublished and voided, with every other guard kept", async () => {
    const published = await ownerInsertEvent(REMOVED, C!, true);
    const draft = await ownerInsertEvent(REMOVED, B!);
    updateTag.mockClear();
    // revision conflict still applies
    expect(await svc.setEventResultPublished(published, "7", false)).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(await svc.setEventResultPublished(published, "1", false)).toEqual(ok);
    expect(await only("event_results", "id = $1", [published])).toMatchObject({
      is_published: false,
      revision: 2,
      changed_by: "admin",
    });
    expect(await svc.voidEventResult(published, "1", "Event removed")).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    // void reason is still mandatory
    expect(await svc.voidEventResult(published, "2", "   ")).toMatchObject({
      ok: false,
      errors: { voidReason: expect.any(String) },
    });
    expect(await svc.voidEventResult(published, "2", "Event removed")).toEqual(ok);
    expect(await svc.voidEventResult(draft, "1", "Event removed")).toEqual(ok);
    // voiding stays irreversible
    for (const run of [
      () => svc.setEventResultPublished(draft, "2", true),
      () => svc.setEventResultPublished(draft, "2", false),
      () => svc.voidEventResult(draft, "2", "again"),
    ])
      expect(await run()).toMatchObject({ ok: false, error: "This result is voided." });
    for (const id of [published, draft])
      expect(await only("event_results", "id = $1", [id])).toMatchObject({
        void_reason: "Event removed",
        is_published: false,
      });
    // audited by the database triggers (owner insert + unpublish + void)
    expect(
      await owner(
        "select action, changed_by from public.results_history where record_id = $1 order by id",
        [published],
      ),
    ).toEqual([
      { action: "insert", changed_by: "admin" },
      { action: "update", changed_by: "admin" },
      { action: "update", changed_by: "admin" },
    ]);
    expect(historyInserts()).toEqual([]);
    expect(updateTag).toHaveBeenCalledWith("cms:results");
  });

  it("an edit never PUBLISHES: a client status is ignored, a draft stays a draft", async () => {
    await svc.createEventResult(ev({ status: "published" }));
    const id = String((await only("event_results")).id);
    expect(await svc.setEventResultPublished(id, "1", false)).toEqual(ok);
    calls.length = 0;
    expect(
      await svc.saveEventResult(id, "2", ev({ departmentId: B, status: "published" })),
    ).toEqual(ok);
    expect(await only("event_results")).toMatchObject({
      is_published: false,
      department_id: B,
      revision: 3,
    });
    const update = writes().find((c) => c.op === "update" && c.table === "event_results")!;
    expect(Object.keys(update.payload!)).not.toContain("is_published");
    // A draft whose department AND position change stays a draft (nothing to unpublish).
    expect(
      await svc.saveEventResult(
        id,
        "3",
        ev({ departmentId: C, position: "2", status: "published" }),
      ),
    ).toEqual(ok);
    expect(await only("event_results")).toMatchObject({
      is_published: false,
      department_id: C,
      position: 2,
      revision: 4,
    });
  });

  describe("U-25: editing a PUBLISHED event result", () => {
    const published = async () => {
      expect(
        await svc.createEventResult(
          ev({
            status: "published",
            adminNote: "first",
            sourceKind: "official-pdf",
            sourceReference: "Sheet",
          }),
        ),
      ).toEqual(ok);
      calls.length = 0;
      updateTag.mockClear();
      return String((await only("event_results")).id);
    };
    const historyOf = (id: string) =>
      owner(
        "select action, changed_by, before->>'is_published' as was, after->>'is_published' as now, after->>'department_id' as dept, after->>'position' as pos, after->>'published_at' as published_at from public.results_history where record_id = $1 order by id",
        [id],
      );

    it("department change → unpublished in the same version-checked UPDATE, history and cache correct", async () => {
      const id = await published();
      expect(
        await svc.saveEventResult(id, "1", ev({ departmentId: B, status: "published" })),
      ).toEqual(ok);
      expect(await only("event_results")).toMatchObject({
        department_id: B,
        is_published: false,
        published_at: null,
        revision: 2,
      });
      const updates = writes().filter((c) => c.op === "update" && c.table === "event_results");
      expect(updates).toHaveLength(1); // one UPDATE: content + is_published together
      expect(updates[0]!.payload).toMatchObject({ department_id: B, is_published: false });
      expect(updates[0]!.filters).toEqual(["id=", "revision="]);
      expect((await historyOf(id)).at(-1)).toMatchObject({
        action: "update",
        changed_by: "admin",
        was: "true",
        now: "false",
        dept: B,
        published_at: null,
      });
      expect(updateTag).toHaveBeenCalledWith("cms:results");
      // It must be published again explicitly.
      expect(await svc.setEventResultPublished(id, "2", true)).toEqual(ok);
      expect((await only("event_results")).is_published).toBe(true);
    });

    it("position change → unpublished", async () => {
      const id = await published();
      expect(await svc.saveEventResult(id, "1", ev({ position: "2" }))).toEqual(ok);
      expect(await only("event_results")).toMatchObject({
        position: 2,
        department_id: A,
        is_published: false,
        revision: 2,
      });
    });

    it("notes / evidence only → stays published (no is_published in the patch)", async () => {
      const id = await published();
      expect(
        await svc.saveEventResult(
          id,
          "1",
          ev({ adminNote: "re-checked", sourceKind: "owner-confirmed", sourceReference: "Jury" }),
        ),
      ).toEqual(ok);
      expect(await only("event_results")).toMatchObject({
        is_published: true,
        admin_note: "re-checked",
        source_kind: "owner-confirmed",
        revision: 2,
      });
      const update = writes().find((c) => c.op === "update" && c.table === "event_results")!;
      expect(Object.keys(update.payload!)).not.toContain("is_published");
    });

    it("a version conflict changes nothing: no content change, no unpublish, no history", async () => {
      const id = await published();
      // Stale version: refused before any write.
      expect(await svc.saveEventResult(id, "7", ev({ departmentId: B }))).toMatchObject({
        ok: false,
        reason: "conflict",
      });
      // A concurrent change between read and write: the database's revision check refuses it.
      state.inject = async (call) => {
        if (call.op === "update" && call.table === "event_results") {
          state.inject = null;
          await owner("update public.event_results set admin_note = 'concurrent' where id = $1", [
            id,
          ]);
        }
        return undefined;
      };
      expect(await svc.saveEventResult(id, "1", ev({ departmentId: B }))).toMatchObject({
        ok: false,
        reason: "conflict",
      });
      expect(await only("event_results")).toMatchObject({
        department_id: A,
        is_published: true,
        admin_note: "concurrent",
        revision: 2,
      });
      expect((await historyOf(id)).map((h) => h.now)).toEqual(["true", "true"]);
      expect(updateTag).not.toHaveBeenCalled();
    });

    it("the unpublishing edit makes a current tie decision stale (U-23)", async () => {
      await publishedFirst("zero-code", A!);
      await publishedFirst("blind-c", B!);
      const { fingerprint } = (await admin()).trophies.technomedh;
      expect(
        await svc.recordTieResolution({
          trophy: "technomedh",
          departmentIds: [A],
          reason: "Jury",
          expectedCurrentId: null,
          seenFingerprint: fingerprint,
        }),
      ).toEqual(ok);
      const id = String((await only("event_results", "department_id = $1", [A])).id);
      expect(await svc.saveEventResult(id, "1", ev({ departmentId: C }))).toEqual(ok);
      expect((await only("trophy_tie_resolutions")).stale_at).not.toBeNull();
      expect((await admin()).trophies.technomedh).toMatchObject({
        currentResolutionStale: true,
        outcome: { kind: "winner", departmentId: B },
      });
    });
  });

  describe("U-26: editing a PUBLISHED Dance placing, Dance points entry or winner-only result", () => {
    type Kind = {
      name: string;
      table: string;
      base: Record<string, string>;
      create: (v: Record<string, unknown>) => Promise<unknown>;
      save: (id: string, version: string, v: Record<string, unknown>) => Promise<unknown>;
      publish: (id: string, version: string, on: boolean) => Promise<unknown>;
      /** Material changes: [payload change, stored column, stored value after, history text]. */
      material: [Record<string, string>, string, unknown, string][];
    };
    const KINDS: Kind[] = [
      {
        name: "Dance placing",
        table: "dance_placings",
        base: { position: "1", departmentId: A! },
        create: (v) => svc.createDancePlacing(v as never),
        save: (id, version, v) => svc.saveDancePlacing(id, version, v as never),
        publish: (id, version, on) => svc.setDancePlacingPublished(id, version, on),
        material: [
          [{ departmentId: B! }, "department_id", B, "Edited: department"],
          [{ position: "2" }, "position", 2, "Edited: position"],
        ],
      },
      {
        name: "Dance points",
        table: "dance_points",
        base: { departmentId: A!, points: "50" },
        create: (v) => svc.createDancePoints(v as never),
        save: (id, version, v) => svc.saveDancePoints(id, version, v as never),
        publish: (id, version, on) => svc.setDancePointsPublished(id, version, on),
        material: [
          [{ departmentId: B! }, "department_id", B, "Edited: department"],
          [{ points: "60" }, "points", "60", "Edited: points"],
        ],
      },
      {
        name: "winner-only (Marchpast)",
        table: "winner_only_results",
        base: { trophy: "marchpast", departmentId: A! },
        create: (v) => svc.createWinnerOnlyResult(v as never),
        save: (id, version, v) => svc.saveWinnerOnlyResult(id, version, v as never),
        publish: (id, version, on) => svc.setWinnerOnlyResultPublished(id, version, on),
        material: [[{ departmentId: B! }, "department_id", B, "Edited: department"]],
      },
    ];
    const NOTE = { adminNote: "first", sourceKind: "official-pdf", sourceReference: "Sheet" };
    const lastHistory = async (id: string) =>
      (
        await owner(
          "select table_name, action, changed_by, before, after from public.results_history where record_id = $1 order by id desc limit 1",
          [id],
        )
      )[0]!;

    for (const k of KINDS) {
      const make = async (status: "published" | "draft") => {
        expect(await k.create({ ...k.base, ...NOTE, status })).toEqual(ok);
        calls.length = 0;
        updateTag.mockClear();
        return String((await only(k.table)).id);
      };
      const tableUpdates = () => writes().filter((c) => c.op === "update" && c.table === k.table);

      for (const [change, column, value, edited] of k.material)
        it(`${k.name}: published + ${column} change → unpublished in ONE version-checked UPDATE; client status ignored`, async () => {
          const id = await make("published");
          expect(
            await k.save(id, "1", { ...k.base, ...NOTE, ...change, status: "published" }),
          ).toEqual(ok);
          expect(await only(k.table)).toMatchObject({
            [column]: value,
            is_published: false,
            published_at: null,
            admin_note: "first",
            revision: 2,
          });
          const updates = tableUpdates();
          expect(updates).toHaveLength(1);
          expect(updates[0]!.payload).toMatchObject({ is_published: false, changed_by: "admin" });
          expect(updates[0]!.filters).toEqual(["id=", "revision="]);
          const h = await lastHistory(id);
          expect(h).toMatchObject({ table_name: k.table, action: "update", changed_by: "admin" });
          expect(h.before).toMatchObject({ is_published: true });
          expect(h.after).toMatchObject({ is_published: false, published_at: null });
          expect(describeHistory(h)).toBe(
            `${edited} — unpublished by the edit (must be published again)`,
          );
          expect(updateTag).toHaveBeenCalledWith("cms:results");
          // Only an explicit publish makes it public again.
          expect(await k.publish(id, "2", true)).toEqual(ok);
          expect((await only(k.table)).is_published).toBe(true);
        });

      it(`${k.name}: published + notes / evidence only → stays published (no is_published in the patch)`, async () => {
        const id = await make("published");
        expect(
          await k.save(id, "1", {
            ...k.base,
            adminNote: "re-checked",
            sourceKind: "owner-confirmed",
            sourceReference: "Jury",
          }),
        ).toEqual(ok);
        expect(await only(k.table)).toMatchObject({
          is_published: true,
          admin_note: "re-checked",
          source_kind: "owner-confirmed",
          revision: 2,
        });
        expect((await only(k.table)).published_at).not.toBeNull();
        expect(Object.keys(tableUpdates()[0]!.payload!)).not.toContain("is_published");
        expect(describeHistory(await lastHistory(id))).toBe("Edited: note, evidence");
        expect(updateTag).toHaveBeenCalledWith("cms:results");
      });

      it(`${k.name}: a draft stays a draft after any edit, even when "published" is sent`, async () => {
        const id = await make("draft");
        const [change] = k.material[0]!;
        expect(await k.save(id, "1", { ...k.base, ...change, status: "published" })).toEqual(ok);
        expect(await only(k.table)).toMatchObject({ is_published: false, revision: 2 });
        expect(await k.save(id, "2", { ...k.base, adminNote: "x", status: "published" })).toEqual(
          ok,
        );
        expect(await only(k.table)).toMatchObject({ is_published: false, revision: 3 });
        expect(Object.keys(tableUpdates()[0]!.payload!)).not.toContain("is_published");
      });

      it(`${k.name}: a version conflict changes nothing — no content, no unpublish, no history, no cache`, async () => {
        const id = await make("published");
        const [change, column] = k.material[0]!;
        const before = await only(k.table);
        expect(await k.save(id, "7", { ...k.base, ...change })).toMatchObject({
          ok: false,
          reason: "conflict",
        });
        expect(await only(k.table)).toEqual(before);
        // Concurrent change between the read and the write: the revision check refuses it.
        state.inject = async (call) => {
          if (call.op === "update" && call.table === k.table) {
            state.inject = null;
            await owner(`update public.${k.table} set admin_note = 'concurrent' where id = $1`, [
              id,
            ]);
          }
          return undefined;
        };
        expect(await k.save(id, "1", { ...k.base, ...change })).toMatchObject({
          ok: false,
          reason: "conflict",
        });
        expect(await only(k.table)).toMatchObject({
          [column]: before[column],
          is_published: true,
          admin_note: "concurrent",
          revision: 2,
        });
        expect((await only(k.table)).published_at).not.toBeNull();
        const history = await owner(
          "select after->>'is_published' as now from public.results_history where record_id = $1 order by id",
          [id],
        );
        expect(history.map((h) => h.now)).toEqual(["true", "true"]);
        expect(updateTag).not.toHaveBeenCalled();
      });
    }

    describe("tie decisions", () => {
      /** Dance Points System ON, A and B tied on 80 points (published), decision for A recorded. */
      const danceTieDecided = async () => {
        expect(
          await svc.setResultsSetting("dancePoints", true, (await admin()).settingsVersion!),
        ).toEqual(ok);
        for (const d of [A!, B!])
          expect(
            await svc.createDancePoints({ departmentId: d, points: "80", status: "published" }),
          ).toEqual(ok);
        expect(
          await svc.createDancePlacing({ position: "1", departmentId: C!, status: "published" }),
        ).toEqual(ok);
        const { fingerprint, outcome } = (await admin()).trophies["cultural-dance"];
        expect(outcome).toMatchObject({ kind: "tie-pending" });
        expect(
          await svc.recordTieResolution({
            trophy: "cultural-dance",
            departmentIds: [A],
            reason: "Jury",
            expectedCurrentId: null,
            seenFingerprint: fingerprint,
          }),
        ).toEqual(ok);
        expect((await only("trophy_tie_resolutions")).stale_at).toBeNull();
      };
      const pointsOf = async (d: string) =>
        String((await only("dance_points", "department_id = $1", [d])).id);

      it("a material Dance points edit (unpublishing) makes the Dance decision stale", async () => {
        await danceTieDecided();
        expect(
          await svc.saveDancePoints(await pointsOf(B!), "1", { departmentId: B!, points: "90" }),
        ).toEqual(ok);
        expect((await only("dance_points", "department_id = $1", [B])).is_published).toBe(false);
        expect((await only("trophy_tie_resolutions")).stale_at).not.toBeNull();
        expect((await admin()).trophies["cultural-dance"]).toMatchObject({
          currentResolutionStale: true,
          outcome: { kind: "winner", departmentId: A },
        });
      });

      it("a material Dance placing edit makes the Dance decision stale (placings are in the Dance fingerprint)", async () => {
        await danceTieDecided();
        const id = String((await only("dance_placings")).id);
        expect(await svc.saveDancePlacing(id, "1", { position: "2", departmentId: C! })).toEqual(
          ok,
        );
        expect((await only("dance_placings")).is_published).toBe(false);
        expect((await only("trophy_tie_resolutions")).stale_at).not.toBeNull();
      });

      it("a notes-only Dance edit keeps the record published but still stales the decision (U-23: every edit changes the revision in the fingerprint)", async () => {
        await danceTieDecided();
        expect(
          await svc.saveDancePoints(await pointsOf(A!), "1", {
            departmentId: A!,
            points: "80",
            adminNote: "re-checked",
          }),
        ).toEqual(ok);
        expect((await only("dance_points", "department_id = $1", [A])).is_published).toBe(true);
        expect((await only("trophy_tie_resolutions")).stale_at).not.toBeNull();
      });

      it("winner-only edits never stale a Dance or event-trophy decision", async () => {
        await danceTieDecided();
        await publishedFirst("zero-code", A!);
        await publishedFirst("blind-c", B!);
        const { fingerprint } = (await admin()).trophies.technomedh;
        expect(
          await svc.recordTieResolution({
            trophy: "technomedh",
            departmentIds: [B],
            reason: "Jury",
            expectedCurrentId: null,
            seenFingerprint: fingerprint,
          }),
        ).toEqual(ok);
        expect(
          await svc.createWinnerOnlyResult({
            trophy: "marchpast",
            departmentId: A!,
            status: "published",
          }),
        ).toEqual(ok);
        const id = String((await only("winner_only_results")).id);
        updateTag.mockClear();
        expect(
          await svc.saveWinnerOnlyResult(id, "1", { trophy: "marchpast", departmentId: B! }),
        ).toEqual(ok);
        expect((await only("winner_only_results")).is_published).toBe(false);
        expect(updateTag).toHaveBeenCalledWith("cms:results");
        const decisions = await rowsOf("trophy_tie_resolutions");
        expect(decisions).toHaveLength(2);
        for (const d of decisions) expect(d.stale_at).toBeNull();
        const after = await admin();
        expect(after.trophies["cultural-dance"].currentResolutionStale).toBe(false);
        expect(after.trophies.technomedh.currentResolutionStale).toBe(false);
      });
    });
  });

  it("a duplicate that passes the pre-check is still refused by the database (23505 → invalid)", async () => {
    await svc.createEventResult(ev());
    // Simulate a concurrent insert: the service's sibling read sees nothing.
    state.inject = (call) =>
      call.op === "select" && call.table === "event_results"
        ? { data: [], error: null }
        : undefined;
    expect(await svc.createEventResult(ev({ position: "2" }))).toMatchObject({
      ok: false,
      reason: "invalid",
      errors: { departmentId: "This department already has a position in this event." },
    });
    state.inject = null;
    expect(await rowsOf("event_results")).toHaveLength(1);
  });

  it("a live event missing from the CMS events table (23503) is refused, not a failure", async () => {
    expect(await svc.createEventResult(ev({ eventSlug: "bridge-battle" }))).toMatchObject({
      ok: false,
      reason: "invalid",
      error: "The event or department is not available.",
    });
    expect(await rowsOf("event_results")).toEqual([]);
  });

  it("check / not-null violations are logged by constraint name only, never with row data", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const [code, message, name] of [
        [
          "23514",
          'new row for relation "event_results" violates check constraint "event_results_position_check"',
          "event_results_position_check",
        ],
        [
          "23502",
          'null value in column "department_id" of relation "event_results" violates not-null constraint',
          "department_id",
        ],
      ] as const) {
        log.mockClear();
        state.inject = (call) =>
          call.op === "insert"
            ? {
                data: null,
                error: { code, message: `${message}\nDETAIL: Failing row contains (secret-note)` },
              }
            : undefined;
        expect(await svc.createEventResult(ev({ adminNote: "secret-note" }))).toMatchObject({
          ok: false,
          reason: "invalid",
        });
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0]!.join(" ")).toBe(
          `[cms] results write rejected by the database: ${code} ${name}`,
        );
      }
    } finally {
      log.mockRestore();
    }
  });

  it("revision conflicts: a stale or malformed version changes nothing", async () => {
    await svc.createEventResult(ev());
    const id = String((await only("event_results")).id);
    const seen = (await admin()).eventResults[0]!.version as string; // "1"
    expect(await svc.setEventResultPublished(id, seen, true)).toEqual(ok); // someone else's change → 2
    calls.length = 0;
    for (const run of [
      () => svc.saveEventResult(id, seen, ev({ departmentId: B })),
      () => svc.setEventResultPublished(id, seen, false),
      () => svc.voidEventResult(id, seen, "x"),
      () => svc.saveEventResult(id, "abc", ev()),
      () => svc.saveEventResult("not-a-uuid", "2", ev()),
    ])
      expect(await run()).toMatchObject({ ok: false, reason: "conflict" });
    expect(writes()).toEqual([]);
    expect(await only("event_results")).toMatchObject({
      revision: 2,
      department_id: A,
      is_published: true,
    });
  });

  it("the database's revision check still wins if the row changes between read and write", async () => {
    await svc.createEventResult(ev());
    const id = String((await only("event_results")).id);
    // A concurrent writer bumps the revision after the service read the row, just before its UPDATE.
    state.inject = async (call) => {
      if (call.op === "update" && call.table === "event_results") {
        state.inject = null;
        await owner("update public.event_results set admin_note = 'concurrent' where id = $1", [
          id,
        ]);
      }
      return undefined;
    };
    expect(await svc.setEventResultPublished(id, "1", true)).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(await only("event_results")).toMatchObject({
      is_published: false,
      revision: 2,
      admin_note: "concurrent",
    });
  });

  it("a voided result can never change again; a correction is a new record", async () => {
    await svc.createEventResult(ev());
    const id = String((await only("event_results")).id);
    expect(await svc.voidEventResult(id, "1", "Wrong")).toEqual(ok);
    for (const run of [
      () => svc.setEventResultPublished(id, "2", true),
      () => svc.saveEventResult(id, "2", ev({ departmentId: B })),
      () => svc.voidEventResult(id, "2", "again"),
    ])
      expect(await run()).toMatchObject({
        ok: false,
        reason: "invalid",
        error: "This result is voided.",
      });
    expect(await svc.voidEventResult(id, "2", " ")).toMatchObject({
      ok: false,
      errors: { voidReason: expect.any(String) },
    });
    expect(await svc.createEventResult(ev({ position: "2" }))).toEqual(ok);
  });
});

describe("Dance and winner-only results", () => {
  it("Dance points: stored numeric, read back as numbers; invalid values rejected (req. 4 / 5)", async () => {
    expect(
      await svc.createDancePoints({ departmentId: A!, points: " 64 ", status: "published" }),
    ).toEqual(ok);
    calls.length = 0;
    for (const bad of ["2.5", "101", "-1", "abc", "1e2", ""])
      expect(await svc.createDancePoints({ departmentId: B!, points: bad })).toMatchObject({
        ok: false,
        errors: { points: expect.any(String) },
      });
    expect(writes()).toEqual([]);
    const list = await admin();
    expect(list.dancePoints[0]).toMatchObject({ points: 64, version: "1" });
    expect(typeof list.dancePoints[0]!.points).toBe("number");
    expect(await svc.createDancePoints({ departmentId: A!, points: "10" })).toMatchObject({
      ok: false,
      errors: { departmentId: "This department already has Dance points." },
    });
    const id = String(list.dancePoints[0]!.id);
    expect(await svc.saveDancePoints(id, "1", { departmentId: A!, points: "70" })).toEqual(ok);
    expect(Number((await only("dance_points")).points)).toBe(70);
  });

  it("Dance placings: one department per position and one position per department", async () => {
    expect(await svc.createDancePlacing({ position: "1", departmentId: A! })).toEqual(ok);
    expect(await svc.createDancePlacing({ position: "1", departmentId: B! })).toMatchObject({
      errors: { position: expect.any(String) },
    });
    expect(await svc.createDancePlacing({ position: "2", departmentId: A! })).toMatchObject({
      errors: { departmentId: expect.any(String) },
    });
    const id = String((await only("dance_placings")).id);
    expect(await svc.voidDancePlacing(id, "1", "Jury correction")).toEqual(ok);
    expect(await svc.createDancePlacing({ position: "1", departmentId: B! })).toEqual(ok);
  });

  it("winner-only: exactly one active winner; joint winners rejected", async () => {
    expect(await svc.createWinnerOnlyResult({ trophy: "marchpast", departmentId: A! })).toEqual(ok);
    expect(
      await svc.createWinnerOnlyResult({ trophy: "marchpast", departmentId: B! }),
    ).toMatchObject({
      ok: false,
      errors: { trophy: "This trophy already has a winner." },
    });
    expect(
      await svc.createWinnerOnlyResult({ trophy: "best-ambience-decoration", departmentId: B! }),
    ).toEqual(ok);
  });

  it("Dance and winner-only publish / void: stale versions conflict, voids are final", async () => {
    await svc.createDancePlacing({ position: "1", departmentId: A! });
    await svc.createDancePoints({ departmentId: A!, points: "50" });
    await svc.createWinnerOnlyResult({ trophy: "marchpast", departmentId: A! });
    const kinds = [
      {
        table: "dance_placings",
        publish: svc.setDancePlacingPublished,
        void: svc.voidDancePlacing,
      },
      { table: "dance_points", publish: svc.setDancePointsPublished, void: svc.voidDancePoints },
      {
        table: "winner_only_results",
        publish: svc.setWinnerOnlyResultPublished,
        void: svc.voidWinnerOnlyResult,
      },
    ];
    for (const k of kinds) {
      const id = String((await only(k.table)).id);
      expect(await k.publish(id, "1", true)).toEqual(ok);
      calls.length = 0;
      expect(await k.publish(id, "1", false)).toMatchObject({ ok: false, reason: "conflict" });
      expect(await k.void(id, "1", "Jury")).toMatchObject({ ok: false, reason: "conflict" });
      expect(writes()).toEqual([]);
      expect(await k.void(id, "2", "Jury")).toEqual(ok);
      expect(await k.publish(id, "3", true)).toMatchObject({
        ok: false,
        error: "This result is voided.",
      });
      expect(await only(k.table)).toMatchObject({ revision: 3, is_published: false });
    }
  });
});

describe("settings", () => {
  it("cache tags: a switch change expires the switches AND the data; a result write only the data", async () => {
    const version = (await admin()).settingsVersion!;
    updateTag.mockClear();
    expect(await svc.setResultsSetting("publicLeaderboard", true, version)).toEqual(ok);
    expect(updateTag.mock.calls.map((c) => c[0]).sort()).toEqual([
      "cms:results",
      "cms:results-settings",
    ]);
    // A refused switch change (version conflict) expires nothing.
    updateTag.mockClear();
    expect(await svc.setResultsSetting("homepageSection", true, version)).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(updateTag).not.toHaveBeenCalled();
    // Result data writes (create, publish, edit, void) never expire the switch tag.
    expect(await svc.createEventResult(ev({ eventSlug: "zero-code", departmentId: A }))).toEqual(
      ok,
    );
    const id = String((await only("event_results")).id);
    expect(await svc.setEventResultPublished(id, "1", true)).toEqual(ok);
    expect(await svc.saveEventResult(id, "2", ev({ adminNote: "checked" }))).toEqual(ok);
    expect(await svc.voidEventResult(id, "3", "Entered twice")).toEqual(ok);
    expect(updateTag.mock.calls.map((c) => c[0])).toEqual([
      "cms:results",
      "cms:results",
      "cms:results",
      "cms:results",
    ]);
  });

  it("public reads: the footer switch read uses only the switch tag", async () => {
    await owner(
      "update public.results_settings set public_leaderboard_visible = true where id = 1",
    );
    calls.length = 0;
    expect(await svc.resultsLeaderboardVisible()).toBe(true);
    expect(calls.map((c) => [c.table, c.tags])).toEqual([
      ["results_settings", ["cms:results-settings"]],
    ]);
    calls.length = 0;
    expect(await svc.loadPublicEventWinners()).toEqual({});
    expect(calls.map((c) => [c.table, c.tags])).toEqual([["event_results", ["cms:results"]]]);
  });

  it("one switch at a time, version-checked on updated_at, with changed_by", async () => {
    const version = (await admin()).settingsVersion!;
    expect(await svc.setResultsSetting("dancePoints", true, version)).toEqual(ok);
    expect(await svc.setResultsSetting("homepageSection", true, version)).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect((await admin()).settings).toEqual({
      publicLeaderboard: false,
      homepageSection: false,
      danceResults: false,
      dancePoints: true,
    });
    expect(await svc.setResultsSetting("overall", true, version)).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(await svc.setResultsSetting("danceResults", "yes", version)).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(await actions.setResultsSettingAction("danceResults", "yes", version)).toMatchObject({
      ok: false,
      reason: "invalid",
    });
  });
});

describe("tie decisions (req. 3, 6)", () => {
  /** Technomedh: A and B tied on 20 (two different events). */
  const tie = async () => {
    await publishedFirst("zero-code", A!);
    await publishedFirst("blind-c", B!);
    const state = (await admin()).trophies.technomedh;
    expect(state.outcome).toMatchObject({ kind: "tie-pending", tied: [A, B], points: 20 });
    return state;
  };
  const decide = (over: Record<string, unknown>) =>
    svc.recordTieResolution({
      trophy: "technomedh",
      departmentIds: [A],
      reason: "Jury decision",
      expectedCurrentId: null,
      seenFingerprint: "",
      ...over,
    });
  const rpcCalls = () => calls.filter((c) => c.op === "rpc");

  it("records a decision built from FRESH data; tampered snapshot / fingerprint / account are ignored", async () => {
    const { fingerprint } = await tie();
    session = { sub: "admin" };
    expect(
      await decide({
        seenFingerprint: fingerprint,
        tiedSnapshot: [
          { department_id: C, points: 99 },
          { department_id: Dd, points: 99 },
        ],
        resultSetFingerprint: "f".repeat(64),
        p_fingerprint: "e".repeat(64),
        resolvedBy: "mallory",
      }),
    ).toEqual(ok);
    const row = await only("trophy_tie_resolutions");
    expect(row).toMatchObject({
      trophy: "technomedh",
      resolved_department_ids: [A],
      result_set_fingerprint: fingerprint,
      resolved_by: "admin",
      is_published: false,
    });
    expect(row.tied_snapshot).toEqual([
      { department_id: A, points: 20 },
      { department_id: B, points: 20 },
    ]);
    expect(rpcCalls()[0]!.payload).toMatchObject({
      p_fingerprint: fingerprint,
      p_resolved_by: "admin",
    });
    expect((await admin()).trophies.technomedh.outcome).toMatchObject({
      kind: "resolved-single",
      departmentId: A,
    });
    expect(historyInserts()).toEqual([]);
    expect(
      await owner(
        "select count(*)::int as n from public.results_history where table_name = 'trophy_tie_resolutions'",
      ),
    ).toEqual([{ n: 1 }]);
  });

  it("an incorrect or missing fingerprint is refused as stale; nothing reaches the database function", async () => {
    await tie();
    for (const seenFingerprint of ["f".repeat(64), "", undefined])
      expect(await decide({ seenFingerprint })).toMatchObject({
        ok: false,
        reason: "conflict",
        error: expect.stringContaining("changed"),
      });
    expect(rpcCalls()).toEqual([]);
  });

  it("stale data between preparation and save is refused (U-23), even with identical totals", async () => {
    const { fingerprint } = await tie();
    // After the form was prepared, someone edits a record without changing any total.
    const id = String((await only("event_results", "department_id = $1", [A])).id);
    expect(
      await svc.saveEventResult(
        id,
        "1",
        ev({ eventSlug: "zero-code", departmentId: A, adminNote: "re-checked" }),
      ),
    ).toEqual(ok);
    calls.length = 0;
    expect(await decide({ seenFingerprint: fingerprint })).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(rpcCalls()).toEqual([]);
  });

  it("a non-tied outcome cannot be resolved; choices outside the tie and a missing reason are refused", async () => {
    await publishedFirst("extempore", A!); // Cultural Events: a clear winner
    const fp = (await admin()).trophies["cultural-events"].fingerprint;
    expect(await decide({ trophy: "cultural-events", seenFingerprint: fp })).toMatchObject({
      ok: false,
      reason: "invalid",
      errors: { departmentIds: "First place is not tied." },
    });
    const { fingerprint } = await tie();
    expect(await decide({ seenFingerprint: fingerprint, departmentIds: [C] })).toMatchObject({
      errors: { departmentIds: expect.any(String) },
    });
    expect(await decide({ seenFingerprint: fingerprint, reason: " " })).toMatchObject({
      errors: { reason: "Give a reason." },
    });
    expect(await decide({ trophy: "marchpast", seenFingerprint: fingerprint })).toMatchObject({
      errors: { trophy: expect.any(String) },
    });
    expect(rpcCalls()).toEqual([]);
  });

  it("expected-current / version check: the database refuses an outdated view", async () => {
    const { fingerprint } = await tie();
    expect(await decide({ seenFingerprint: fingerprint })).toEqual(ok);
    const current = String((await only("trophy_tie_resolutions")).id);
    // Same result set, but the admin's form did not know about the current decision.
    expect(await decide({ seenFingerprint: fingerprint, departmentIds: [B] })).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(
      await decide({ seenFingerprint: fingerprint, expectedCurrentId: "not-a-uuid" }),
    ).toMatchObject({ ok: false, reason: "conflict" });
    // With the right expected id it supersedes (and the old decision stays, unpublished).
    expect(
      await decide({
        seenFingerprint: fingerprint,
        departmentIds: [A, B],
        expectedCurrentId: current,
      }),
    ).toEqual(ok);
    expect(
      (await rowsOf("trophy_tie_resolutions")).map((r) => [r.outcome, r.superseded_at === null]),
    ).toEqual([
      ["single", false],
      ["joint", true],
    ]);
  });

  it("23505 on trophy_tie_resolutions_one_current (concurrent first decision) → version conflict", async () => {
    const { fingerprint } = await tie();
    updateTag.mockClear();
    state.inject = (call) =>
      call.op === "rpc"
        ? {
            data: null,
            error: {
              code: "23505",
              message:
                'duplicate key value violates unique constraint "trophy_tie_resolutions_one_current"',
            },
          }
        : undefined;
    expect(await decide({ seenFingerprint: fingerprint })).toMatchObject({
      ok: false,
      reason: "conflict",
      error: expect.stringContaining("Another tie decision"),
    });
    // Another unique violation is NOT disguised as a version conflict.
    state.inject = (call) =>
      call.op === "rpc"
        ? {
            data: null,
            error: {
              code: "23505",
              message: 'violates unique constraint "trophy_tie_resolutions_pkey"',
            },
          }
        : undefined;
    expect(await decide({ seenFingerprint: fingerprint })).toMatchObject({
      ok: false,
      reason: "failed",
    });
    expect(updateTag).not.toHaveBeenCalled();
  });

  it("a result change marks the current decision stale (once, database time); publishing a stale decision is refused", async () => {
    const { fingerprint } = await tie();
    expect(await decide({ seenFingerprint: fingerprint })).toEqual(ok);
    const decision = await only("trophy_tie_resolutions");
    expect(decision.stale_at).toBeNull();
    await publishedFirst("rocketry", C!); // the result set changes (C joins the tie)
    const stale = await only("trophy_tie_resolutions");
    expect(stale.stale_at).not.toBeNull();
    const state = (await admin()).trophies.technomedh;
    expect(state).toMatchObject({
      currentResolutionStale: true,
      outcome: { kind: "tie-pending", tied: [A, B, C] },
    });
    expect(
      await svc.setTieResolutionPublished(
        String(decision.id),
        (await owner("select updated_at::text as v from public.trophy_tie_resolutions"))[0]!.v,
        true,
      ),
    ).toMatchObject({
      ok: false,
      reason: "invalid",
    });
  });

  const versionOf = async (id: unknown) =>
    (
      await owner("select updated_at::text as v from public.trophy_tie_resolutions where id = $1", [
        id,
      ])
    )[0]!.v as string;

  it("publication is version-checked on updated_at", async () => {
    const { fingerprint } = await tie();
    expect(await decide({ seenFingerprint: fingerprint })).toEqual(ok);
    const id = String((await only("trophy_tie_resolutions")).id);
    const seen = await versionOf(id);
    expect(await svc.setTieResolutionPublished(id, seen, true)).toEqual(ok);
    for (const version of [seen, "", "not-a-time"])
      expect(await svc.setTieResolutionPublished(id, version, false)).toMatchObject({
        ok: false,
        reason: expect.stringMatching(/conflict|failed/),
      });
    expect((await only("trophy_tie_resolutions")).is_published).toBe(true);
    expect(await svc.setTieResolutionPublished(id, await versionOf(id), false)).toEqual(ok);
  });

  it("a superseded decision can never be published (or unpublished) again", async () => {
    const { fingerprint } = await tie();
    expect(await decide({ seenFingerprint: fingerprint, publish: true })).toEqual(ok);
    const old = String((await only("trophy_tie_resolutions")).id);
    expect(
      await decide({ seenFingerprint: fingerprint, departmentIds: [B], expectedCurrentId: old }),
    ).toEqual(ok);
    calls.length = 0;
    for (const published of [true, false])
      expect(
        await svc.setTieResolutionPublished(old, await versionOf(old), published),
      ).toMatchObject({
        ok: false,
        reason: "conflict",
        error: expect.stringContaining("replaced"),
      });
    expect(writes()).toEqual([]);
    expect(await only("trophy_tie_resolutions", "id = $1", [old])).toMatchObject({
      is_published: false,
    });
  });

  it("a failure while marking decisions stale is logged and never fails the result write", async () => {
    const { fingerprint } = await tie();
    expect(await decide({ seenFingerprint: fingerprint })).toEqual(ok);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const op of ["select", "update"] as const) {
        log.mockClear();
        updateTag.mockClear();
        state.inject = (call) =>
          call.table === "trophy_tie_resolutions" && call.op === op
            ? { data: null, error: { code: "XX000", message: "boom" } }
            : undefined;
        const slug = op === "select" ? "rocketry" : "extempore";
        expect(await svc.createEventResult(ev({ eventSlug: slug, departmentId: C }))).toEqual(ok);
        expect(log).toHaveBeenCalled();
        expect(updateTag).toHaveBeenCalledWith("cms:results");
      }
    } finally {
      state.inject = null;
      log.mockRestore();
    }
    // Not marked, but staleness is re-derived from the fingerprint anyway.
    expect((await only("trophy_tie_resolutions")).stale_at).toBeNull();
    expect((await admin()).trophies.technomedh.currentResolutionStale).toBe(true);
  });
});

describe("Server Action input coercion", () => {
  it("non-string / non-boolean / non-array inputs are coerced or refused, never trusted", async () => {
    const weird = { eventSlug: 5, position: { n: 1 }, departmentId: [A], status: true };
    expect(await actions.createEventResultAction(weird)).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(await actions.createEventResultAction(undefined)).toMatchObject({ ok: false });
    expect(writes()).toEqual([]);

    await svc.createEventResult(ev());
    const id = String((await only("event_results")).id);
    calls.length = 0;
    for (const published of ["true", 1, null, undefined])
      expect(await actions.setEventResultPublishedAction(id, "1", published)).toMatchObject({
        ok: false,
        reason: "invalid",
      });
    expect(await actions.setEventResultPublishedAction(id, 1, true)).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(await actions.setEventResultPublishedAction({ id }, "1", true)).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(await actions.voidEventResultAction(id, "1", ["Wrong"])).toMatchObject({
      ok: false,
      errors: { voidReason: expect.any(String) },
    });
    expect(await actions.setResultsSettingAction("danceResults", 1, "x")).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(
      await actions.recordTieResolutionAction({
        trophy: "technomedh",
        departmentIds: A,
        reason: "Jury",
        publish: "true",
        seenFingerprint: 42,
      }),
    ).toMatchObject({ ok: false });
    expect(writes()).toEqual([]);
    expect(await only("event_results")).toMatchObject({ revision: 1, is_published: false });

    session = null;
    await expect(actions.createEventResultAction(ev())).rejects.toBeInstanceOf(Redirect);
  });
});

describe("public results (req. 7, visibility switches)", () => {
  const SWITCHES = ["publicLeaderboard", "homepageSection", "danceResults", "dancePoints"] as const;
  type Switches = Partial<Record<(typeof SWITCHES)[number], boolean>>;
  const setSwitches = (s: Switches) =>
    owner(
      `update public.results_settings set public_leaderboard_visible = $1, homepage_section_visible = $2,
        dance_results_visible = $3, dance_points_enabled = $4 where id = 1`,
      [!!s.publicLeaderboard, !!s.homepageSection, !!s.danceResults, !!s.dancePoints],
    );
  const ALL_ON = {
    publicLeaderboard: true,
    homepageSection: true,
    danceResults: true,
    dancePoints: true,
  };
  const leaderboard = async () => (await svc.loadPublicLeaderboardResults())!;
  const tieAndDecide = async (publish: boolean) => {
    await publishedFirst("zero-code", A!);
    await publishedFirst("blind-c", B!);
    const { fingerprint } = (await admin()).trophies.technomedh;
    expect(
      await svc.recordTieResolution({
        trophy: "technomedh",
        departmentIds: [B],
        reason: "Jury",
        publish,
        expectedCurrentId: null,
        seenFingerprint: fingerprint,
      }),
    ).toEqual(ok);
  };
  const seed = async () => {
    await publishedFirst("zero-code", A!);
    await svc.createWinnerOnlyResult({
      trophy: "marchpast",
      departmentId: Dd!,
      status: "published",
    });
    await svc.createDancePlacing({ position: "1", departmentId: B!, status: "published" });
    await svc.createDancePoints({ departmentId: B!, points: "40", status: "published" });
  };

  it("all 16 switch combinations: each surface is loaded only while its own switch is ON", async () => {
    await seed();
    for (let mask = 0; mask < 16; mask++) {
      const s = Object.fromEntries(
        SWITCHES.map((k, i) => [k, (mask & (1 << i)) !== 0]),
      ) as Required<Switches>;
      await setSwitches(s);
      calls.length = 0;
      const board = await svc.loadPublicLeaderboardResults();
      const boardReads = calls.map((c) => c.table);
      calls.length = 0;
      const home = await svc.loadHomepageResults();
      const homeReads = calls.map((c) => c.table);
      const label = JSON.stringify(s);

      const dance = s.danceResults
        ? {
            visible: true,
            placings: [{ position: 1, label: expect.any(String), departmentId: B }],
            standings: s.dancePoints
              ? expect.arrayContaining([
                  expect.objectContaining({ departmentId: B, points: 40, rank: 1 }),
                ])
              : null,
            outcome: { kind: "winner", departmentId: B },
          }
        : { visible: false };

      // Leaderboard: null and nothing but the settings row read while OFF.
      if (s.publicLeaderboard) {
        expect(board, label).toMatchObject({
          boards: { technomedh: { outcome: { kind: "winner", departmentId: A } } },
          winnerOnly: { marchpast: Dd },
        });
        expect(board!.dance, label).toEqual(dance);
      } else {
        expect(board, label).toBeNull();
        expect(boardReads, label).toEqual(["results_settings"]);
      }
      // Homepage: same, independent of the leaderboard switch.
      if (s.homepageSection) {
        expect(home, label).toMatchObject({
          winners: { technomedh: { kind: "winner", departmentId: A } },
          winnerOnly: { marchpast: Dd },
        });
        expect(home!.dance, label).toEqual(dance);
        expect(Object.keys(home!), label).toEqual(["winners", "dance", "winnerOnly"]);
      } else {
        expect(home, label).toBeNull();
        expect(homeReads, label).toEqual(["results_settings"]);
      }
      expect(await svc.resultsLeaderboardVisible(), label).toBe(s.publicLeaderboard);
      // Event-detail winners (U-18) and admin data are never affected by any switch.
      expect(await svc.loadPublicEventWinners(), label).toEqual({
        "zero-code": [{ position: 1, departmentId: A }],
      });
      const adminData = await admin();
      expect(adminData.eventResults, label).toHaveLength(1);
      expect(adminData.dancePlacings, label).toHaveLength(1);
      expect(adminData.trophies.technomedh.outcome, label).toMatchObject({ kind: "winner" });
    }
  });

  it("public reads select only public columns, current published decisions, through the Results tags", async () => {
    await tieAndDecide(true);
    await setSwitches(ALL_ON);
    calls.length = 0;
    const board = await leaderboard();
    const home = (await svc.loadHomepageResults())!;
    const winners = (await svc.loadPublicEventWinners())!;
    expect(board.boards.technomedh.outcome).toEqual({
      kind: "resolved-single",
      departmentId: B,
      tied: [A, B],
    });
    expect(home.winners.technomedh).toEqual(board.boards.technomedh.outcome);
    for (const c of calls) {
      expect(c.op).toBe("select");
      // Switches through their own tag (footer / root layout); result data through cms:results.
      expect(c.tags, c.table).toEqual(
        c.table === "results_settings" ? ["cms:results-settings"] : ["cms:results"],
      );
      expect(c.cols).not.toMatch(
        /admin_note|source_|changed_by|void_reason|reason|resolved_by|tied_snapshot|published_at|stale_at/,
      );
      expect(c.table).not.toBe("results_history");
    }
    for (const c of calls.filter((c) => c.table === "trophy_tie_resolutions"))
      expect(c.filters).toEqual(["superseded_at is null", "is_published="]);
    expect(calls.filter((c) => c.table === "event_results").at(-1)!.filters).toEqual([
      "is_published=",
      "voided_at is null",
    ]);
    // No internal ids, versions, notes or settings in any public response.
    const decisionId = String((await only("trophy_tie_resolutions")).id);
    const resultIds = (await rowsOf("event_results")).map((r) => String(r.id));
    for (const data of [board, home, winners]) {
      const json = JSON.stringify(data);
      expect(json).not.toMatch(/Jury|admin|revision|version|resolutionId|settings|fingerprint/i);
      for (const id of [decisionId, ...resultIds]) expect(json).not.toContain(id);
    }
  });

  it("an unpublished, superseded or fingerprint-mismatched decision is never applied publicly", async () => {
    await setSwitches(ALL_ON);
    await tieAndDecide(false);
    expect((await leaderboard()).boards.technomedh.outcome).toMatchObject({ kind: "tie-pending" });

    const first = await only("trophy_tie_resolutions");
    const v = (await owner("select updated_at::text as v from public.trophy_tie_resolutions"))[0]!
      .v as string;
    expect(await svc.setTieResolutionPublished(String(first.id), v, true)).toEqual(ok);
    expect((await leaderboard()).boards.technomedh.outcome).toMatchObject({
      kind: "resolved-single",
      departmentId: B,
    });

    // Superseded by an unpublished decision → nothing applies (the old one is unpublished by the database).
    const { fingerprint } = (await admin()).trophies.technomedh;
    expect(
      await svc.recordTieResolution({
        trophy: "technomedh",
        departmentIds: [A],
        reason: "Re-check",
        expectedCurrentId: String(first.id),
        seenFingerprint: fingerprint,
      }),
    ).toEqual(ok);
    expect((await leaderboard()).boards.technomedh.outcome).toMatchObject({ kind: "tie-pending" });

    // A published current decision whose result set has changed → not applied.
    const current = (await rowsOf("trophy_tie_resolutions", "superseded_at is null"))[0]!;
    const cv = (
      await owner("select updated_at::text as v from public.trophy_tie_resolutions where id = $1", [
        current.id,
      ])
    )[0]!.v as string;
    expect(await svc.setTieResolutionPublished(String(current.id), cv, true)).toEqual(ok);
    expect((await leaderboard()).boards.technomedh.outcome).toMatchObject({
      kind: "resolved-single",
      departmentId: A,
    });
    const draftId = String((await only("event_results", "department_id = $1", [A])).id);
    expect(
      await svc.saveEventResult(
        draftId,
        "1",
        ev({ eventSlug: "zero-code", departmentId: A, adminNote: "note" }),
      ),
    ).toEqual(ok);
    expect((await leaderboard()).boards.technomedh.outcome).toMatchObject({
      kind: "tie-pending",
      tied: [A, B],
    });
    expect((await svc.loadHomepageResults())!.winners.technomedh).toMatchObject({
      kind: "tie-pending",
    });
  });

  it("only published, active, live-event results are public; Dance and winner-only follow their rules", async () => {
    await setSwitches({ publicLeaderboard: true });
    await publishedFirst("zero-code", A!);
    await svc.createEventResult(ev({ eventSlug: "blind-c", departmentId: B })); // draft
    await ownerInsertEvent(REMOVED, C!, true); // removed event, published at database level
    await svc.createWinnerOnlyResult({
      trophy: "marchpast",
      departmentId: Dd!,
      status: "published",
    });
    await svc.createDancePlacing({ position: "1", departmentId: B!, status: "published" });
    expect(await svc.loadPublicEventWinners()).toEqual({
      "zero-code": [{ position: 1, departmentId: A }],
    });
    const data = await leaderboard();
    expect(data.boards.technomedh.outcome).toEqual({ kind: "winner", departmentId: A });
    expect(data.winnerOnly).toEqual({ marchpast: Dd, "best-ambience-decoration": null });
    expect(data.dance).toEqual({ visible: false }); // Dance visibility OFF (U-19)
  });

  it("repository mode or a missing table: no public results", async () => {
    await setSwitches(ALL_ON);
    vi.stubEnv("CMS_CONTENT_SOURCE", "repository");
    expect(await svc.loadPublicLeaderboardResults()).toBeNull();
    expect(await svc.loadHomepageResults()).toBeNull();
    expect(await svc.loadPublicEventWinners()).toBeNull();
    expect(await svc.resultsLeaderboardVisible()).toBe(false);
    expect(calls).toEqual([]);
    vi.stubEnv("CMS_CONTENT_SOURCE", "database");
    state.inject = () => ({ data: null, error: { code: "PGRST205", message: "missing" } });
    expect(await svc.loadPublicLeaderboardResults()).toBeNull();
    expect(await svc.loadHomepageResults()).toBeNull();
    expect(await svc.loadPublicEventWinners()).toBeNull();
    expect(await svc.resultsLeaderboardVisible()).toBe(false);
    expect(await svc.listResultsForAdmin()).toBeNull();
    state.inject = () => ({ data: null, error: { code: "XX000", message: "down" } });
    expect(await svc.resultsLeaderboardVisible()).toBe(false); // never throws
    await expect(svc.loadPublicLeaderboardResults()).rejects.toThrow();
  });

  it("the expected public fingerprint is the one the admin computes", async () => {
    await publishedFirst("zero-code", A!);
    const records = (await admin()).eventResults.map((r) => ({
      id: String(r.id),
      version: String(r.version),
      published: r.is_published === true,
      voided: r.voided_at !== null,
      eventSlug: String(r.event_slug),
      position: Number(r.position),
      departmentId: String(r.department_id),
    }));
    expect((await admin()).trophies.technomedh.fingerprint).toBe(
      await resultSetFingerprint("technomedh", { events: records }),
    );
  });
});

describe("history", () => {
  it("is read-only for the application and written by the database triggers", async () => {
    await svc.createEventResult(ev());
    const history = (await svc.listResultsHistoryForAdmin({ tableName: "event_results" }))!;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ action: "insert", changed_by: "admin" });
    expect(historyInserts()).toEqual([]);
    // Even the service role cannot write it directly.
    const direct = await from("results_history")
      .insert({ table_name: "event_results", record_id: "x", action: "insert", after: {} })
      .select("id");
    expect(direct.error?.message).toMatch(/results_history_direct_insert/);
  });
});
