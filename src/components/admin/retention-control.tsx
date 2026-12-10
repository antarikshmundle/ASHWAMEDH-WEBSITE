"use client";

import { useRouter } from "next/navigation";
import { useActionState, type FormEvent } from "react";
import { purgeRetentionAction, type PurgeActionState } from "@/app/admin/retention/actions";
import { describePurge } from "@/lib/retention-report";

/**
 * Purge button for one retention policy (Phase 0). Asks for confirmation; reports exactly what
 * the server measured — "complete" only when no eligible records remain, otherwise "incomplete"
 * with a "Continue purge" button.
 */
export function RetentionControl({
  policy,
  label,
  eligible,
}: {
  policy: string;
  label: string;
  eligible: number;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState(
    async (previous: PurgeActionState, data: FormData) => {
      const next = await purgeRetentionAction(previous, data);
      router.refresh(); // fresh dry-run count
      return next;
    },
    { status: "idle", nonce: 0 } satisfies PurgeActionState,
  );

  const outcome = state.status === "done" ? state.outcome : undefined;
  const more = outcome?.state === "incomplete";
  const confirm = (event: FormEvent<HTMLFormElement>) => {
    if (
      !window.confirm(
        `Permanently delete expired ${label.toLowerCase()}? Only records past their retention period are deleted.`,
      )
    )
      event.preventDefault();
  };

  return (
    <div className="mt-4">
      <form action={action} onSubmit={confirm}>
        <input type="hidden" name="confirm" value="purge-expired" />
        <input type="hidden" name="policy" value={policy} />
        <button
          type="submit"
          disabled={pending || (eligible === 0 && !more)}
          className="h-12 rounded-md bg-accent-strong px-6 type-button text-on-accent hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending ? "Purging…" : more ? "Continue purge" : "Purge now"}
        </button>
      </form>
      <div aria-live="polite" className="mt-4 empty:hidden">
        {outcome && (
          <p
            role={outcome.state === "complete" ? "status" : "alert"}
            data-state={outcome.state}
            className={`rounded-md border px-4 py-3 type-body-sm text-fg ${
              outcome.state === "complete" ? "border-line bg-surface" : "border-accent bg-surface-2"
            }`}
          >
            {describePurge(outcome)}
          </p>
        )}
        {state.status === "error" && (
          <p
            role="alert"
            className="rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
          >
            The purge could not run — the database is unavailable. Nothing was confirmed deleted.
          </p>
        )}
        {(state.status === "not-confirmed" || state.status === "unknown-policy") && (
          <p
            role="alert"
            className="rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
          >
            Nothing was deleted: the request was not confirmed.
          </p>
        )}
      </div>
    </div>
  );
}
