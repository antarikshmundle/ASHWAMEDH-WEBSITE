import { departmentName } from "@/data/departments";
import type { PublicDanceResults } from "@/lib/cms/results";
import { resultsCopy } from "@/lib/display";
import { TROPHY_LABELS } from "@/lib/trophies";
import { StandingsTable } from "./standings-table";
import { TROPHY_ACCENT } from "./trophy-accent";
import { TrophyOutcome } from "./trophy-outcome";

/**
 * Cultural Dance results (R2-6). Presentational only.
 *   - Dance Results Visibility OFF (`visible: false`) → renders nothing at all (U-19).
 *   - Otherwise: the trophy outcome (U-11; A-3 — no holder at zero points), the published placings in
 *     position order (independent of the points setting, C-9), and the points standings only when the
 *     Dance Points System is ON (`standings` is null while it is OFF).
 */
export function DanceResults({ dance }: { dance: PublicDanceResults }) {
  if (!dance.visible) return null;
  const label = TROPHY_LABELS["cultural-dance"];
  return (
    <section
      data-vertical={TROPHY_ACCENT["cultural-dance"]}
      data-trophy="cultural-dance"
      aria-labelledby="results-cultural-dance-title"
      className="flex flex-col gap-4"
    >
      <h2 id="results-cultural-dance-title" className="type-h3 text-fg">
        {label}
      </h2>
      <TrophyOutcome outcome={dance.outcome} />
      <div>
        <h3 className="type-label text-fg-secondary">{resultsCopy.placings}</h3>
        {dance.placings.length === 0 ? (
          <p className="mt-2 type-body text-fg-muted">{resultsCopy.noPlacings}</p>
        ) : (
          <ol className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {dance.placings.map((p) => (
              <li
                key={p.position}
                className={`rounded-xl border bg-surface p-4 ${p.position === 1 ? "border-accent" : "border-line"}`}
              >
                <p className="type-meta text-fg-muted">{p.label}</p>
                <p className="type-body break-words text-fg">{departmentName(p.departmentId)}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
      {dance.standings && (
        <StandingsTable rows={dance.standings} caption={resultsCopy.dancePointsCaption} />
      )}
    </section>
  );
}
