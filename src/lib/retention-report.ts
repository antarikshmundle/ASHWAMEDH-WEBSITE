/**
 * Retention purge results (Phase 0) — pure types and wording, safe for client components.
 * "complete" is only ever reported when the remaining count was MEASURED as 0.
 */

export type PurgeState = "complete" | "incomplete" | "error";

export interface PurgeOutcome {
  id: string;
  deleted: number;
  batches: number;
  /** Measured after the run; null only when even the count failed. */
  remaining: number | null;
  state: PurgeState;
  error?: string;
}

export function purgeState(error: string | undefined, remaining: number | null): PurgeState {
  if (error) return "error";
  return remaining === 0 ? "complete" : "incomplete";
}

/** User-facing summary. Never says "complete" unless the measured remaining count is 0. */
export function describePurge(outcome: PurgeOutcome): string {
  const deleted = `${outcome.deleted} deleted in ${outcome.batches} batch${outcome.batches === 1 ? "" : "es"}`;
  if (outcome.state === "complete") return `Complete — ${deleted}. No eligible records remain.`;
  if (outcome.state === "incomplete")
    return `Purge incomplete — ${deleted}; ${outcome.remaining} eligible record${outcome.remaining === 1 ? "" : "s"} remain. More batches are pending: run the purge again.`;
  return `Stopped after an error — ${deleted}. Remaining: ${outcome.remaining ?? "unknown"}.`;
}
