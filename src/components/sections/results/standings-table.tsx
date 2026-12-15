import { resultsCopy } from "@/lib/display";
import type { DepartmentStanding } from "@/lib/trophies";

/**
 * Department standings of one points-based board (R2-6). Presentational only: the rows come from the
 * calculation layer already ranked and ordered (competition ranking, equal points in department-master
 * order) and are never re-sorted here. All supplied rows are shown — all 14 departments.
 *
 * A tied rank is shown as "=N" (the existing leaderboard pattern). A department on 0 points gets a
 * neutral rank ("–", A-3): it holds no place.
 */
export function StandingsTable({
  rows,
  caption,
}: {
  rows: readonly DepartmentStanding[];
  caption: string;
}) {
  const tied = (row: DepartmentStanding) => rows.filter((r) => r.rank === row.rank).length > 1;
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface">
      <table className="w-full text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line type-meta text-fg-muted">
            <th scope="col" className="w-16 px-4 py-3">
              Rank
            </th>
            <th scope="col" className="px-4 py-3">
              Department
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Points
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const placed = row.points > 0;
            const first = placed && row.rank === 1;
            return (
              <tr
                key={row.departmentId}
                className={`border-b border-line-subtle last:border-b-0 ${placed && row.rank <= 3 ? "bg-surface-2" : ""}`}
              >
                <td
                  className={`px-4 py-3 font-semibold tabular-nums ${first ? "text-accent" : placed ? "text-fg" : "text-fg-muted"}`}
                >
                  {placed ? (
                    `${tied(row) ? "=" : ""}${row.rank}`
                  ) : (
                    <>
                      <span aria-hidden>–</span>
                      <span className="sr-only">{resultsCopy.noPoints}</span>
                    </>
                  )}
                </td>
                <th scope="row" className="px-4 py-3 text-left font-normal">
                  <span className="block type-body break-words text-fg">{row.name}</span>
                </th>
                <td className="px-4 py-3 text-right type-body font-semibold text-fg tabular-nums">
                  {row.points}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
