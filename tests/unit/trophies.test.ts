import { describe, expect, it } from "vitest";

import { departments, type DepartmentId } from "@/data/departments";
import { eventInventory } from "@/data/events/inventory";
import * as trophies from "@/lib/trophies";
import {
  DANCE_POSITION_LABELS,
  DANCE_POSITIONS,
  EVENT_POINT_TROPHIES,
  EVENT_POSITION_POINTS,
  RESULTS_SETTINGS_DEFAULTS,
  TROPHIES,
  TROPHY_KINDS,
  WINNER_ONLY_TROPHIES,
  canonicalResultSet,
  dancePointsTotals,
  danceSettingsOf,
  danceStandings,
  danceTrophyOutcome,
  eventTrophy,
  eventTrophyOutcome,
  eventTrophyStandings,
  eventTrophyTotals,
  homepageSectionEnabled,
  isValidDancePoints,
  publicDanceView,
  publicLeaderboardEnabled,
  publishedDancePlacings,
  rankDepartments,
  resultSetFingerprint,
  resultState,
  validateDancePlacings,
  validateDancePoints,
  validateEventResults,
  validateTieResolution,
  validateWinnerOnlyResults,
  winnerOnlyWinner,
  type DancePlacingRecord,
  type DancePointsRecord,
  type EventResultRecord,
  type ResultsVisibilitySettings,
  type TieResolution,
  type WinnerOnlyRecord,
} from "@/lib/trophies";

/*
 * TEST FIXTURES ONLY. Events and departments are taken from the real inventory and department
 * master by position; which department "wins" what, the Dance points values and the record IDs /
 * versions are arbitrary test input — not real results. "hackathon" is a documented REMOVED event
 * (decisions-log INV-03e).
 */
const D = departments.map((d) => d.id) as DepartmentId[];
const slugsOf = (vertical: string) =>
  eventInventory.filter((e) => e.category === vertical).map((e) => e.slug as string);
const TECH = slugsOf("technomedh");
const CULT = slugsOf("cultural");
const SPORT = slugsOf("sports");
const REMOVED_EVENT = "hackathon";

let seq = 0;
const base = (
  over: Partial<{ id: string; version: string; published: boolean; voided: boolean }>,
) => ({
  id: `test-${++seq}`,
  version: "v1",
  published: true,
  voided: false,
  ...over,
});
const ev = (
  eventSlug: string,
  position: number,
  departmentId: string,
  over: Partial<EventResultRecord> = {},
): EventResultRecord => ({ ...base(over), eventSlug, position, departmentId, ...over });
const placing = (
  position: number,
  departmentId: string,
  over: Partial<DancePlacingRecord> = {},
): DancePlacingRecord => ({ ...base(over), position, departmentId, ...over });
const pts = (
  departmentId: string,
  points: number,
  over: Partial<DancePointsRecord> = {},
): DancePointsRecord => ({ ...base(over), departmentId, points, ...over });
const win = (
  trophy: string,
  departmentId: string,
  over: Partial<WinnerOnlyRecord> = {},
): WinnerOnlyRecord => ({ ...base(over), trophy, departmentId, ...over });

const codes = (problems: { code: string }[]) => problems.map((p) => p.code);
const pointsOf = (totals: ReadonlyMap<DepartmentId, number>) => D.map((id) => totals.get(id));

describe("trophy categories", () => {
  it("has exactly six independent trophies and no overall championship", () => {
    expect(TROPHIES).toEqual([
      "technomedh",
      "cultural-events",
      "cultural-dance",
      "sports",
      "marchpast",
      "best-ambience-decoration",
    ]);
    expect(TROPHIES as readonly string[]).not.toContain("overall");
    expect(Object.keys(TROPHY_KINDS).sort()).toEqual([...TROPHIES].sort());
  });

  it("exposes no automatic joint-winner helper (R1 correction)", () => {
    expect("jointWinners" in trophies).toBe(false);
  });

  it("maps every live inventory event to the trophy of its vertical", () => {
    const expected = { technomedh: "technomedh", cultural: "cultural-events", sports: "sports" };
    for (const e of eventInventory) expect(eventTrophy(e.slug)).toBe(expected[e.category]);
    expect([TECH.length, CULT.length, SPORT.length]).toEqual([14, 14, 11]);
  });

  it("does not map removed or unknown events", () => {
    expect(eventTrophy(REMOVED_EVENT)).toBeUndefined();
    expect(eventTrophy("not-an-event")).toBeUndefined();
    expect(eventTrophy(null)).toBeUndefined();
  });
});

describe("result state", () => {
  it("distinguishes draft, published and voided", () => {
    expect(resultState(ev(TECH[0]!, 1, D[0]!, { published: false }))).toBe("draft");
    expect(resultState(ev(TECH[0]!, 1, D[0]!))).toBe("published");
    expect(resultState(ev(TECH[0]!, 1, D[0]!, { voided: true, published: false }))).toBe("voided");
  });
});

describe("event scoring (20 / 10)", () => {
  it("awards 20 for 1st and 10 for 2nd", () => {
    expect(EVENT_POSITION_POINTS).toEqual({ 1: 20, 2: 10 });
    const totals = eventTrophyTotals("technomedh", [
      ev(TECH[0]!, 1, D[3]!),
      ev(TECH[0]!, 2, D[5]!),
    ]);
    expect(totals.get(D[3]!)).toBe(20);
    expect(totals.get(D[5]!)).toBe(10);
  });

  it("gives full points to every department sharing a position", () => {
    const totals = eventTrophyTotals("cultural-events", [
      ev(CULT[0]!, 1, D[0]!),
      ev(CULT[0]!, 1, D[1]!),
      ev(CULT[0]!, 1, D[2]!),
      ev(CULT[1]!, 2, D[3]!),
      ev(CULT[1]!, 2, D[4]!),
    ]);
    expect(pointsOf(totals).slice(0, 5)).toEqual([20, 20, 20, 10, 10]);
  });

  it("allows a joint 1st together with a separate 2nd", () => {
    const records = [ev(SPORT[0]!, 1, D[0]!), ev(SPORT[0]!, 1, D[1]!), ev(SPORT[0]!, 2, D[2]!)];
    expect(validateEventResults("sports", records)).toEqual([]);
    expect(pointsOf(eventTrophyTotals("sports", records)).slice(0, 3)).toEqual([20, 20, 10]);
  });

  it("allows any number of departments to share a position", () => {
    const records = D.map((id) => ev(TECH[0]!, 1, id));
    expect(validateEventResults("technomedh", records)).toEqual([]);
    expect(pointsOf(eventTrophyTotals("technomedh", records))).toEqual(Array(14).fill(20));
  });

  it("credits the winning department, not the organiser", () => {
    const event = eventInventory.find((e) => e.category === "technomedh")!;
    const organiser = departments.find((d) => d.name === event.department)!.id;
    const winner = D.find((id) => id !== organiser)!;
    const totals = eventTrophyTotals("technomedh", [ev(event.slug, 1, winner)]);
    expect(totals.get(winner)).toBe(20);
    expect(totals.get(organiser)).toBe(0);
  });

  it("keeps a separate total per trophy", () => {
    const records = [ev(TECH[0]!, 1, D[0]!), ev(CULT[0]!, 2, D[0]!), ev(SPORT[0]!, 1, D[1]!)];
    expect(eventTrophyTotals("technomedh", records).get(D[0]!)).toBe(20);
    expect(eventTrophyTotals("cultural-events", records).get(D[0]!)).toBe(10);
    expect(eventTrophyTotals("sports", records).get(D[0]!)).toBe(0);
    expect(eventTrophyTotals("sports", records).get(D[1]!)).toBe(20);
  });

  it("counts only published, non-voided results", () => {
    const totals = eventTrophyTotals("sports", [
      ev(SPORT[0]!, 1, D[0]!, { published: false }),
      ev(SPORT[1]!, 1, D[1]!, { voided: true, published: false }),
      ev(SPORT[2]!, 1, D[2]!, { voided: true, published: true }),
      ev(SPORT[3]!, 2, D[3]!),
    ]);
    expect(pointsOf(totals).slice(0, 4)).toEqual([0, 0, 0, 10]);
  });

  it("includes all 14 departments, with 0 for those without results", () => {
    for (const trophy of EVENT_POINT_TROPHIES) {
      const totals = eventTrophyTotals(trophy, []);
      expect(totals.size).toBe(14);
      expect(pointsOf(totals)).toEqual(Array(14).fill(0));
      expect(eventTrophyStandings(trophy, [])).toHaveLength(14);
    }
  });

  it("excludes removed, unknown and other-trophy events from totals", () => {
    const totals = eventTrophyTotals("technomedh", [
      ev(REMOVED_EVENT, 1, D[0]!),
      ev("not-an-event", 1, D[1]!),
      ev(CULT[0]!, 1, D[2]!),
    ]);
    expect(pointsOf(totals)).toEqual(Array(14).fill(0));
  });

  it("excludes rows that break the one-position-per-department rule", () => {
    const totals = eventTrophyTotals("technomedh", [
      ev(TECH[0]!, 1, D[0]!),
      ev(TECH[0]!, 2, D[0]!),
      ev(TECH[1]!, 2, D[1]!),
    ]);
    expect(totals.get(D[0]!)).toBe(0);
    expect(totals.get(D[1]!)).toBe(10);
  });
});

describe("event result validation", () => {
  it("rejects removed and unknown events (A-9)", () => {
    const problems = validateEventResults("technomedh", [
      ev(REMOVED_EVENT, 1, D[0]!),
      ev("not-an-event", 1, D[1]!),
    ]);
    expect(problems.map((p) => [p.index, p.code])).toEqual([
      [0, "unknown-event"],
      [1, "unknown-event"],
    ]);
  });

  it("rejects an event of another trophy", () => {
    expect(codes(validateEventResults("technomedh", [ev(SPORT[0]!, 1, D[0]!)]))).toEqual([
      "wrong-trophy",
    ]);
  });

  it("rejects positions other than 1st and 2nd and unknown departments", () => {
    for (const position of [0, 3, 1.5, Number.NaN])
      expect(codes(validateEventResults("technomedh", [ev(TECH[0]!, position, D[0]!)]))).toEqual([
        "invalid-position",
      ]);
    expect(codes(validateEventResults("technomedh", [ev(TECH[0]!, 1, "first-year")]))).toEqual([
      "unknown-department",
    ]);
  });

  it("rejects a department holding both 1st and 2nd in one event", () => {
    const problems = validateEventResults("technomedh", [
      ev(TECH[0]!, 1, D[0]!),
      ev(TECH[0]!, 2, D[0]!),
    ]);
    expect(problems.map((p) => [p.index, p.code])).toEqual([
      [0, "duplicate-department"],
      [1, "duplicate-department"],
    ]);
  });

  it("rejects an exact duplicate entry", () => {
    expect(
      codes(validateEventResults("technomedh", [ev(TECH[0]!, 1, D[0]!), ev(TECH[0]!, 1, D[0]!)])),
    ).toEqual(["duplicate-department", "duplicate-department"]);
  });

  it("counts drafts for uniqueness but ignores voided records", () => {
    const draftClash = [ev(TECH[0]!, 1, D[0]!), ev(TECH[0]!, 2, D[0]!, { published: false })];
    expect(codes(validateEventResults("technomedh", draftClash))).toContain("duplicate-department");
    const corrected = [
      ev(TECH[0]!, 1, D[0]!, { voided: true, published: false }),
      ev(TECH[0]!, 2, D[0]!),
    ];
    expect(validateEventResults("technomedh", corrected)).toEqual([]);
  });

  it("allows the same department in different events", () => {
    expect(
      validateEventResults("technomedh", [ev(TECH[0]!, 1, D[0]!), ev(TECH[1]!, 1, D[0]!)]),
    ).toEqual([]);
  });
});

describe("ranking", () => {
  it("uses standard competition ranking; 2nd / 3rd ties are shared ranks", () => {
    const totals = new Map<DepartmentId, number>([
      [D[5]!, 40],
      [D[1]!, 20],
      [D[9]!, 20],
      [D[0]!, 10],
    ]);
    const s = rankDepartments(totals);
    expect(s.slice(0, 4).map((r) => [r.departmentId, r.rank, r.points])).toEqual([
      [D[5], 1, 40],
      [D[1], 2, 20],
      [D[9], 2, 20],
      [D[0], 4, 10],
    ]);
    expect(s.slice(4).every((r) => r.rank === 5 && r.points === 0)).toBe(true);
  });

  it("does not need a resolution for tied 2nd places", () => {
    const records = [
      ev(TECH[0]!, 1, D[0]!),
      ev(TECH[1]!, 1, D[0]!),
      ev(TECH[2]!, 1, D[1]!),
      ev(TECH[3]!, 1, D[2]!),
    ];
    expect(eventTrophyOutcome("technomedh", records)).toEqual({
      kind: "winner",
      departmentId: D[0],
      staleResolutionId: null,
    });
    const s = eventTrophyStandings("technomedh", records);
    expect(s[1]!.rank).toBe(2);
    expect(s[2]!.rank).toBe(2);
  });
});

describe("trophy outcome and manual tie resolution", () => {
  const tiedRecords = () => [
    ev(CULT[0]!, 1, D[6]!),
    ev(CULT[1]!, 1, D[7]!),
    ev(CULT[2]!, 2, D[8]!),
  ];

  it("has no result while nothing counts", () => {
    expect(eventTrophyOutcome("sports", [])).toEqual({
      kind: "no-result",
      staleResolutionId: null,
    });
    expect(eventTrophyOutcome("sports", [ev(SPORT[0]!, 1, D[0]!, { published: false })]).kind).toBe(
      "no-result",
    );
  });

  it("returns a single winner when first place is clear", () => {
    expect(eventTrophyOutcome("sports", [ev(SPORT[0]!, 1, D[10]!)])).toEqual({
      kind: "winner",
      departmentId: D[10],
      staleResolutionId: null,
    });
  });

  it("marks a tied first place as pending — never automatic joint winners", () => {
    expect(eventTrophyOutcome("cultural-events", tiedRecords())).toEqual({
      kind: "tie-pending",
      tied: [D[6], D[7]],
      points: 20,
      staleResolutionId: null,
    });
  });

  it("applies a valid single-winner resolution", async () => {
    const records = tiedRecords();
    const fp = await resultSetFingerprint("cultural-events", { events: records });
    const resolution: TieResolution = {
      id: "res-1",
      trophy: "cultural-events",
      departmentIds: [D[7]!],
      resultSetFingerprint: fp,
    };
    expect(
      eventTrophyOutcome("cultural-events", records, { resolution, currentFingerprint: fp }),
    ).toEqual({
      kind: "resolved-single",
      departmentId: D[7],
      tied: [D[6], D[7]],
      resolutionId: "res-1",
    });
  });

  it("applies a valid joint-award resolution", async () => {
    const records = tiedRecords();
    const fp = await resultSetFingerprint("cultural-events", { events: records });
    const resolution: TieResolution = {
      id: "res-2",
      trophy: "cultural-events",
      departmentIds: [D[6]!, D[7]!],
      resultSetFingerprint: fp,
    };
    expect(
      eventTrophyOutcome("cultural-events", records, { resolution, currentFingerprint: fp }),
    ).toEqual({
      kind: "resolved-joint",
      departmentIds: [D[6], D[7]],
      tied: [D[6], D[7]],
      resolutionId: "res-2",
    });
  });

  it("reports a resolution as stale when the result set changed, even with the same tie", async () => {
    const before = tiedRecords();
    const fp = await resultSetFingerprint("cultural-events", { events: before });
    // A new draft result: totals and tie unchanged, result set changed.
    const after = [...before, ev(CULT[3]!, 2, D[9]!, { published: false })];
    const now = await resultSetFingerprint("cultural-events", { events: after });
    const resolution: TieResolution = {
      id: "res-3",
      trophy: "cultural-events",
      departmentIds: [D[6]!],
      resultSetFingerprint: fp,
    };
    expect(
      eventTrophyOutcome("cultural-events", after, { resolution, currentFingerprint: now }),
    ).toEqual({ kind: "tie-pending", tied: [D[6], D[7]], points: 20, staleResolutionId: "res-3" });
  });

  it("reports a stale resolution when the tie has gone", async () => {
    const records = [...tiedRecords(), ev(CULT[3]!, 2, D[6]!)];
    const resolution: TieResolution = {
      id: "res-4",
      trophy: "cultural-events",
      departmentIds: [D[7]!],
      resultSetFingerprint: "old",
    };
    const now = await resultSetFingerprint("cultural-events", { events: records });
    expect(
      eventTrophyOutcome("cultural-events", records, { resolution, currentFingerprint: now }),
    ).toEqual({ kind: "winner", departmentId: D[6], staleResolutionId: "res-4" });
  });

  it("ignores a resolution choosing departments outside the tie", async () => {
    const records = tiedRecords();
    const fp = await resultSetFingerprint("cultural-events", { events: records });
    const resolution: TieResolution = {
      id: "res-5",
      trophy: "cultural-events",
      departmentIds: [D[0]!],
      resultSetFingerprint: fp,
    };
    expect(
      eventTrophyOutcome("cultural-events", records, { resolution, currentFingerprint: fp }).kind,
    ).toBe("tie-pending");
  });

  it("ignores a resolution of another trophy", async () => {
    const records = tiedRecords();
    const fp = await resultSetFingerprint("cultural-events", { events: records });
    const resolution: TieResolution = {
      id: "res-6",
      trophy: "technomedh",
      departmentIds: [D[6]!],
      resultSetFingerprint: fp,
    };
    expect(
      eventTrophyOutcome("cultural-events", records, { resolution, currentFingerprint: fp }),
    ).toMatchObject({ kind: "tie-pending", staleResolutionId: null });
  });

  it("validates a resolution: tie required, tied departments only, reason mandatory", () => {
    const pending = eventTrophyOutcome("cultural-events", tiedRecords());
    expect(
      validateTieResolution(pending, { departmentIds: [D[6]], reason: "Jury decision" }),
    ).toEqual([]);
    expect(
      validateTieResolution(pending, { departmentIds: [D[6], D[7]], reason: "Jury decision" }),
    ).toEqual([]);
    expect(codes(validateTieResolution(pending, { departmentIds: [D[6]], reason: "  " }))).toEqual([
      "reason-required",
    ]);
    expect(codes(validateTieResolution(pending, { departmentIds: [], reason: "x" }))).toEqual([
      "no-department",
    ]);
    expect(codes(validateTieResolution(pending, { departmentIds: [D[0]], reason: "x" }))).toEqual([
      "not-tied",
    ]);
    expect(
      codes(validateTieResolution(pending, { departmentIds: [D[6], D[6]], reason: "x" })),
    ).toEqual(["duplicate"]);
    expect(
      codes(validateTieResolution(pending, { departmentIds: [D[6]], reason: "x".repeat(501) })),
    ).toEqual(["reason-too-long"]);
    const clear = eventTrophyOutcome("sports", [ev(SPORT[0]!, 1, D[0]!)]);
    expect(codes(validateTieResolution(clear, { departmentIds: [D[0]], reason: "x" }))).toEqual([
      "no-tie",
    ]);
  });
});

describe("result-set fingerprint (U-23)", () => {
  const records = () => [
    ev(TECH[0]!, 1, D[0]!, { id: "a", version: "1" }),
    ev(TECH[1]!, 1, D[1]!, { id: "b", version: "1" }),
    ev(TECH[2]!, 2, D[2]!, { id: "c", version: "1", published: false }),
    ev(TECH[3]!, 2, D[3]!, { id: "d", version: "1", voided: true, published: false }),
  ];
  const fp = (events: EventResultRecord[]) => resultSetFingerprint("technomedh", { events });

  it("is deterministic and independent of input order", async () => {
    const r = records();
    expect(await fp(r)).toBe(await fp([...r].reverse()));
    expect(await fp(r)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("includes draft and voided records", async () => {
    const r = records();
    expect(await fp(r)).not.toBe(await fp(r.filter((x) => x.id !== "c")));
    expect(await fp(r)).not.toBe(await fp(r.filter((x) => x.id !== "d")));
  });

  it("changes on create, edit, publish, unpublish and void", async () => {
    const r = records();
    const original = await fp(r);
    const variants: EventResultRecord[][] = [
      [...r, ev(TECH[4]!, 2, D[4]!, { id: "e", version: "1", published: false })], // create
      r.map((x) => (x.id === "a" ? { ...x, departmentId: D[5]!, version: "2" } : x)), // edit
      r.map((x) => (x.id === "c" ? { ...x, published: true, version: "2" } : x)), // publish
      r.map((x) => (x.id === "a" ? { ...x, published: false, version: "2" } : x)), // unpublish
      r.map((x) => (x.id === "b" ? { ...x, voided: true, published: false, version: "2" } : x)), // void
    ];
    for (const v of variants) expect(await fp(v)).not.toBe(original);
  });

  it("uses content as well as the version marker", async () => {
    const r = records();
    // Same version string, different content → still a different fingerprint.
    const sameVersion = r.map((x) => (x.id === "a" ? { ...x, departmentId: D[6]! } : x));
    expect(await fp(sameVersion)).not.toBe(await fp(r));
    // Same content, new version (e.g. an edit of an admin-only field) → different fingerprint.
    const newVersion = r.map((x) => (x.id === "a" ? { ...x, version: "2" } : x));
    expect(await fp(newVersion)).not.toBe(await fp(r));
  });

  it("changes even when the totals stay identical", async () => {
    const r = records();
    // Swap the 1st places between two departments: totals per department are unchanged.
    const swapped = r.map((x) =>
      x.id === "a"
        ? { ...x, departmentId: D[1]!, version: "2" }
        : x.id === "b"
          ? { ...x, departmentId: D[0]!, version: "2" }
          : x,
    );
    expect(pointsOf(eventTrophyTotals("technomedh", swapped))).toEqual(
      pointsOf(eventTrophyTotals("technomedh", r)),
    );
    expect(await fp(swapped)).not.toBe(await fp(r));
  });

  it("is not affected by another trophy's results", async () => {
    const r = records();
    const withSports = [
      ...r,
      ev(SPORT[0]!, 1, D[9]!),
      ev(CULT[0]!, 1, D[9]!, { published: false }),
    ];
    expect(await fp(withSports)).toBe(await fp(r));
    // The same holds for the canonical form.
    expect(canonicalResultSet("technomedh", { events: withSports })).toBe(
      canonicalResultSet("technomedh", { events: r }),
    );
  });

  it("keeps a resolution valid when only another trophy changes", async () => {
    const tech = [ev(TECH[0]!, 1, D[0]!), ev(TECH[1]!, 1, D[1]!)];
    const fpBefore = await resultSetFingerprint("technomedh", { events: tech });
    const resolution: TieResolution = {
      id: "res-x",
      trophy: "technomedh",
      departmentIds: [D[0]!],
      resultSetFingerprint: fpBefore,
    };
    const all = [...tech, ev(SPORT[0]!, 1, D[2]!), ev(CULT[0]!, 2, D[3]!)];
    const fpNow = await resultSetFingerprint("technomedh", { events: all });
    expect(
      eventTrophyOutcome("technomedh", all, { resolution, currentFingerprint: fpNow }).kind,
    ).toBe("resolved-single");
  });

  it("covers both Dance placings and points, and only those", async () => {
    const placings = [placing(1, D[0]!, { id: "p1" })];
    const points = [pts(D[0]!, 50, { id: "q1" })];
    const baseline = await resultSetFingerprint("cultural-dance", {
      dancePlacings: placings,
      dancePoints: points,
    });
    expect(
      await resultSetFingerprint("cultural-dance", { dancePlacings: placings, dancePoints: [] }),
    ).not.toBe(baseline);
    expect(
      await resultSetFingerprint("cultural-dance", { dancePlacings: [], dancePoints: points }),
    ).not.toBe(baseline);
    expect(
      await resultSetFingerprint("cultural-dance", {
        dancePlacings: placings,
        dancePoints: points,
        events: [ev(CULT[0]!, 1, D[1]!)],
      }),
    ).toBe(baseline);
    expect(
      await resultSetFingerprint("cultural-dance", {
        dancePlacings: [placing(1, D[0]!, { id: "p1", voided: true, published: false })],
        dancePoints: points,
      }),
    ).not.toBe(baseline);
  });
});

describe("Cultural Dance", () => {
  it("has four positions with their labels", () => {
    expect(DANCE_POSITIONS).toEqual([1, 2, 3, 4]);
    expect(DANCE_POSITION_LABELS).toEqual({
      1: "Winner",
      2: "Runner-up",
      3: "2nd Runner-up",
      4: "3rd Runner-up",
    });
    expect(eventInventory.some((e) => /dance/i.test(e.slug))).toBe(false);
  });

  it("accepts partial, unique placings", () => {
    expect(validateDancePlacings([placing(1, D[0]!), placing(3, D[1]!)])).toEqual([]);
  });

  it("rejects invalid positions and unknown departments", () => {
    for (const position of [0, 5, 2.5])
      expect(codes(validateDancePlacings([placing(position, D[0]!)]))).toEqual([
        "invalid-position",
      ]);
    expect(codes(validateDancePlacings([placing(1, "first-year")]))).toEqual([
      "unknown-department",
    ]);
  });

  it("allows one department per position and one position per department", () => {
    expect(codes(validateDancePlacings([placing(1, D[0]!), placing(1, D[1]!)]))).toEqual([
      "duplicate-position",
      "duplicate-position",
    ]);
    expect(codes(validateDancePlacings([placing(1, D[0]!), placing(2, D[0]!)]))).toEqual([
      "duplicate-department",
      "duplicate-department",
    ]);
    expect(
      validateDancePlacings([
        placing(1, D[0]!, { voided: true, published: false }),
        placing(1, D[1]!),
      ]),
    ).toEqual([]);
  });

  it("shows only published, non-voided placings, in position order", () => {
    const shown = publishedDancePlacings([
      placing(3, D[2]!),
      placing(1, D[0]!),
      placing(2, D[1]!, { published: false }),
      placing(4, D[3]!, { voided: true, published: false }),
    ]);
    expect(shown.map((p) => [p.position, p.label, p.departmentId])).toEqual([
      [1, "Winner", D[0]],
      [3, "2nd Runner-up", D[2]],
    ]);
  });

  it("accepts Dance points 0 and 100 and rejects values outside or fractions", () => {
    expect(isValidDancePoints(0)).toBe(true);
    expect(isValidDancePoints(100)).toBe(true);
    for (const bad of [-1, 101, 2.5, 99.9, Number.NaN, Number.POSITIVE_INFINITY, "50"])
      expect(isValidDancePoints(bad)).toBe(false);
    expect(validateDancePoints([pts(D[0]!, 0), pts(D[1]!, 100)])).toEqual([]);
    expect(codes(validateDancePoints([pts(D[0]!, 100.5)]))).toEqual(["invalid-points"]);
    expect(codes(validateDancePoints([pts(D[0]!, -1)]))).toEqual(["invalid-points"]);
  });

  it("allows at most one Dance points entry per department", () => {
    expect(
      codes(validateDancePoints([pts(D[0]!, 10), pts(D[0]!, 20, { published: false })])),
    ).toEqual(["duplicate-department", "duplicate-department"]);
    expect(
      validateDancePoints([pts(D[0]!, 10, { voided: true, published: false }), pts(D[0]!, 20)]),
    ).toEqual([]);
  });

  it("counts only published, non-voided, valid points; all 14 departments shown", () => {
    const totals = dancePointsTotals([
      pts(D[0]!, 40),
      pts(D[1]!, 30, { published: false }),
      pts(D[2]!, 90, { voided: true, published: false }),
      pts(D[3]!, 101),
    ]);
    expect(pointsOf(totals).slice(0, 4)).toEqual([40, 0, 0, 0]);
    expect(danceStandings([])).toHaveLength(14);
  });

  describe("trophy holder", () => {
    const placings = [placing(1, D[4]!), placing(2, D[5]!)];

    it("Points OFF: the published Winner holds the trophy, points are ignored", () => {
      expect(danceTrophyOutcome(false, placings, [pts(D[5]!, 100)])).toEqual({
        kind: "winner",
        departmentId: D[4],
        staleResolutionId: null,
      });
      expect(danceTrophyOutcome(false, [placing(1, D[4]!, { published: false })], []).kind).toBe(
        "no-result",
      );
      expect(danceTrophyOutcome(false, [placing(2, D[5]!)], []).kind).toBe("no-result");
    });

    it("Points ON: the highest published points hold the trophy", () => {
      expect(
        danceTrophyOutcome(true, placings, [
          pts(D[5]!, 80),
          pts(D[4]!, 70),
          pts(D[6]!, 95, { published: false }),
        ]),
      ).toEqual({ kind: "winner", departmentId: D[5], staleResolutionId: null });
      expect(danceTrophyOutcome(true, placings, []).kind).toBe("no-result");
    });

    it("Points ON: a tie at the top requires manual resolution", async () => {
      const points = [pts(D[7]!, 80), pts(D[2]!, 80), pts(D[3]!, 60)];
      expect(danceTrophyOutcome(true, placings, points)).toEqual({
        kind: "tie-pending",
        tied: [D[2], D[7]],
        points: 80,
        staleResolutionId: null,
      });
      const fp = await resultSetFingerprint("cultural-dance", {
        dancePlacings: placings,
        dancePoints: points,
      });
      const resolution: TieResolution = {
        id: "dance-res",
        trophy: "cultural-dance",
        departmentIds: [D[7]!],
        resultSetFingerprint: fp,
      };
      expect(
        danceTrophyOutcome(true, placings, points, { resolution, currentFingerprint: fp }).kind,
      ).toBe("resolved-single");
      // A changed placing makes the resolution stale even though points are unchanged.
      const changed = [...placings, placing(3, D[8]!, { published: false })];
      const fpNow = await resultSetFingerprint("cultural-dance", {
        dancePlacings: changed,
        dancePoints: points,
      });
      expect(
        danceTrophyOutcome(true, changed, points, { resolution, currentFingerprint: fpNow }),
      ).toMatchObject({ kind: "tie-pending", staleResolutionId: "dance-res" });
    });

    describe("A-3: no trophy holder while the highest published Dance points are 0", () => {
      const none = { kind: "no-result", staleResolutionId: null };

      it("Points ON, no published entries → no result", () => {
        expect(danceTrophyOutcome(true, placings, [])).toEqual(none);
        expect(danceTrophyOutcome(true, placings, [pts(D[0]!, 50, { published: false })])).toEqual(
          none,
        );
      });

      it("Points ON, one published zero-point entry → no result, not a winner", () => {
        expect(danceTrophyOutcome(true, placings, [pts(D[0]!, 0)])).toEqual(none);
        // A higher DRAFT entry does not count either.
        expect(
          danceTrophyOutcome(true, placings, [pts(D[0]!, 0), pts(D[1]!, 40, { published: false })]),
        ).toEqual(none);
      });

      it("Points ON, several published zero-point entries → no result, never a tie", () => {
        expect(
          danceTrophyOutcome(true, placings, [pts(D[0]!, 0), pts(D[1]!, 0), pts(D[2]!, 0)]),
        ).toEqual(none);
      });

      it("a stored decision on a zero-point tie no longer applies and is reported as stale", async () => {
        const points = [pts(D[0]!, 0), pts(D[1]!, 0)];
        const fp = await resultSetFingerprint("cultural-dance", {
          dancePlacings: placings,
          dancePoints: points,
        });
        const resolution: TieResolution = {
          id: "zero-res",
          trophy: "cultural-dance",
          departmentIds: [D[0]!, D[1]!],
          resultSetFingerprint: fp,
        };
        expect(
          danceTrophyOutcome(true, placings, points, { resolution, currentFingerprint: fp }),
        ).toEqual({ kind: "no-result", staleResolutionId: "zero-res" });
      });

      it("Points ON, a positive single leader still wins (zero entries alongside)", () => {
        expect(
          danceTrophyOutcome(true, placings, [pts(D[0]!, 0), pts(D[1]!, 1), pts(D[2]!, 0)]),
        ).toEqual({ kind: "winner", departmentId: D[1], staleResolutionId: null });
      });

      it("Points ON, positive tied leaders still need a decision", () => {
        expect(
          danceTrophyOutcome(true, placings, [pts(D[3]!, 30), pts(D[1]!, 30), pts(D[2]!, 0)]),
        ).toEqual({ kind: "tie-pending", tied: [D[1], D[3]], points: 30, staleResolutionId: null });
      });

      it("Points OFF: the published Winner placing still decides, zero points are ignored", () => {
        expect(danceTrophyOutcome(false, placings, [pts(D[0]!, 0), pts(D[1]!, 0)])).toEqual({
          kind: "winner",
          departmentId: D[4],
          staleResolutionId: null,
        });
      });
    });
  });

  describe("public view and independent settings", () => {
    const placings = [placing(1, D[0]!), placing(2, D[1]!), placing(3, D[2]!), placing(4, D[3]!)];
    const points = [pts(D[1]!, 90)];

    it("hides Dance when visibility is OFF, whatever the points setting", () => {
      for (const pointsEnabled of [false, true])
        expect(publicDanceView({ resultsVisible: false, pointsEnabled }, placings, points)).toEqual(
          {
            visible: false,
          },
        );
    });

    it("keeps all placings visible with points OFF and shows no points", () => {
      const view = publicDanceView(
        { resultsVisible: true, pointsEnabled: false },
        placings,
        points,
      );
      expect(view.visible && view.placings).toHaveLength(4);
      expect(view.visible && view.standings).toBeNull();
      expect(view.visible && view.outcome).toMatchObject({ kind: "winner", departmentId: D[0] });
    });

    it("shows points standings and the points-based holder with points ON", () => {
      const view = publicDanceView({ resultsVisible: true, pointsEnabled: true }, placings, points);
      expect(view.visible && view.standings).toHaveLength(14);
      expect(view.visible && view.outcome).toMatchObject({ kind: "winner", departmentId: D[1] });
    });

    it("visibility never changes the calculation", () => {
      for (const pointsEnabled of [false, true]) {
        const visible = publicDanceView({ resultsVisible: true, pointsEnabled }, placings, points);
        expect(visible.visible && visible.outcome).toEqual(
          danceTrophyOutcome(pointsEnabled, placings, points),
        );
      }
    });
  });
});

describe("winner-only trophies (Marchpast, Best Ambience Decoration)", () => {
  it("are winner-only and never point trophies", () => {
    expect(WINNER_ONLY_TROPHIES).toEqual(["marchpast", "best-ambience-decoration"]);
    for (const t of WINNER_ONLY_TROPHIES) {
      expect(TROPHY_KINDS[t]).toBe("winner-only");
      expect(EVENT_POINT_TROPHIES as readonly string[]).not.toContain(t);
    }
    for (const e of eventInventory)
      expect(WINNER_ONLY_TROPHIES as readonly string[]).not.toContain(eventTrophy(e.slug));
  });

  it("accepts exactly one winner per trophy", () => {
    expect(
      validateWinnerOnlyResults([win("marchpast", D[0]!), win("best-ambience-decoration", D[0]!)]),
    ).toEqual([]);
  });

  it("rejects joint winners", () => {
    expect(
      codes(
        validateWinnerOnlyResults([
          win("marchpast", D[0]!),
          win("marchpast", D[1]!, { published: false }),
        ]),
      ),
    ).toEqual(["joint-winner", "joint-winner"]);
    expect(
      winnerOnlyWinner("marchpast", [win("marchpast", D[0]!), win("marchpast", D[1]!)]),
    ).toBeNull();
  });

  it("allows a correction after a void", () => {
    const records = [
      win("marchpast", D[0]!, { voided: true, published: false }),
      win("marchpast", D[1]!),
    ];
    expect(validateWinnerOnlyResults(records)).toEqual([]);
    expect(winnerOnlyWinner("marchpast", records)).toBe(D[1]);
  });

  it("rejects other trophies and unknown departments", () => {
    expect(
      codes(validateWinnerOnlyResults([win("technomedh", D[0]!), win("marchpast", "first-year")])),
    ).toEqual(["not-winner-only", "unknown-department"]);
  });

  it("returns only a published winner", () => {
    const records = [
      win("marchpast", D[4]!),
      win("best-ambience-decoration", D[5]!, { published: false }),
    ];
    expect(winnerOnlyWinner("marchpast", records)).toBe(D[4]);
    expect(winnerOnlyWinner("best-ambience-decoration", records)).toBeNull();
  });
});

describe("visibility settings", () => {
  it("all default to OFF (A-5)", () => {
    expect(RESULTS_SETTINGS_DEFAULTS).toEqual({
      homepageSection: false,
      publicLeaderboard: false,
      danceResults: false,
      dancePoints: false,
    });
  });

  it("are four independent switches", () => {
    const keys = ["homepageSection", "publicLeaderboard", "danceResults", "dancePoints"] as const;
    for (const key of keys) {
      const s: ResultsVisibilitySettings = { ...RESULTS_SETTINGS_DEFAULTS, [key]: true };
      expect(homepageSectionEnabled(s)).toBe(key === "homepageSection");
      expect(publicLeaderboardEnabled(s)).toBe(key === "publicLeaderboard");
      expect(danceSettingsOf(s)).toEqual({
        resultsVisible: key === "danceResults",
        pointsEnabled: key === "dancePoints",
      });
    }
  });
});
