import type { EventVertical } from "@/types/festival";

/**
 * Leaderboard (Feature 4): entrant types, point rules, scopes and the ranking. Pure — no I/O — so
 * the server, the public board (client component) and tests share one definition. The database
 * repeats the point and type rules (supabase/migrations/20261213120000_cms_leaderboard.sql).
 *
 * Ranks are always calculated from results, never stored:
 *   - total = sum of the entrant's results in the scope (overall, one vertical or one event);
 *   - only entrants with at least one result in the scope are ranked;
 *   - higher total first; equal totals share a rank and the next rank skips ("1, 2, 2, 4" —
 *     standard competition ranking);
 *   - order within a tie (display only, never the rank): name, case-insensitively by code point
 *     (identical on every server and browser), then the entrant id.
 */

export const ENTRANT_TYPES = ["individual", "team"] as const;
export type EntrantType = (typeof ENTRANT_TYPES)[number];
export const ENTRANT_TYPE_LABELS: Record<EntrantType, string> = {
  individual: "Individual",
  team: "Team",
};
export const isEntrantType = (value: unknown): value is EntrantType =>
  (ENTRANT_TYPES as readonly unknown[]).includes(value);

export const POINTS_MAX = 100_000;

/** Whole points 0 … 100 000, typed as digits only ("12", not "1e1", "12.0", "-3" or " "). */
export function parsePoints(
  value: unknown,
): { ok: true; points: number } | { ok: false; error: string } {
  const text =
    typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!text) return { ok: false, error: "Enter the points." };
  if (!/^\d+$/.test(text))
    return { ok: false, error: "Use whole points (digits only, no decimals)." };
  const points = Number(text);
  if (!Number.isSafeInteger(points) || points > POINTS_MAX)
    return { ok: false, error: `Points must be between 0 and ${POINTS_MAX}.` };
  return { ok: true, points };
}

export interface LeaderboardEntrant {
  id: string;
  type: EntrantType;
  name: string;
  /** Optional public line (department / college); never contact details. */
  affiliation: string | null;
}
export interface LeaderboardResult {
  entrantId: string;
  eventSlug: string;
  points: number;
}

export type Scope =
  | { kind: "overall" }
  | { kind: "vertical"; vertical: EventVertical }
  | { kind: "event"; slug: string };

export interface RankedRow {
  rank: number;
  entrant: LeaderboardEntrant;
  points: number;
  /** Number of results counted in the scope. */
  events: number;
}

const sortKey = (name: string) => name.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Encodes a scope for a <select> value: "overall", "vertical:sports", "event:zero-code". */
export const scopeValue = (scope: Scope): string =>
  scope.kind === "overall"
    ? "overall"
    : scope.kind === "vertical"
      ? `vertical:${scope.vertical}`
      : `event:${scope.slug}`;

export function parseScope(value: string): Scope {
  const [kind, id] = value.split(":", 2);
  if (kind === "vertical" && (id === "technomedh" || id === "cultural" || id === "sports"))
    return { kind: "vertical", vertical: id };
  if (kind === "event" && id) return { kind: "event", slug: id };
  return { kind: "overall" };
}

/**
 * The ranking of one entrant type in one scope. `verticalOf` maps an event slug to its vertical
 * (results of unknown events are ignored). Results of entrants not in `entrants` are ignored.
 */
export function rankEntrants(
  entrants: readonly LeaderboardEntrant[],
  results: readonly LeaderboardResult[],
  type: EntrantType,
  scope: Scope,
  verticalOf: (slug: string) => EventVertical | undefined,
): RankedRow[] {
  const pool = new Map(entrants.filter((e) => e.type === type).map((e) => [e.id, e]));
  const totals = new Map<string, { points: number; events: number }>();
  for (const r of results) {
    if (!pool.has(r.entrantId)) continue;
    if (!Number.isSafeInteger(r.points) || r.points < 0 || r.points > POINTS_MAX) continue;
    const vertical = verticalOf(r.eventSlug);
    if (!vertical) continue;
    if (scope.kind === "vertical" && vertical !== scope.vertical) continue;
    if (scope.kind === "event" && r.eventSlug !== scope.slug) continue;
    const t = totals.get(r.entrantId) ?? { points: 0, events: 0 };
    t.points += r.points;
    t.events += 1;
    totals.set(r.entrantId, t);
  }
  const rows = [...totals].map(([id, t]) => ({ entrant: pool.get(id)!, ...t }));
  rows.sort(
    (a, b) =>
      b.points - a.points ||
      byCodePoint(sortKey(a.entrant.name), sortKey(b.entrant.name)) ||
      byCodePoint(a.entrant.id, b.entrant.id),
  );
  let rank = 0;
  return rows.map((row, i) => {
    if (i === 0 || row.points !== rows[i - 1]!.points) rank = i + 1;
    return { rank, ...row };
  });
}

/** Rows whose name or affiliation contains the query (case- and space-insensitive). Ranks stay. */
export function searchRows(rows: readonly RankedRow[], query: string): RankedRow[] {
  const q = sortKey(query);
  if (!q) return [...rows];
  return rows.filter(
    (r) => sortKey(r.entrant.name).includes(q) || sortKey(r.entrant.affiliation ?? "").includes(q),
  );
}

/** True when the rank is shared with another row (shown as "=2"). */
export const isTied = (rows: readonly RankedRow[], row: RankedRow) =>
  rows.filter((r) => r.rank === row.rank).length > 1;
