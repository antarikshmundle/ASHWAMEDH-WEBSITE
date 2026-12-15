import { describe, expect, it } from "vitest";

import { departments } from "@/data/departments";
import {
  freshOutcome,
  prepareTieResolution,
  publicResolution,
  type FreshTrophyState,
  type TieResolutionRequest,
  type TieResolutionRow,
} from "@/lib/tie-resolution";
import {
  resultSetFingerprint,
  type DancePointsRecord,
  type EventResultRecord,
} from "@/lib/trophies";

/**
 * TEST FIXTURES ONLY: which department "wins" what is arbitrary test input, not real results.
 * Events are real live Technomedh inventory slugs.
 */

const [A, B, C] = departments.map((d) => d.id);
const CURRENT_ID = "11111111-2222-4333-8444-555555555555";

const first = (id: string, eventSlug: string, departmentId: string, version = "1") =>
  ({
    id,
    version,
    published: true,
    voided: false,
    eventSlug,
    position: 1,
    departmentId,
  }) satisfies EventResultRecord;

/** A and B tied at 20 points for Technomedh; C has a draft that does not count. */
const tiedState = (): FreshTrophyState => ({
  dancePointsEnabled: false,
  set: {
    events: [
      first("r1", "zero-code", A!),
      first("r2", "blind-c", B!),
      { ...first("r3", "rocketry", C!), published: false },
    ],
  },
});

const request = async (
  over: Partial<TieResolutionRequest> & Record<string, unknown> = {},
  state = tiedState(),
): Promise<TieResolutionRequest> => ({
  trophy: "technomedh",
  departmentIds: [A],
  reason: "  Jury decision  ",
  publish: false,
  expectedCurrentId: null,
  seenFingerprint: await resultSetFingerprint("technomedh", state.set),
  ...over,
});

describe("prepareTieResolution — builds the database call from FRESH data only", () => {
  it("valid single and joint resolutions: snapshot and fingerprint come from the fresh read", async () => {
    const state = tiedState();
    const single = await prepareTieResolution(await request({}, state), state, "admin");
    expect(single.ok).toBe(true);
    if (!single.ok) return;
    expect(single.args).toEqual({
      p_trophy: "technomedh",
      p_expected_current: null,
      p_tied_snapshot: [
        { department_id: A, points: 20 },
        { department_id: B, points: 20 },
      ],
      p_resolved: [A],
      p_fingerprint: await resultSetFingerprint("technomedh", state.set),
      p_reason: "Jury decision",
      p_resolved_by: "admin",
      p_publish: false,
    });
    const joint = await prepareTieResolution(
      await request({ departmentIds: [A, B], publish: true }),
      state,
      "admin",
    );
    expect(joint.ok && joint.args.p_resolved).toEqual([A, B]);
    expect(joint.ok && joint.args.p_publish).toBe(true);
  });

  it("ignores a tampered snapshot, fingerprint or account sent with the request", async () => {
    const state = tiedState();
    const tampered = await request({
      tiedSnapshot: [
        { department_id: A, points: 99 },
        { department_id: C, points: 99 },
      ],
      resultSetFingerprint: "f".repeat(64),
      p_fingerprint: "e".repeat(64),
      resolvedBy: "someone-else",
    });
    const prepared = await prepareTieResolution(tampered, state, "admin");
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.args.p_tied_snapshot).toEqual([
      { department_id: A, points: 20 },
      { department_id: B, points: 20 },
    ]);
    expect(prepared.args.p_fingerprint).toBe(await resultSetFingerprint("technomedh", state.set));
    expect(prepared.args.p_resolved_by).toBe("admin");
  });

  it("rejects an incorrect or missing seen fingerprint as stale", async () => {
    for (const seenFingerprint of ["f".repeat(64), "", null, undefined, 42])
      expect(
        await prepareTieResolution(await request({ seenFingerprint }), tiedState(), "admin"),
      ).toMatchObject({ ok: false, problems: [{ code: "stale" }] });
  });

  it("rejects stale data: the results changed after the admin loaded the form", async () => {
    const seen = await request();
    // Same tie, same totals — but a record was edited (new version): still stale (U-23).
    const edited = tiedState();
    edited.set.events = edited.set.events!.map((r) => (r.id === "r1" ? { ...r, version: "2" } : r));
    expect(await prepareTieResolution(seen, edited, "admin")).toMatchObject({
      ok: false,
      problems: [{ code: "stale" }],
    });
    // The draft got published: C joins the tie.
    const widened = tiedState();
    widened.set.events = widened.set.events!.map((r) => ({ ...r, published: true }));
    expect(await prepareTieResolution(seen, widened, "admin")).toMatchObject({
      ok: false,
      problems: [{ code: "stale" }],
    });
  });

  it("rejects a first place that is not tied (fresh outcome), even with a matching fingerprint", async () => {
    const clear: FreshTrophyState = {
      dancePointsEnabled: false,
      set: { events: [first("r1", "zero-code", A!)] },
    };
    expect(freshOutcome("technomedh", clear).kind).toBe("winner");
    expect(await prepareTieResolution(await request({}, clear), clear, "admin")).toMatchObject({
      ok: false,
      problems: [{ code: "no-tie" }],
    });
    const empty: FreshTrophyState = { dancePointsEnabled: false, set: {} };
    expect(await prepareTieResolution(await request({}, empty), empty, "admin")).toMatchObject({
      ok: false,
      problems: [{ code: "no-tie" }],
    });
  });

  it("rejects departments outside the tie, repeats, no department and a missing reason", async () => {
    const codes = async (over: Partial<TieResolutionRequest>) => {
      const prepared = await prepareTieResolution(await request(over), tiedState(), "admin");
      return prepared.ok ? [] : prepared.problems.map((p) => p.code);
    };
    expect(await codes({ departmentIds: [C] })).toEqual(["not-tied"]);
    expect(await codes({ departmentIds: [A, A] })).toEqual(["duplicate"]);
    expect(await codes({ departmentIds: [] })).toEqual(["no-department"]);
    expect(await codes({ reason: "   " })).toEqual(["reason-required"]);
  });

  it("rejects non-resolvable trophies and a malformed expected-current id; passes a valid one through", async () => {
    for (const trophy of ["marchpast", "best-ambience-decoration", "overall", 1])
      expect(
        await prepareTieResolution(await request({ trophy }), tiedState(), "admin"),
      ).toMatchObject({ ok: false, problems: [{ code: "invalid-trophy" }] });
    for (const expectedCurrentId of ["not-a-uuid", 7, undefined])
      expect(
        await prepareTieResolution(await request({ expectedCurrentId }), tiedState(), "admin"),
      ).toMatchObject({ ok: false, problems: [{ code: "invalid-version" }] });
    const prepared = await prepareTieResolution(
      await request({ expectedCurrentId: CURRENT_ID }),
      tiedState(),
      "admin",
    );
    // The version check itself happens in the database (cms_version_conflict).
    expect(prepared.ok && prepared.args.p_expected_current).toBe(CURRENT_ID);
  });

  it("Cultural Dance: a points tie can be resolved; with points OFF there is never a tie", async () => {
    const points = (id: string, departmentId: string, value: number): DancePointsRecord => ({
      id,
      version: "1",
      published: true,
      voided: false,
      departmentId,
      points: value,
    });
    const state: FreshTrophyState = {
      dancePointsEnabled: true,
      set: { dancePoints: [points("p1", A!, 80), points("p2", B!, 80), points("p3", C!, 70)] },
    };
    const seenFingerprint = await resultSetFingerprint("cultural-dance", state.set);
    const prepared = await prepareTieResolution(
      await request({ trophy: "cultural-dance", seenFingerprint }),
      state,
      "admin",
    );
    expect(prepared.ok && prepared.args.p_tied_snapshot).toEqual([
      { department_id: A, points: 80 },
      { department_id: B, points: 80 },
    ]);
    expect(
      await prepareTieResolution(
        await request({ trophy: "cultural-dance", seenFingerprint }),
        { ...state, dancePointsEnabled: false },
        "admin",
      ),
    ).toMatchObject({ ok: false, problems: [{ code: "no-tie" }] });
  });
});

describe("publicResolution — only the current, published decision for the current result set", () => {
  const FP = "a".repeat(64);
  const row = (over: Partial<TieResolutionRow>): TieResolutionRow => ({
    id: "current",
    trophy: "technomedh",
    resolved_department_ids: [A!],
    result_set_fingerprint: FP,
    is_published: true,
    superseded_at: null,
    ...over,
  });

  it("returns the current published decision whose fingerprint matches", () => {
    const rows = [
      row({ id: "old", is_published: false, superseded_at: "2026-12-01T00:00:00Z" }),
      row({}),
    ];
    expect(publicResolution(rows, "technomedh", FP)?.id).toBe("current");
  });

  it("never returns a superseded, unpublished, stale or other-trophy decision", () => {
    // A superseded row (even if a stale copy still says published) is never applied.
    expect(
      publicResolution(
        [row({ id: "old", superseded_at: new Date("2026-12-01T00:00:00Z") })],
        "technomedh",
        FP,
      ),
    ).toBeNull();
    expect(publicResolution([row({ is_published: false })], "technomedh", FP)).toBeNull();
    expect(publicResolution([row({})], "technomedh", "b".repeat(64))).toBeNull();
    expect(publicResolution([row({ trophy: "sports" })], "technomedh", FP)).toBeNull();
    expect(publicResolution([], "technomedh", FP)).toBeNull();
  });

  it("returns nothing if more than one row looks current (never picks arbitrarily)", () => {
    expect(publicResolution([row({ id: "x" }), row({ id: "y" })], "technomedh", FP)).toBeNull();
  });
});
