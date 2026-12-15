import { departmentName, type DepartmentId } from "@/data/departments";
import { resultsCopy } from "@/lib/display";
import { EVENT_POSITION_LABELS, EVENT_POSITIONS, type EventPosition } from "@/lib/trophies";

/**
 * Published winners of one event (R2-6, U-18) for its event-detail page. Presentational only: it
 * receives the event's published, active results (position + department, nothing else) and lists
 * the 1st and 2nd holders. Any number of departments may share a position (U-17), and a joint 1st
 * may sit alongside a separate 2nd. Nothing published → renders nothing.
 */
export function EventWinners({
  winners,
}: {
  winners: readonly { position: EventPosition; departmentId: DepartmentId }[];
}) {
  const groups = EVENT_POSITIONS.map((position) => ({
    position,
    departments: winners.filter((w) => w.position === position).map((w) => w.departmentId),
  })).filter((g) => g.departments.length > 0);
  if (groups.length === 0) return null;
  return (
    <section
      aria-labelledby="event-winners-title"
      className="rounded-xl border border-line bg-surface px-5 py-4"
    >
      <h2 id="event-winners-title" className="type-label text-fg-secondary">
        {resultsCopy.eventWinners}
      </h2>
      <dl className="mt-2 flex flex-col gap-2">
        {groups.map((g) => (
          <div key={g.position} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <dt
              className={`w-10 shrink-0 font-semibold tabular-nums ${g.position === 1 ? "text-accent" : "text-fg"}`}
            >
              {EVENT_POSITION_LABELS[g.position]}
            </dt>
            <dd className="min-w-0 type-body break-words text-fg">
              {g.departments.map(departmentName).join(", ")}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
