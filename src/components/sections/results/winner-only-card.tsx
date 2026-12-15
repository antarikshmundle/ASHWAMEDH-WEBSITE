import { Medal } from "lucide-react";
import { departmentName, type DepartmentId } from "@/data/departments";
import { resultsCopy } from "@/lib/display";
import { TROPHY_LABELS, type WinnerOnlyTrophy } from "@/lib/trophies";
import { TROPHY_ACCENT } from "./trophy-accent";

/**
 * A winner-only trophy (Marchpast, Best Ambience Decoration; C-10, A-7) for the public leaderboard
 * (R2-6). Presentational only: exactly one published winning department, or "not announced". No
 * points, no ranks, no standings.
 */
export function WinnerOnlyCard({
  trophy,
  departmentId,
}: {
  trophy: WinnerOnlyTrophy;
  departmentId: DepartmentId | null;
}) {
  const titleId = `results-${trophy}-title`;
  return (
    <section
      data-vertical={TROPHY_ACCENT[trophy]}
      data-trophy={trophy}
      aria-labelledby={titleId}
      className={`flex flex-col gap-2 rounded-xl border bg-surface px-5 py-4 ${departmentId ? "border-accent" : "border-line"}`}
    >
      <h2 id={titleId} className="type-label text-fg-secondary">
        {TROPHY_LABELS[trophy]}
      </h2>
      {departmentId ? (
        <p className="flex items-center gap-2 type-title break-words text-fg">
          <Medal aria-hidden className="size-4 shrink-0 text-accent" />
          <span className="sr-only">{resultsCopy.winner}: </span>
          {departmentName(departmentId)}
        </p>
      ) : (
        <p className="type-body text-fg-muted">{resultsCopy.notAnnounced}</p>
      )}
    </section>
  );
}
