import type { PublicTrophyBoard } from "@/lib/cms/results";
import { resultsCopy } from "@/lib/display";
import { TROPHY_LABELS, type EventPointTrophy } from "@/lib/trophies";
import { StandingsTable } from "./standings-table";
import { TROPHY_ACCENT } from "./trophy-accent";
import { TrophyOutcome } from "./trophy-outcome";

/**
 * One points-based trophy board (Technomedh, Cultural Events or Sports) for the public leaderboard
 * (R2-6). Presentational only: it receives the public board (standings + public outcome) and renders
 *   1. the first-place outcome (holder / awaiting confirmation / not announced),
 *   2. the next places — departments with points at rank 2 or 3 (tied ranks shared, U-16),
 *   3. the full standings of all 14 departments.
 * Nothing is re-ranked or re-ordered here.
 */
export function TrophyBoard({
  trophy,
  board,
}: {
  trophy: EventPointTrophy;
  board: PublicTrophyBoard;
}) {
  const label = TROPHY_LABELS[trophy];
  const titleId = `results-${trophy}-title`;
  const next = board.standings.filter((s) => s.points > 0 && s.rank > 1 && s.rank <= 3);
  const tied = (rank: number) => board.standings.filter((s) => s.rank === rank).length > 1;
  return (
    <section
      data-vertical={TROPHY_ACCENT[trophy]}
      data-trophy={trophy}
      aria-labelledby={titleId}
      className="flex flex-col gap-4"
    >
      <h2 id={titleId} className="type-h3 text-fg">
        {label}
      </h2>
      <TrophyOutcome outcome={board.outcome} />
      {next.length > 0 && (
        <div>
          <h3 className="type-label text-fg-secondary">{resultsCopy.nextPlaces}</h3>
          <ol className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {next.map((s) => (
              <li
                key={s.departmentId}
                className="flex items-center gap-4 rounded-xl border border-line bg-surface p-4"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full border border-line-control font-semibold text-fg tabular-nums">
                  <span className="sr-only">Rank </span>
                  {`${tied(s.rank) ? "=" : ""}${s.rank}`}
                </span>
                <div className="min-w-0">
                  <p className="type-body break-words text-fg">{s.name}</p>
                  <p className="type-meta text-fg-muted tabular-nums">
                    {resultsCopy.points(s.points)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
      <StandingsTable rows={board.standings} caption={resultsCopy.standingsCaption(label)} />
    </section>
  );
}
