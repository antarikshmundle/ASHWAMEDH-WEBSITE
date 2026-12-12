"use client";

import { Medal, Search } from "lucide-react";
import { useId, useMemo, useState } from "react";
import {
  ENTRANT_TYPE_LABELS,
  ENTRANT_TYPES,
  isTied,
  parseScope,
  rankEntrants,
  scopeValue,
  searchRows,
  type EntrantType,
  type LeaderboardEntrant,
  type LeaderboardResult,
  type RankedRow,
} from "@/lib/leaderboard";
import type { EventVertical } from "@/types/festival";

/**
 * Public leaderboard (Feature 4): type switch (Individual / Team, only when both have results),
 * scope (overall, one vertical or one event — only those with results), search, the top three, and
 * the full ranking table. Receives only published, public data. The first render depends on props
 * only (no time, no randomness), so the server HTML and hydration always match. No animation.
 */

export interface BoardEvent {
  slug: string;
  name: string;
  vertical: EventVertical;
}

const VERTICAL_NAMES: Record<EventVertical, string> = {
  technomedh: "Technomedh",
  cultural: "Cultural",
  sports: "Sports",
};

const rankLabel = (rows: readonly RankedRow[], row: RankedRow) =>
  `${isTied(rows, row) ? "=" : ""}${row.rank}`;
const points = (n: number) => `${n} ${n === 1 ? "point" : "points"}`;

function Podium({ rows, all }: { rows: RankedRow[]; all: RankedRow[] }) {
  return (
    <section aria-labelledby="podium-title" className="mt-8">
      <h2 id="podium-title" className="type-label text-fg-secondary">
        Top three
      </h2>
      <ol className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {rows.map((row) => {
          const first = row.rank === 1;
          return (
            <li
              key={row.entrant.id}
              className={`flex items-center gap-4 rounded-xl border bg-surface p-4 sm:flex-col sm:items-start sm:p-5 ${first ? "border-accent shadow-[0_0_32px_color-mix(in_oklab,var(--accent)_18%,transparent)]" : "border-line"}`}
            >
              <span
                className={`flex size-12 shrink-0 items-center justify-center rounded-full border font-[family-name:var(--font-display)] text-xl font-semibold tabular-nums ${first ? "border-accent text-accent" : "border-line-control text-fg"}`}
              >
                <span className="sr-only">Rank </span>
                {rankLabel(all, row)}
              </span>
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 type-title break-words text-fg">
                  {first && <Medal aria-hidden className="size-4 shrink-0 text-accent" />}
                  {row.entrant.name}
                </p>
                {row.entrant.affiliation && (
                  <p className="type-meta break-words text-fg-muted">{row.entrant.affiliation}</p>
                )}
                <p className="mt-1 type-body-sm text-fg tabular-nums">{points(row.points)}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function RankingTable({
  rows,
  all,
  caption,
  type,
}: {
  rows: RankedRow[];
  all: RankedRow[];
  caption: string;
  type: EntrantType;
}) {
  return (
    <div className="mt-8 overflow-x-auto rounded-xl border border-line bg-surface">
      <table className="w-full text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line type-meta text-fg-muted">
            <th scope="col" className="w-16 px-4 py-3">
              Rank
            </th>
            <th scope="col" className="px-4 py-3">
              {type === "team" ? "Team" : "Participant"}
            </th>
            <th scope="col" className="hidden px-4 py-3 text-right sm:table-cell">
              Results
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Points
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.entrant.id}
              className={`border-b border-line-subtle last:border-b-0 ${row.rank <= 3 ? "bg-surface-2" : ""}`}
            >
              <td
                className={`px-4 py-3 font-semibold tabular-nums ${row.rank === 1 ? "text-accent" : "text-fg"}`}
              >
                {rankLabel(all, row)}
              </td>
              <th scope="row" className="px-4 py-3 text-left font-normal">
                <span className="block type-body break-words text-fg">{row.entrant.name}</span>
                {row.entrant.affiliation && (
                  <span className="block type-meta break-words text-fg-muted">
                    {row.entrant.affiliation}
                  </span>
                )}
              </th>
              <td className="hidden px-4 py-3 text-right type-body-sm text-fg-muted tabular-nums sm:table-cell">
                {row.events}
              </td>
              <td className="px-4 py-3 text-right type-body font-semibold text-fg tabular-nums">
                {row.points}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LeaderboardBoard({
  entrants,
  results,
  events,
}: {
  entrants: LeaderboardEntrant[];
  results: LeaderboardResult[];
  events: BoardEvent[];
}) {
  const ids = useId();
  const verticalOf = useMemo(() => {
    const map = new Map(events.map((e) => [e.slug, e.vertical]));
    return (slug: string) => map.get(slug);
  }, [events]);

  // Types and scopes offered are only those with published results.
  const typesWithData = ENTRANT_TYPES.filter(
    (t) => rankEntrants(entrants, results, t, { kind: "overall" }, verticalOf).length > 0,
  );
  const [type, setType] = useState<EntrantType>(typesWithData[0] ?? "individual");
  const [scope, setScope] = useState("overall");
  const [query, setQuery] = useState("");

  const scopes = useMemo(() => {
    const has = (s: string) =>
      rankEntrants(entrants, results, type, parseScope(s), verticalOf).length > 0;
    const verticals = (Object.keys(VERTICAL_NAMES) as EventVertical[])
      .map((v) => scopeValue({ kind: "vertical", vertical: v }))
      .filter(has);
    const evs = events
      .map((e) => ({ value: scopeValue({ kind: "event", slug: e.slug }), event: e }))
      .filter(({ value }) => has(value));
    return { verticals, events: evs };
  }, [entrants, results, type, events, verticalOf]);

  const validScope =
    scope === "overall" ||
    scopes.verticals.includes(scope) ||
    scopes.events.some((e) => e.value === scope)
      ? scope
      : "overall";
  const ranked = rankEntrants(entrants, results, type, parseScope(validScope), verticalOf);
  const shown = searchRows(ranked, query);
  const searching = query.trim() !== "";
  const scopeName = (() => {
    const s = parseScope(validScope);
    if (s.kind === "vertical") return `${VERTICAL_NAMES[s.vertical]} (all events)`;
    if (s.kind === "event") return events.find((e) => e.slug === s.slug)?.name ?? "Event";
    return "Overall";
  })();
  const noun = type === "team" ? "teams" : "participants";

  return (
    <div>
      <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-4 sm:p-5 lg:flex-row lg:items-end">
        {typesWithData.length > 1 && (
          <div role="group" aria-label="Ranking type" className="flex gap-2">
            {typesWithData.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={type === t}
                onClick={() => setType(t)}
                className={`h-11 rounded-md border px-4 type-meta transition-colors ${type === t ? "border-accent bg-surface-2 text-fg" : "border-line-control text-fg-secondary hover:text-fg"}`}
              >
                {ENTRANT_TYPE_LABELS[t]}
              </button>
            ))}
          </div>
        )}
        <div className="flex-1">
          <label htmlFor={`${ids}-scope`} className="type-label text-fg-secondary">
            Show
          </label>
          <select
            id={`${ids}-scope`}
            value={validScope}
            onChange={(e) => setScope(e.target.value)}
            className="mt-1.5 block h-11 w-full rounded-md border border-line-control bg-base px-3 type-body text-fg"
          >
            <option value="overall">Overall</option>
            {scopes.verticals.length > 0 && (
              <optgroup label="By vertical">
                {scopes.verticals.map((v) => (
                  <option key={v} value={v}>
                    {VERTICAL_NAMES[(parseScope(v) as { vertical: EventVertical }).vertical]} (all
                    events)
                  </option>
                ))}
              </optgroup>
            )}
            {scopes.events.length > 0 && (
              <optgroup label="By event">
                {scopes.events.map(({ value, event }) => (
                  <option key={value} value={value}>
                    {event.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
        <div className="flex-1">
          <label htmlFor={`${ids}-search`} className="type-label text-fg-secondary">
            Search {noun}
          </label>
          <div className="relative mt-1.5">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
            />
            <input
              id={`${ids}-search`}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name or affiliation"
              autoComplete="off"
              className="block h-11 w-full rounded-md border border-line-control bg-base pr-3 pl-9 type-body text-fg"
            />
          </div>
        </div>
      </div>

      <p role="status" className="mt-4 type-meta text-fg-muted">
        {ENTRANT_TYPE_LABELS[type]} ranking · {scopeName} ·{" "}
        {searching ? `${shown.length} of ${ranked.length}` : ranked.length} {noun}
      </p>

      {!searching && ranked.length > 0 && (
        <Podium rows={ranked.filter((r) => r.rank <= 3)} all={ranked} />
      )}

      {shown.length > 0 ? (
        <RankingTable
          rows={shown}
          all={ranked}
          type={type}
          caption={`${ENTRANT_TYPE_LABELS[type]} ranking — ${scopeName}. Equal points share a rank (=).`}
        />
      ) : (
        <p className="mt-8 rounded-xl border border-line bg-surface px-5 py-8 text-center type-body text-fg-muted">
          {searching ? `No ${noun} match “${query.trim()}”.` : `No published results here yet.`}
        </p>
      )}
      <p className="mt-3 type-meta text-fg-muted">
        Ranks are calculated from the points. Equal points share a rank (shown as “=”).
      </p>
    </div>
  );
}
