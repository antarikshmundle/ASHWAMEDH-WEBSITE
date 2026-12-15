import "server-only";
import { departments, isDepartmentId } from "@/data/departments";
import { eventInventory } from "@/data/events/inventory";
import {
  DANCE_POSITION_LABELS,
  EVENT_POINT_TROPHIES,
  TROPHIES,
  TROPHY_LABELS,
  WINNER_ONLY_TROPHIES,
  danceStandings,
  eventTrophy,
  eventTrophyStandings,
  isDancePosition,
  isTrophyId,
  winnerOnlyWinner,
  type DepartmentStanding,
  type EventPointTrophy,
  type ResolvableTrophy,
  type ResultRecordBase,
  type TrophyOutcome,
} from "@/lib/trophies";
import type {
  AdminDancePlacingView,
  AdminDancePointsView,
  AdminEventResultView,
  AdminHistoryEntryView,
  AdminHistoryView,
  AdminOutcomeView,
  AdminResolvableTrophyView,
  AdminResultState,
  AdminResultsView,
  AdminStandingView,
  AdminTieDecisionView,
  AdminWinnerOnlyView,
} from "@/types/admin-results";
import { toEventRecord, toPointsRecord, toWinnerRecord, type AdminResults } from "./results";

/**
 * Results & Trophy admin screen (R2-5): turns listResultsForAdmin() / listResultsHistoryForAdmin()
 * into serializable view models. Standings, ranks and trophy outcomes come ONLY from the R2-1 logic
 * in src/lib/trophies.ts (run here, on the server) and from the service's outcomes — the browser
 * never calculates a total or a winner. Nothing here reads or writes the database.
 */

type Row = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const strOrNull = (v: unknown) => (typeof v === "string" && v ? v : null);
const nameOf = (id: unknown) =>
  isDepartmentId(id) ? departments.find((d) => d.id === id)!.name : str(id);
const eventName = new Map<string, string>(eventInventory.map((e) => [e.slug, e.name]));

const stateOf = (r: Row): AdminResultState =>
  r.voided_at ? "voided" : r.is_published === true ? "published" : "draft";

/* ---------- history descriptions ---------- */

const FIELD_LABELS: Record<string, string> = {
  position: "position",
  department_id: "department",
  points: "points",
  trophy: "trophy",
  admin_note: "note",
  source_kind: "evidence",
  source_reference: "evidence",
  source_date: "evidence",
};
const SETTING_LABELS: Record<string, string> = {
  public_leaderboard_visible: "Public leaderboard",
  homepage_section_visible: "Homepage Results section",
  dance_results_visible: "Dance Results Visibility",
  dance_points_enabled: "Dance Points System",
};

const changed = (before: Row, after: Row, key: string) =>
  JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null);

/** One audit row in plain language (exported for tests). */
export function describeHistory(row: Row): string {
  const table = str(row.table_name);
  const after = (row.after ?? {}) as Row;
  const before = (row.before ?? null) as Row | null;
  if (table === "results_settings") {
    if (!before) return "Settings created";
    const parts = Object.keys(SETTING_LABELS)
      .filter((k) => changed(before, after, k))
      .map((k) => `${SETTING_LABELS[k]} turned ${after[k] === true ? "ON" : "OFF"}`);
    return parts.join("; ") || "Settings saved (no switch changed)";
  }
  if (table === "trophy_tie_resolutions") {
    if (!before) {
      const names = ((after.resolved_department_ids as unknown[]) ?? []).map(nameOf).join(", ");
      const kind = after.outcome === "joint" ? "joint award" : "single winner";
      return `Tie decision recorded (${kind}: ${names})${after.is_published === true ? " and published" : ""}`;
    }
    if (!before.superseded_at && after.superseded_at)
      return "Decision replaced by a newer decision";
    if (changed(before, after, "is_published"))
      return after.is_published === true ? "Decision published" : "Decision unpublished";
    if (!before.stale_at && after.stale_at) return "Marked out of date — the results changed";
    return "Decision updated";
  }
  if (!before) return after.is_published === true ? "Created and published" : "Created as a draft";
  if (!before.voided_at && after.voided_at) return `Voided — ${str(after.void_reason)}`;
  const fields = [
    ...new Set(
      Object.keys(FIELD_LABELS)
        .filter((k) => changed(before, after, k))
        .map((k) => FIELD_LABELS[k]!),
    ),
  ];
  if (changed(before, after, "is_published")) {
    // U-25: an edit of the department / position of a published result also unpublishes it.
    if (fields.length && after.is_published !== true)
      return `Edited: ${fields.join(", ")} — unpublished by the edit (must be published again)`;
    return after.is_published === true ? "Published" : "Unpublished";
  }
  return fields.length ? `Edited: ${fields.join(", ")}` : "Saved without changes";
}

function historySubject(row: Row): { area: string; subject: string } {
  const r = ((row.after ?? row.before ?? {}) as Row) ?? {};
  switch (row.table_name) {
    case "event_results": {
      const trophy = eventTrophy(r.event_slug);
      const event = eventName.get(str(r.event_slug)) ?? `${str(r.event_slug)} (removed event)`;
      return {
        area: trophy ? TROPHY_LABELS[trophy] : "Removed event",
        subject: `${event} — ${r.position === 1 ? "1st" : "2nd"} — ${nameOf(r.department_id)}`,
      };
    }
    case "dance_placings":
      return {
        area: TROPHY_LABELS["cultural-dance"],
        subject: `${isDancePosition(r.position) ? DANCE_POSITION_LABELS[r.position] : str(r.position)} — ${nameOf(r.department_id)}`,
      };
    case "dance_points":
      return {
        area: TROPHY_LABELS["cultural-dance"],
        subject: `Dance points — ${nameOf(r.department_id)}`,
      };
    case "winner_only_results":
      return {
        area: isTrophyId(r.trophy) ? TROPHY_LABELS[r.trophy] : str(r.trophy),
        subject: `Winner — ${nameOf(r.department_id)}`,
      };
    case "trophy_tie_resolutions":
      return {
        area: isTrophyId(r.trophy) ? TROPHY_LABELS[r.trophy] : str(r.trophy),
        subject: "First-place tie decision",
      };
    default:
      return { area: "Settings", subject: "Visibility settings" };
  }
}

/** One audit row as the admin UI may show it: time, plain-language summary, shared account. */
export const historyEntryOf = (row: Row): AdminHistoryEntryView => ({
  id: str(row.id),
  at: str(row.changed_at),
  summary: describeHistory(row),
  by: strOrNull(row.changed_by),
});

/* ---------- history filters (server-side) ---------- */

export const HISTORY_AREAS = [...TROPHIES, "settings", "removed-events"] as const;
export type HistoryArea = (typeof HISTORY_AREAS)[number];
export interface HistoryFilter {
  area: HistoryArea | null;
  /** A live inventory event slug (implies its trophy). */
  event: string | null;
}
const isHistoryArea = (v: unknown): v is HistoryArea =>
  (HISTORY_AREAS as readonly unknown[]).includes(v);

/** URL values → a filter. Unknown values are ignored; an event sets its own trophy as the area. */
export function parseHistoryFilter(area: unknown, event: unknown): HistoryFilter {
  const slug = typeof event === "string" && eventName.has(event) ? event : null;
  if (slug) return { area: eventTrophy(slug)!, event: slug };
  return { area: isHistoryArea(area) ? area : null, event: null };
}

/** The history tables a filter needs (null = all tables). */
export function historyTablesFor(filter: HistoryFilter): string[] | null {
  switch (filter.area) {
    case null:
      return null;
    case "settings":
      return ["results_settings"];
    case "removed-events":
      return ["event_results"];
    case "cultural-dance":
      return ["dance_placings", "dance_points", "trophy_tie_resolutions"];
    case "marchpast":
    case "best-ambience-decoration":
      return ["winner_only_results"];
    default:
      return filter.event ? ["event_results"] : ["event_results", "trophy_tie_resolutions"];
  }
}

/** Whether one audit row belongs to the filter (applied on the server, after the read). */
export function matchesHistory(row: Row, filter: HistoryFilter): boolean {
  if (!filter.area) return true;
  const r = ((row.after ?? row.before ?? {}) as Row) ?? {};
  switch (row.table_name) {
    case "event_results":
      if (filter.event) return r.event_slug === filter.event;
      return filter.area === "removed-events"
        ? eventTrophy(r.event_slug) === undefined
        : eventTrophy(r.event_slug) === filter.area;
    case "trophy_tie_resolutions":
      return !filter.event && r.trophy === filter.area;
    case "dance_placings":
    case "dance_points":
      return filter.area === "cultural-dance";
    case "winner_only_results":
      return r.trophy === filter.area;
    case "results_settings":
      return filter.area === "settings";
    default:
      return false;
  }
}

/** History rows read for the History tab (already limited by the read). */
export interface HistoryInput {
  rows: Row[];
  filter: HistoryFilter;
  /** At least one read hit its row limit, so older changes are not shown. */
  truncated: boolean;
}

function historyView(input: HistoryInput): AdminHistoryView {
  return {
    filter: input.filter,
    truncated: input.truncated,
    entries: input.rows
      .filter((row) => matchesHistory(row, input.filter))
      .map((row) => ({ ...historyEntryOf(row), ...historySubject(row) })),
  };
}

/* ---------- rows ---------- */

function baseView(r: Row) {
  const id = str(r.id);
  return {
    id,
    version: str(r.version ?? r.revision),
    state: stateOf(r),
    departmentId: str(r.department_id),
    departmentName: nameOf(r.department_id),
    adminNote: str(r.admin_note),
    sourceKind: str(r.source_kind),
    sourceReference: str(r.source_reference),
    sourceDate: str(r.source_date),
    voidReason: str(r.void_reason),
    voidedAt: strOrNull(r.voided_at),
    publishedAt: strOrNull(r.published_at),
    updatedAt: strOrNull(r.updated_at),
  };
}

/* ---------- boards ---------- */

/** Every active draft counted as if published; voided records still never count. */
const asIfPublished = <R extends ResultRecordBase>(records: R[]): R[] =>
  records.map((r) => ({ ...r, published: r.published || !r.voided }));

function boardView(
  published: DepartmentStanding[],
  withDrafts: DepartmentStanding[],
): AdminStandingView[] {
  const draft = new Map(withDrafts.map((s) => [s.departmentId as string, s]));
  return published.map((s) => ({
    departmentId: s.departmentId,
    name: s.name,
    rank: s.rank,
    points: s.points,
    draftRank: draft.get(s.departmentId)?.rank ?? s.rank,
    draftPoints: draft.get(s.departmentId)?.points ?? s.points,
  }));
}

/* ---------- trophies and decisions ---------- */

function outcomeView(o: TrophyOutcome): AdminOutcomeView {
  const named = (ids: readonly string[]) => ids.map((id) => ({ id, name: nameOf(id) }));
  switch (o.kind) {
    case "no-result":
      return { kind: "no-result" };
    case "winner":
      return { kind: "winner", departmentIds: [o.departmentId], names: [nameOf(o.departmentId)] };
    case "tie-pending":
      return { kind: "tie-pending", tied: named(o.tied), points: o.points };
    case "resolved-single":
    case "resolved-joint": {
      const ids = o.kind === "resolved-single" ? [o.departmentId] : [...o.departmentIds];
      return { kind: o.kind, departmentIds: ids, names: ids.map(nameOf), tied: named(o.tied) };
    }
  }
}

function decisionView(r: Row, stale: boolean): AdminTieDecisionView {
  const snapshot = Array.isArray(r.tied_snapshot) ? (r.tied_snapshot as Row[]) : [];
  return {
    id: str(r.id),
    version: str(r.updated_at),
    outcome: r.outcome === "joint" ? "joint" : "single",
    departmentNames: ((r.resolved_department_ids as unknown[]) ?? []).map(nameOf),
    tied: snapshot.map((s) => ({ name: nameOf(s.department_id), points: Number(s.points) })),
    reason: str(r.reason),
    resolvedBy: str(r.resolved_by),
    resolvedAt: str(r.resolved_at),
    published: r.is_published === true,
    stale,
    supersededAt: strOrNull(r.superseded_at),
  };
}

function resolvableView(
  data: AdminResults,
  trophy: ResolvableTrophy,
  published: DepartmentStanding[],
): AdminResolvableTrophyView {
  const state = data.trophies[trophy];
  const rows = data.tieResolutions.filter((r) => r.trophy === trophy);
  const current = rows.find((r) => r.superseded_at === null);
  const points = new Map(published.map((s) => [s.departmentId as string, s.points]));
  const o = state.outcome;
  const tied =
    o.kind === "tie-pending" || o.kind.startsWith("resolved") ? (o as { tied: string[] }).tied : [];
  return {
    fingerprint: state.fingerprint,
    outcome: outcomeView(o),
    current: current ? decisionView(current, state.currentResolutionStale) : null,
    superseded: rows.filter((r) => r.superseded_at !== null).map((r) => decisionView(r, false)),
    tieChoices: tied.map((id) => ({ id, name: nameOf(id), points: points.get(id) ?? 0 })),
  };
}

/* ---------- the screen ---------- */

/**
 * @param history the History tab's rows (`undefined` when that tab is not shown, `"unavailable"`
 *   when the read failed). Row histories are loaded on demand (loadResultHistoryAction).
 */
export function buildResultsAdminView(
  data: AdminResults,
  history?: HistoryInput | "unavailable",
): AdminResultsView {
  const eventRecords = data.eventResults.map(toEventRecord);
  const eventViews: AdminEventResultView[] = data.eventResults.map((r) => ({
    ...baseView(r),
    eventSlug: str(r.event_slug),
    position: Number(r.position),
  }));

  const eventTrophies = {} as AdminResultsView["eventTrophies"];
  for (const trophy of EVENT_POINT_TROPHIES) {
    const published = eventTrophyStandings(trophy, eventRecords);
    const withDrafts = eventTrophyStandings(trophy, asIfPublished(eventRecords));
    eventTrophies[trophy] = {
      ...resolvableView(data, trophy, published),
      standings: boardView(published, withDrafts),
      events: eventInventory
        .filter((e) => eventTrophy(e.slug) === (trophy as EventPointTrophy))
        .map((e) => ({
          slug: e.slug,
          name: e.name,
          results: eventViews.filter((r) => r.eventSlug === e.slug),
        })),
    };
  }

  const placings: AdminDancePlacingView[] = data.dancePlacings.map((r) => ({
    ...baseView(r),
    position: Number(r.position),
  }));
  const pointsRecords = data.dancePoints.map(toPointsRecord);
  const dancePublished = danceStandings(pointsRecords);
  const points: AdminDancePointsView[] = data.dancePoints.map((r) => ({
    ...baseView(r),
    points: typeof r.points === "number" ? r.points : null,
  }));

  const winnerOnly = {} as AdminResultsView["winnerOnly"];
  const winnerRecords = data.winnerOnly.map(toWinnerRecord);
  for (const trophy of WINNER_ONLY_TROPHIES) {
    const winner = winnerOnlyWinner(trophy, winnerRecords);
    winnerOnly[trophy] = {
      winnerName: winner ? nameOf(winner) : null,
      results: data.winnerOnly
        .filter((r) => r.trophy === trophy)
        .map((r): AdminWinnerOnlyView => ({ ...baseView(r), trophy })),
    };
  }

  return {
    settings: { ...data.settings, version: data.settingsVersion },
    departments: departments.map((d) => ({ id: d.id, name: d.name })),
    eventTrophies,
    removedEventResults: eventViews.filter((r) => eventTrophy(r.eventSlug) === undefined),
    dance: {
      ...resolvableView(data, "cultural-dance", dancePublished),
      placings,
      points,
      standings: boardView(dancePublished, danceStandings(asIfPublished(pointsRecords))),
    },
    winnerOnly,
    history:
      history === undefined
        ? null
        : history === "unavailable"
          ? "unavailable"
          : historyView(history),
  };
}
