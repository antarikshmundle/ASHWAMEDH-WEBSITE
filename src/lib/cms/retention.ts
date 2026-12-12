import type { SupabaseClient } from "@supabase/supabase-js";
import { countExpiredRateLimits, purgeRateLimits } from "@/lib/security/rate-limit";
import { purgeState, type PurgeOutcome } from "@/lib/retention-report";

export { describePurge, type PurgeOutcome, type PurgeState } from "@/lib/retention-report";

/**
 * Data retention (Phase 0). MANUAL only: /admin/retention or `npm run cms:purge -- --live`.
 * There is no scheduled purge.
 *
 * Purged: expired rate-limit records (Phase 0) and Help Desk requests closed more than 90 days
 * ago (Feature 5); Lost & Found reports and claims 30 days after the festival ends (Feature 8;
 * nothing while the festival end time is not set).
 *
 * A purge runs bounded batches (PURGE_BATCH rows, at most PURGE_MAX_BATCHES per run), then
 * MEASURES what is still eligible. It is "complete" only when that measured count is 0; otherwise
 * "incomplete" (more batches pending — run again), or "error".
 */

export const PURGE_BATCH = 1000;
export const PURGE_MAX_BATCHES = 20;

export interface RetentionPolicy {
  id: string;
  label: string;
  policy: string;
  count: (client: SupabaseClient) => Promise<number>;
  purge: (client: SupabaseClient, batch: number) => Promise<number>;
}

export const RETENTION_POLICIES: readonly RetentionPolicy[] = [
  {
    id: "rate-limits",
    label: "Rate-limit records",
    policy:
      "Hashed counters (never raw addresses) for sign-in and form limits. Eligible one hour after their time window ends.",
    count: countExpiredRateLimits,
    purge: purgeRateLimits,
  },
  {
    id: "help-desk",
    label: "Help Desk requests",
    policy:
      "Names, contact details and messages. Eligible 90 days after the request was resolved or closed; open requests are never eligible.",
    count: (client) => helpDeskRpc(client, "cms_count_expired_help_requests"),
    purge: (client, batch) => helpDeskRpc(client, "cms_purge_help_requests", { p_batch: batch }),
  },
  {
    id: "lost-found",
    label: "Lost & Found reports and claims",
    policy:
      "Item reports (names, contact details, descriptions) with their claims and history. Eligible 30 days after the festival ends (SF-09); nothing is eligible while the festival end time is not set.",
    count: (client) => helpDeskRpc(client, "cms_count_expired_lost_found"),
    purge: (client, batch) => helpDeskRpc(client, "cms_purge_lost_found", { p_batch: batch }),
  },
];

/**
 * The Help Desk and Lost & Found retention functions. Before their migration is applied they do not exist
 * (PostgREST PGRST202 / Postgres 42883): then nothing is stored, so 0 is eligible and nothing is
 * deleted. Every other error is thrown (reported as an error, never as "complete").
 */
async function helpDeskRpc(
  client: SupabaseClient,
  fn: string,
  args?: Record<string, unknown>,
): Promise<number> {
  const { data, error } = await client.rpc(fn, args);
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return 0;
    throw new Error(`${fn} failed: ${error.message}`);
  }
  return Number(data);
}

/** Documentation only — nothing is purged for these yet (a later phase, or a decision still pending). */
export const FUTURE_POLICIES = [
  {
    label: "Feedback",
    policy:
      'Retention period not decided by the owner yet (privacy notice draft: "[owner to decide]"); it must be decided before the notice can be approved, and the form cannot open before that. Until then nothing is purged automatically; entries can be deleted one by one in Feedback.',
  },
] as const;

export function retentionPolicy(id: string): RetentionPolicy | undefined {
  return RETENTION_POLICIES.find((p) => p.id === id);
}

export async function purgePolicy(
  policy: RetentionPolicy,
  client: SupabaseClient,
  options: { batch?: number; maxBatches?: number } = {},
): Promise<PurgeOutcome> {
  const batch = options.batch ?? PURGE_BATCH;
  const maxBatches = options.maxBatches ?? PURGE_MAX_BATCHES;
  let deleted = 0;
  let batches = 0;
  let error: string | undefined;
  try {
    while (batches < maxBatches) {
      const n = await policy.purge(client, batch);
      batches += 1;
      deleted += n;
      if (n < batch) break;
    }
  } catch (e) {
    error = (e as Error).message;
  }
  let remaining: number | null = null;
  try {
    remaining = await policy.count(client);
  } catch (e) {
    error ??= (e as Error).message;
  }
  const state = purgeState(error, remaining);
  return { id: policy.id, deleted, batches, remaining, state, ...(error ? { error } : {}) };
}
