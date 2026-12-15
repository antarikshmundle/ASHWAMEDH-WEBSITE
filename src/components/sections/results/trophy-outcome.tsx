import { Medal } from "lucide-react";
import { departmentName, type DepartmentId } from "@/data/departments";
import type { PublicTrophyOutcome } from "@/lib/cms/results";
import { resultsCopy } from "@/lib/display";

const names = (ids: readonly DepartmentId[]) => ids.map(departmentName);

/**
 * The public first-place outcome of one trophy (R2-6). Presentational only. It receives only the
 * public outcome (department ids, never decision ids or reasons) and renders one of five states:
 *   - no-result      → "not announced", no first-place card (also A-3: nothing at zero);
 *   - winner         → the trophy holder;
 *   - resolved-single → the trophy holder, shown like a winner (the decision's reason stays admin-only);
 *   - tie-pending    → awaiting confirmation, with the tied departments — never a holder;
 *   - resolved-joint → the joint holders (wording U-24 open, see resultsCopy.pendingOwnerWording).
 */
export function TrophyOutcome({ outcome }: { outcome: PublicTrophyOutcome }) {
  const pending = resultsCopy.pendingOwnerWording;
  switch (outcome.kind) {
    case "no-result":
      return <p className="type-body text-fg-muted">{resultsCopy.notAnnounced}</p>;
    case "tie-pending":
      return (
        <div
          data-outcome="tie-pending"
          className="rounded-xl border border-line bg-surface px-5 py-4"
        >
          <p className="type-label text-fg-secondary">{pending.awaitingConfirmation}</p>
          <p className="mt-1 type-body text-fg">
            {pending.tiedBetween}{" "}
            <span className="font-semibold">{names(outcome.tied).join(", ")}</span> (
            {resultsCopy.points(outcome.points)}).
          </p>
        </div>
      );
    case "winner":
    case "resolved-single":
    case "resolved-joint": {
      const joint = outcome.kind === "resolved-joint";
      const holders = joint ? outcome.departmentIds : [outcome.departmentId];
      return (
        <div
          data-outcome={outcome.kind}
          className="rounded-xl border border-accent bg-surface px-5 py-4 shadow-[0_0_32px_color-mix(in_oklab,var(--accent)_18%,transparent)]"
        >
          <p className="type-label text-fg-secondary">
            {joint ? pending.jointHolders : resultsCopy.holder}
          </p>
          <ul className="mt-1 flex flex-col gap-1">
            {names(holders).map((name) => (
              <li key={name} className="flex items-center gap-2 type-title break-words text-fg">
                <Medal aria-hidden className="size-4 shrink-0 text-accent" />
                {name}
              </li>
            ))}
          </ul>
        </div>
      );
    }
  }
}
