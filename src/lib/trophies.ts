import { departments, isDepartmentId, type DepartmentId } from "@/data/departments";
import { eventInventory } from "@/data/events/inventory";
import type { EventVertical } from "@/types/festival";

/**
 * Results & Trophy System — domain model and scoring (R1 + R2-1). Pure: no I/O, no storage, so the
 * server, the public views and tests share one definition. Totals, ranks and trophy outcomes are
 * always calculated from the result records and never stored. Decisions:
 * docs/requirements/results-trophy-decisions.md · plan: docs/requirements/results-trophy-r2-plan.md.
 *
 * Exactly six independent trophies. There is deliberately NO overall championship and no combined
 * total across trophies.
 *
 * Two different tie rules (do not confuse them):
 *  - EVENT level: joint positions are allowed and every holder gets the full points (U-1, U-17).
 *  - TROPHY level: a tied first place is never turned into joint winners automatically; it stays
 *    "tie pending" until an admin resolution — single winner or joint award — applies (U-5, U-15).
 */

/* ---------- trophies ---------- */

/** Display order on the public pages (owner, 2026-12-15): Sports, Technomedh, Cultural Events, Cultural Dance, then the winner-only trophies. */
export const TROPHIES = [
  "sports",
  "technomedh",
  "cultural-events",
  "cultural-dance",
  "marchpast",
  "best-ambience-decoration",
] as const;
export type TrophyId = (typeof TROPHIES)[number];

/** Working labels only — not confirmed official trophy names (U-12 open). */
export const TROPHY_LABELS: Record<TrophyId, string> = {
  technomedh: "Technomedh Trophy",
  "cultural-events": "Cultural Events Trophy",
  "cultural-dance": "Cultural Dance Trophy",
  sports: "Sports Trophy",
  marchpast: "Marchpast Trophy",
  "best-ambience-decoration": "Best Ambience Decoration Trophy",
};

/** How a trophy is decided. */
export type TrophyKind = "event-points" | "dance" | "winner-only";
export const TROPHY_KINDS: Record<TrophyId, TrophyKind> = {
  technomedh: "event-points",
  "cultural-events": "event-points",
  "cultural-dance": "dance",
  sports: "event-points",
  marchpast: "winner-only",
  "best-ambience-decoration": "winner-only",
};

export const isTrophyId = (value: unknown): value is TrophyId =>
  (TROPHIES as readonly unknown[]).includes(value);

/** Trophies scored from event results (fixed 20 / 10 points). */
export const EVENT_POINT_TROPHIES = ["technomedh", "cultural-events", "sports"] as const;
export type EventPointTrophy = (typeof EVENT_POINT_TROPHIES)[number];

/** Trophies whose first place can tie and therefore need manual resolution. */
export const RESOLVABLE_TROPHIES = [...EVENT_POINT_TROPHIES, "cultural-dance"] as const;
export type ResolvableTrophy = (typeof RESOLVABLE_TROPHIES)[number];

/** Each event vertical feeds exactly one trophy (src/data/events/inventory.ts `category`). */
export const TROPHY_OF_VERTICAL: Record<EventVertical, EventPointTrophy> = {
  technomedh: "technomedh",
  cultural: "cultural-events",
  sports: "sports",
};

const EVENT_VERTICAL = new Map<string, EventVertical>(
  eventInventory.map((e) => [e.slug, e.category]),
);

/**
 * The trophy a LIVE inventory event counts towards, or `undefined` for a removed or unknown slug
 * (A-9: such results are rejected on entry and excluded from totals).
 */
export const eventTrophy = (slug: unknown): EventPointTrophy | undefined => {
  const vertical = typeof slug === "string" ? EVENT_VERTICAL.get(slug) : undefined;
  return vertical ? TROPHY_OF_VERTICAL[vertical] : undefined;
};

/* ---------- result records ---------- */

/**
 * Lifecycle shared by every stored result (U-6, U-20, U-22). `version` is the record's change
 * marker (the database `updated_at`): it changes on every create / edit / publish / unpublish /
 * void. A voided record is final and never counts.
 *   draft     = active, unpublished
 *   published = active, published
 *   voided    = voided (never public, never counted, kept in history)
 */
export interface ResultRecordBase {
  id: string;
  version: string;
  published: boolean;
  voided: boolean;
}

export type ResultState = "draft" | "published" | "voided";
export const resultState = (r: ResultRecordBase): ResultState =>
  r.voided === true ? "voided" : r.published === true ? "published" : "draft";

const isActive = (r: ResultRecordBase) => r.voided !== true;
const isCounting = (r: ResultRecordBase) => r.published === true && r.voided !== true;

/** One place in one event. `departmentId` is the WINNING department, never the organiser. */
export interface EventResultRecord extends ResultRecordBase {
  eventSlug: string;
  position: number;
  departmentId: string;
}

/** A Cultural Dance placing (trophy-level; Dance is not an inventory event). */
export interface DancePlacingRecord extends ResultRecordBase {
  position: number;
  departmentId: string;
}

/** A manually entered Dance points total for one department (A-6). */
export interface DancePointsRecord extends ResultRecordBase {
  departmentId: string;
  points: number;
}

/** The winner of Marchpast or Best Ambience Decoration (no points). */
export interface WinnerOnlyRecord extends ResultRecordBase {
  trophy: string;
  departmentId: string;
}

export type Problem = { index: number; code: string; message: string };

const byIndex = (a: Problem, b: Problem) => a.index - b.index;

/** Flags every member of each group with more than one row (deterministic: no "first one wins"). */
function conflicts(groups: Map<string, number[]>, code: string, message: string): Problem[] {
  const problems: Problem[] = [];
  for (const indexes of groups.values())
    if (indexes.length > 1) for (const index of indexes) problems.push({ index, code, message });
  return problems;
}

function addTo(groups: Map<string, number[]>, key: string, index: number) {
  const list = groups.get(key);
  if (list) list.push(index);
  else groups.set(key, [index]);
}

/** Indexes of records that are published, not voided and have no problem. */
function countingIndexes(records: readonly ResultRecordBase[], problems: readonly Problem[]) {
  const invalid = new Set(problems.map((p) => p.index));
  const indexes: number[] = [];
  records.forEach((r, index) => {
    if (isCounting(r) && !invalid.has(index)) indexes.push(index);
  });
  return indexes;
}

/* ---------- event results (Technomedh, Cultural Events, Sports) ---------- */

export const EVENT_POSITIONS = [1, 2] as const;
export type EventPosition = (typeof EVENT_POSITIONS)[number];
/** Fixed points: 1st = 20, 2nd = 10 — for EVERY department holding the position. Never for Dance. */
export const EVENT_POSITION_POINTS: Record<EventPosition, number> = { 1: 20, 2: 10 };
/** Display labels of the event positions (public winners blocks). */
export const EVENT_POSITION_LABELS: Record<EventPosition, string> = { 1: "1st", 2: "2nd" };

export const isEventPosition = (value: unknown): value is EventPosition =>
  (EVENT_POSITIONS as readonly unknown[]).includes(value);

/**
 * Checks the event results of one trophy. Voided records are final and are not checked. Rules:
 * the event must be live (A-9) and belong to this trophy's vertical; position 1st or 2nd; a known
 * department; each department at most once per event among active records (U-2, U-17). Any number
 * of departments may share a position, and a joint 1st may coexist with a separate 2nd (U-17).
 */
export function validateEventResults(
  trophy: EventPointTrophy,
  records: readonly EventResultRecord[],
): Problem[] {
  const problems: Problem[] = [];
  const perEventDepartment = new Map<string, number[]>();
  records.forEach((r, index) => {
    if (!isActive(r)) return;
    let ok = true;
    const recordTrophy = eventTrophy(r.eventSlug);
    if (!recordTrophy) {
      problems.push({ index, code: "unknown-event", message: "Choose an event from the list." });
      ok = false;
    } else if (recordTrophy !== trophy) {
      problems.push({
        index,
        code: "wrong-trophy",
        message: "This event does not belong to this trophy.",
      });
      ok = false;
    }
    if (!isEventPosition(r.position)) {
      problems.push({ index, code: "invalid-position", message: "Choose 1st or 2nd position." });
      ok = false;
    }
    if (!isDepartmentId(r.departmentId)) {
      problems.push({ index, code: "unknown-department", message: "Choose a department." });
      ok = false;
    }
    if (ok) addTo(perEventDepartment, `${r.eventSlug}\u0000${r.departmentId}`, index);
  });
  problems.push(
    ...conflicts(
      perEventDepartment,
      "duplicate-department",
      "This department already has a position in this event.",
    ),
  );
  return problems.sort(byIndex);
}

/* ---------- department totals and ranking ---------- */

export interface DepartmentStanding {
  /** Standard competition rank: equal points share a rank, the next rank skips (1, 2, 2, 4). */
  rank: number;
  departmentId: DepartmentId;
  name: string;
  points: number;
}

const zeroTotals = () => new Map<DepartmentId, number>(departments.map((d) => [d.id, 0]));

/**
 * Points per department for one event trophy: 20 / 10 for each published, non-voided, valid result
 * of an event in that trophy. Every department is present (0 when it has none). Records with any
 * validation problem (removed / unknown / other-trophy event, bad position, unknown or duplicated
 * department) add nothing.
 */
export function eventTrophyTotals(
  trophy: EventPointTrophy,
  records: readonly EventResultRecord[],
): Map<DepartmentId, number> {
  const totals = zeroTotals();
  for (const index of countingIndexes(records, validateEventResults(trophy, records))) {
    const r = records[index]!;
    const id = r.departmentId as DepartmentId;
    totals.set(id, totals.get(id)! + EVENT_POSITION_POINTS[r.position as EventPosition]);
  }
  return totals;
}

/**
 * All 14 departments ranked by points, highest first, with standard competition ranking. Tied
 * departments share the rank; they are listed in department-master order, which is display order
 * only — never a tiebreak. Ties for 2nd / 3rd are simply shown as shared ranks (U-16).
 */
export function rankDepartments(totals: ReadonlyMap<DepartmentId, number>): DepartmentStanding[] {
  const rows = departments.map((d, order) => ({
    order,
    departmentId: d.id as DepartmentId,
    name: d.name as string,
    points: totals.get(d.id) ?? 0,
  }));
  rows.sort((a, b) => b.points - a.points || a.order - b.order);
  let rank = 0;
  return rows.map((row, i) => {
    if (i === 0 || row.points !== rows[i - 1]!.points) rank = i + 1;
    return { rank, departmentId: row.departmentId, name: row.name, points: row.points };
  });
}

export const eventTrophyStandings = (
  trophy: EventPointTrophy,
  records: readonly EventResultRecord[],
): DepartmentStanding[] => rankDepartments(eventTrophyTotals(trophy, records));

/* ---------- trophy outcome and manual tie resolution ---------- */

/**
 * An admin decision for a tied first place (U-5, U-14, U-15). `departmentIds` holds one department
 * (single winner) or several (joint award). `resultSetFingerprint` is the fingerprint of the
 * trophy's underlying result set when the decision was made (U-23).
 */
export interface TieResolution {
  id: string;
  trophy: ResolvableTrophy;
  departmentIds: readonly string[];
  resultSetFingerprint: string;
}

/**
 * The trophy outcome. `staleResolutionId` names a resolution that no longer applies because the
 * underlying result set changed (U-15, U-23) — the admin must review it; it is never shown as valid.
 */
export type TrophyOutcome =
  | { kind: "no-result"; staleResolutionId: string | null }
  | { kind: "winner"; departmentId: DepartmentId; staleResolutionId: string | null }
  | {
      kind: "tie-pending";
      tied: DepartmentId[];
      points: number;
      staleResolutionId: string | null;
    }
  | {
      kind: "resolved-single";
      departmentId: DepartmentId;
      tied: DepartmentId[];
      resolutionId: string;
    }
  | {
      kind: "resolved-joint";
      departmentIds: DepartmentId[];
      tied: DepartmentId[];
      resolutionId: string;
    };

/** The resolution to test plus the fingerprint of the trophy's CURRENT underlying result set. */
export interface ResolutionInput {
  resolution: TieResolution;
  currentFingerprint: string;
}

interface FirstPlace {
  departmentIds: DepartmentId[];
  points: number;
}

function decideOutcome(
  trophy: ResolvableTrophy,
  first: FirstPlace | null,
  input: ResolutionInput | null | undefined,
): TrophyOutcome {
  const resolution = input && input.resolution.trophy === trophy ? input.resolution : null;
  if (!first) return { kind: "no-result", staleResolutionId: resolution?.id ?? null };
  if (first.departmentIds.length === 1)
    return {
      kind: "winner",
      departmentId: first.departmentIds[0]!,
      // A resolution only exists for a tie, so a clear leader means its result set changed.
      staleResolutionId: resolution?.id ?? null,
    };
  const tied = first.departmentIds;
  if (resolution) {
    const chosen = resolution.departmentIds;
    const applies =
      resolution.resultSetFingerprint === input!.currentFingerprint &&
      chosen.length > 0 &&
      new Set(chosen).size === chosen.length &&
      chosen.every((id) => (tied as string[]).includes(id));
    if (applies) {
      const ids = chosen as DepartmentId[];
      return ids.length === 1
        ? { kind: "resolved-single", departmentId: ids[0]!, tied, resolutionId: resolution.id }
        : { kind: "resolved-joint", departmentIds: [...ids], tied, resolutionId: resolution.id };
    }
  }
  return {
    kind: "tie-pending",
    tied,
    points: first.points,
    staleResolutionId: resolution?.id ?? null,
  };
}

/**
 * The outcome of an event trophy. No result while nothing counts; otherwise the department(s) at
 * rank 1 — a single one wins, several are a tie pending manual resolution unless a valid
 * resolution for exactly this result set applies.
 */
export function eventTrophyOutcome(
  trophy: EventPointTrophy,
  records: readonly EventResultRecord[],
  resolution?: ResolutionInput | null,
): TrophyOutcome {
  const problems = validateEventResults(trophy, records);
  if (countingIndexes(records, problems).length === 0)
    return decideOutcome(trophy, null, resolution);
  const standings = eventTrophyStandings(trophy, records);
  const top = standings.filter((s) => s.rank === 1);
  return decideOutcome(
    trophy,
    { departmentIds: top.map((s) => s.departmentId), points: top[0]!.points },
    resolution,
  );
}

const MAX_REASON = 500;

/**
 * Checks an admin's tie resolution against the current outcome: only for a tied first place; one
 * department (single winner) or several (joint award), all from the tied set, no repeats; a reason
 * is mandatory (U-14, U-15).
 */
export function validateTieResolution(
  outcome: TrophyOutcome,
  input: { departmentIds: readonly unknown[]; reason: unknown },
): Problem[] {
  const problems: Problem[] = [];
  if (outcome.kind !== "tie-pending") {
    problems.push({ index: -1, code: "no-tie", message: "First place is not tied." });
    return problems;
  }
  const ids = input.departmentIds;
  if (ids.length === 0)
    problems.push({ index: -1, code: "no-department", message: "Choose at least one department." });
  ids.forEach((id, index) => {
    if (!(outcome.tied as unknown[]).includes(id))
      problems.push({
        index,
        code: "not-tied",
        message: "Choose only departments that share first place.",
      });
    else if (ids.indexOf(id) !== index)
      problems.push({ index, code: "duplicate", message: "This department is already chosen." });
  });
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason) problems.push({ index: -1, code: "reason-required", message: "Give a reason." });
  else if (reason.length > MAX_REASON)
    problems.push({
      index: -1,
      code: "reason-too-long",
      message: `Use at most ${MAX_REASON} characters.`,
    });
  return problems;
}

/* ---------- Cultural Dance ---------- */

export const DANCE_POSITIONS = [1, 2, 3, 4] as const;
export type DancePosition = (typeof DANCE_POSITIONS)[number];
export const DANCE_POSITION_LABELS: Record<DancePosition, string> = {
  1: "Winner",
  2: "Runner-up",
  3: "2nd Runner-up",
  4: "3rd Runner-up",
};
export const isDancePosition = (value: unknown): value is DancePosition =>
  (DANCE_POSITIONS as readonly unknown[]).includes(value);

/** Manual Dance points: whole numbers 0–100 inclusive (U-3). */
export const DANCE_POINTS_MIN = 0;
export const DANCE_POINTS_MAX = 100;
export const isValidDancePoints = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= DANCE_POINTS_MIN &&
  value <= DANCE_POINTS_MAX;

/**
 * Dance placings: positions 1–4, a known department, one department per position (U-10) and one
 * position per department (U-2) among active records. Partial entry is fine (U-4).
 */
export function validateDancePlacings(records: readonly DancePlacingRecord[]): Problem[] {
  const problems: Problem[] = [];
  const byPosition = new Map<string, number[]>();
  const byDepartment = new Map<string, number[]>();
  records.forEach((r, index) => {
    if (!isActive(r)) return;
    let ok = true;
    if (!isDancePosition(r.position)) {
      problems.push({ index, code: "invalid-position", message: "Choose a position from 1 to 4." });
      ok = false;
    }
    if (!isDepartmentId(r.departmentId)) {
      problems.push({ index, code: "unknown-department", message: "Choose a department." });
      ok = false;
    }
    if (!ok) return;
    addTo(byPosition, String(r.position), index);
    addTo(byDepartment, r.departmentId, index);
  });
  problems.push(
    ...conflicts(byPosition, "duplicate-position", "Another department already has this position."),
    ...conflicts(
      byDepartment,
      "duplicate-department",
      "This department already has a Dance position.",
    ),
  );
  return problems.sort(byIndex);
}

/** Dance points: a known department, at most one active entry per department (A-6), 0–100 whole. */
export function validateDancePoints(records: readonly DancePointsRecord[]): Problem[] {
  const problems: Problem[] = [];
  const byDepartment = new Map<string, number[]>();
  records.forEach((r, index) => {
    if (!isActive(r)) return;
    if (!isDepartmentId(r.departmentId))
      problems.push({ index, code: "unknown-department", message: "Choose a department." });
    else addTo(byDepartment, r.departmentId, index);
    if (!isValidDancePoints(r.points))
      problems.push({
        index,
        code: "invalid-points",
        message: `Enter whole points from ${DANCE_POINTS_MIN} to ${DANCE_POINTS_MAX}.`,
      });
  });
  problems.push(
    ...conflicts(byDepartment, "duplicate-department", "This department already has Dance points."),
  );
  return problems.sort(byIndex);
}

/** Published, non-voided, valid Dance placings by position (all four kept, whatever the points). */
export function publishedDancePlacings(
  records: readonly DancePlacingRecord[],
): { position: DancePosition; label: string; departmentId: DepartmentId }[] {
  return countingIndexes(records, validateDancePlacings(records))
    .map((index) => records[index]!)
    .map((r) => ({
      position: r.position as DancePosition,
      label: DANCE_POSITION_LABELS[r.position as DancePosition],
      departmentId: r.departmentId as DepartmentId,
    }))
    .sort((a, b) => a.position - b.position);
}

/**
 * Dance points per department: published, non-voided, valid entries only (A-6). All 14 departments
 * are present. Calculated whatever the Points System setting — the setting decides only whether
 * these points are used (see danceTrophyOutcome / publicDanceView). Never 20 / 10.
 */
export function dancePointsTotals(
  records: readonly DancePointsRecord[],
): Map<DepartmentId, number> {
  const totals = zeroTotals();
  for (const index of countingIndexes(records, validateDancePoints(records))) {
    const r = records[index]!;
    totals.set(r.departmentId as DepartmentId, r.points);
  }
  return totals;
}

export const danceStandings = (records: readonly DancePointsRecord[]): DepartmentStanding[] =>
  rankDepartments(dancePointsTotals(records));

/**
 * The Dance trophy holder (U-11):
 *   - Points System OFF → the department in the published Winner position; no result without one.
 *     Resolutions do not apply (positions are unique, so there is no tie).
 *   - Points System ON → the highest published Dance points among departments that HAVE a published
 *     entry (departments without an entry are not candidates); a tie at the top → pending manual
 *     resolution. No result while no entry is published, and no result while the highest published
 *     points are 0 (A-3, owner-approved): never a winner, a tie or a joint award at zero.
 * Dance Results Visibility is not an input: it only affects what the public sees (publicDanceView).
 */
export function danceTrophyOutcome(
  pointsEnabled: boolean,
  placings: readonly DancePlacingRecord[],
  points: readonly DancePointsRecord[],
  resolution?: ResolutionInput | null,
): TrophyOutcome {
  if (pointsEnabled !== true) {
    const winner = publishedDancePlacings(placings).find((p) => p.position === 1);
    return winner
      ? { kind: "winner", departmentId: winner.departmentId, staleResolutionId: null }
      : { kind: "no-result", staleResolutionId: null };
  }
  const entries = countingIndexes(points, validateDancePoints(points)).map((i) => points[i]!);
  if (entries.length === 0) return decideOutcome("cultural-dance", null, resolution);
  const top = Math.max(...entries.map((e) => e.points));
  // A-3: zero at the top is no result (a stored decision on such a tie is reported as stale).
  if (top <= 0) return decideOutcome("cultural-dance", null, resolution);
  const order = new Map(departments.map((d, i) => [d.id as string, i]));
  const tied = entries
    .filter((e) => e.points === top)
    .map((e) => e.departmentId as DepartmentId)
    .sort((a, b) => order.get(a)! - order.get(b)!);
  return decideOutcome("cultural-dance", { departmentIds: tied, points: top }, resolution);
}

/** The two independent Dance settings (neither depends on the other). */
export interface DanceSettings {
  /** Dance Results Visibility: OFF hides Dance publicly (incl. the homepage); records are kept. */
  resultsVisible: boolean;
  /** Dance Points System: OFF keeps placings, counts no points; ON uses the manual points. */
  pointsEnabled: boolean;
}

export type PublicDanceView =
  | { visible: false }
  | {
      visible: true;
      placings: { position: DancePosition; label: string; departmentId: DepartmentId }[];
      /** `null` while the Points System is OFF. */
      standings: DepartmentStanding[] | null;
      outcome: TrophyOutcome;
    };

/** What the public may see of Dance. Visibility only hides; it never changes any calculation. */
export function publicDanceView(
  settings: DanceSettings,
  placings: readonly DancePlacingRecord[],
  points: readonly DancePointsRecord[],
  resolution?: ResolutionInput | null,
): PublicDanceView {
  if (settings.resultsVisible !== true) return { visible: false };
  const pointsEnabled = settings.pointsEnabled === true;
  return {
    visible: true,
    placings: publishedDancePlacings(placings),
    standings: pointsEnabled ? danceStandings(points) : null,
    outcome: danceTrophyOutcome(pointsEnabled, placings, points, resolution),
  };
}

/* ---------- winner-only trophies (Marchpast, Best Ambience Decoration) ---------- */

export const WINNER_ONLY_TROPHIES = ["marchpast", "best-ambience-decoration"] as const;
export type WinnerOnlyTrophy = (typeof WINNER_ONLY_TROPHIES)[number];
export const isWinnerOnlyTrophy = (value: unknown): value is WinnerOnlyTrophy =>
  (WINNER_ONLY_TROPHIES as readonly unknown[]).includes(value);

/** Exactly one winner per trophy among active records; joint winners rejected (A-7). */
export function validateWinnerOnlyResults(records: readonly WinnerOnlyRecord[]): Problem[] {
  const problems: Problem[] = [];
  const byTrophy = new Map<string, number[]>();
  records.forEach((r, index) => {
    if (!isActive(r)) return;
    if (!isWinnerOnlyTrophy(r.trophy)) {
      problems.push({
        index,
        code: "not-winner-only",
        message: "Only Marchpast and Best Ambience Decoration have a single winner.",
      });
      return;
    }
    if (!isDepartmentId(r.departmentId)) {
      problems.push({ index, code: "unknown-department", message: "Choose a department." });
      return;
    }
    addTo(byTrophy, r.trophy, index);
  });
  problems.push(...conflicts(byTrophy, "joint-winner", "This trophy already has a winner."));
  return problems.sort(byIndex);
}

/** The published winner of a winner-only trophy, or `null`. No points, no leaderboard. */
export function winnerOnlyWinner(
  trophy: WinnerOnlyTrophy,
  records: readonly WinnerOnlyRecord[],
): DepartmentId | null {
  const index = countingIndexes(records, validateWinnerOnlyResults(records)).find(
    (i) => records[i]!.trophy === trophy,
  );
  return index === undefined ? null : (records[index]!.departmentId as DepartmentId);
}

/* ---------- result-set fingerprint (tie-resolution staleness, U-23) ---------- */

export interface TrophyResultSet {
  events?: readonly EventResultRecord[];
  dancePlacings?: readonly DancePlacingRecord[];
  dancePoints?: readonly DancePointsRecord[];
}

/** Bump when the canonical form changes, so old fingerprints never match new ones by accident. */
const FINGERPRINT_FORMAT = "trophy-result-set/v1";

/**
 * The canonical form of a trophy's UNDERLYING result set: every relevant record in any state
 * (draft, published, voided), with its content, publish / void state and version. Event trophies:
 * the event results whose event belongs to that trophy (another trophy's results never appear).
 * Cultural Dance: all placings AND all points records. Rows are sorted, so input order is irrelevant.
 */
export function canonicalResultSet(trophy: ResolvableTrophy, set: TrophyResultSet): string {
  const rows: unknown[][] = [];
  if (trophy === "cultural-dance") {
    for (const r of set.dancePlacings ?? [])
      rows.push(["placing", r.id, r.version, r.position, r.departmentId, r.published, r.voided]);
    for (const r of set.dancePoints ?? [])
      rows.push(["points", r.id, r.version, r.departmentId, r.points, r.published, r.voided]);
  } else {
    for (const r of set.events ?? [])
      if (eventTrophy(r.eventSlug) === trophy)
        rows.push([
          "event",
          r.id,
          r.version,
          r.eventSlug,
          r.position,
          r.departmentId,
          r.published,
          r.voided,
        ]);
  }
  const encoded = rows.map((row) => JSON.stringify(row)).sort();
  return JSON.stringify([FINGERPRINT_FORMAT, trophy, encoded]);
}

/**
 * SHA-256 (hex) of the canonical result set. Any create, edit, publish, unpublish or void of a
 * relevant record changes it — even when the totals stay identical (U-23).
 */
export async function resultSetFingerprint(
  trophy: ResolvableTrophy,
  set: TrophyResultSet,
): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalResultSet(trophy, set));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/* ---------- visibility settings ---------- */

/**
 * Four independent switches. None implies another, and none changes whether an individual result
 * is published: they only decide where published results are shown (C-11, U-19).
 */
export interface ResultsVisibilitySettings {
  /** Homepage Results & Trophy Winners section. */
  homepageSection: boolean;
  /** Public leaderboard page. */
  publicLeaderboard: boolean;
  /** Dance Results Visibility. */
  danceResults: boolean;
  /** Dance Points System. */
  dancePoints: boolean;
}

/** All four default to OFF (A-5, confirmed). */
export const RESULTS_SETTINGS_DEFAULTS: ResultsVisibilitySettings = {
  homepageSection: false,
  publicLeaderboard: false,
  danceResults: false,
  dancePoints: false,
};

export const homepageSectionEnabled = (s: ResultsVisibilitySettings) => s.homepageSection === true;
export const publicLeaderboardEnabled = (s: ResultsVisibilitySettings) =>
  s.publicLeaderboard === true;
export const danceSettingsOf = (s: ResultsVisibilitySettings): DanceSettings => ({
  resultsVisible: s.danceResults === true,
  pointsEnabled: s.dancePoints === true,
});
