import { Medal } from "lucide-react";
import { departmentName } from "@/data/departments";
import type { PublicTrophyOutcome } from "@/lib/cms/results";
import { resultsCopy } from "@/lib/display";
import { TROPHY_LABELS, type TrophyId } from "@/lib/trophies";
import { TROPHY_ACCENT } from "./trophy-accent";

/**
 * One trophy on the homepage Results & Trophy Winners section (R2-6, U-9): a compact card with the
 * trophy's first-place outcome only — no standings, ranks, points tables or placings. Presentational
 * only; same five public states as TrophyOutcome (no-result → "not announced"; tie-pending → awaiting
 * confirmation with the tied departments, never a holder; joint wording U-24 kept pending).
 */
export function CompactTrophyCard({
  trophy,
  outcome,
}: {
  trophy: TrophyId;
  outcome: PublicTrophyOutcome;
}) {
  const titleId = `home-results-${trophy}-title`;
  const pending = resultsCopy.pendingOwnerWording;
  const decided =
    outcome.kind === "winner" ||
    outcome.kind === "resolved-single" ||
    outcome.kind === "resolved-joint";
  const holders =
    outcome.kind === "resolved-joint"
      ? outcome.departmentIds
      : outcome.kind === "winner" || outcome.kind === "resolved-single"
        ? [outcome.departmentId]
        : [];
  return (
    <li
      data-vertical={TROPHY_ACCENT[trophy]}
      data-trophy={trophy}
      data-outcome={outcome.kind}
      aria-labelledby={titleId}
      className={`flex flex-col gap-2 rounded-xl border bg-surface px-5 py-4 ${decided ? "border-accent" : "border-line"}`}
    >
      <h3 id={titleId} className="type-label text-fg-secondary">
        {TROPHY_LABELS[trophy]}
      </h3>
      {decided ? (
        <>
          {outcome.kind === "resolved-joint" && (
            <p className="type-meta text-fg-muted">{pending.jointHolders}</p>
          )}
          <ul className="flex flex-col gap-1">
            {holders.map((id) => (
              <li key={id} className="flex items-center gap-2 type-title break-words text-fg">
                <Medal aria-hidden className="size-4 shrink-0 text-accent" />
                <span className="sr-only">{resultsCopy.holder}: </span>
                {departmentName(id)}
              </li>
            ))}
          </ul>
        </>
      ) : outcome.kind === "tie-pending" ? (
        <>
          <p className="type-body-sm text-fg">{pending.awaitingConfirmation}</p>
          <p className="type-meta text-fg-muted">
            {pending.tiedBetween} {outcome.tied.map(departmentName).join(", ")}
          </p>
        </>
      ) : (
        <p className="type-body-sm text-fg-muted">{resultsCopy.notAnnounced}</p>
      )}
    </li>
  );
}
