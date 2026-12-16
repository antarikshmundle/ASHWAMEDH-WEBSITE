import type { SupabaseClient } from "@supabase/supabase-js";
import { countExpiredRateLimits, purgeRateLimits } from "@/lib/security/rate-limit";
import { purgeState, type PurgeOutcome } from "@/lib/retention-report";

export { describePurge, type PurgeOutcome, type PurgeState } from "@/lib/retention-report";

/**
 * Data retention (Phase 0). MANUAL only: /admin/retention or `npm run cms:purge -- --live`.
 * There is no scheduled purge.
 *
 * Purged: expired rate-limit records (Phase 0) and Help Desk requests closed more than 90 days
 * ago (Feature 5); Lost & Found reports and claims, and Feedback (owner 2026-12-16, privacy notice
 * v1.0), 30 days after the festival ends (nothing while the festival end time is not set).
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
  {
    id: "feedback",
    label: "Feedback",
    policy:
      "Ratings, comments and their moderation state (published ones included). Eligible 30 days after the festival ends (privacy notice v1.0); nothing is eligible while the festival end time is not set.",
    count: countExpiredFeedback,
    purge: purgeFeedback,
  },
];

/* ---------- Feedback: 30 days after the festival ends ----------
 * Same rule as cms_count_expired_lost_found / cms_purge_lost_found, done with the service role's
 * existing table privileges (select + delete on feedback_entries), so no new database function or
 * migration is needed. Before the Feedback migration (missing table) nothing is stored: 0.
 */

const FEEDBACK_GRACE_MS = 30 * 24 * 60 * 60 * 1000;
const missingTable = (code?: string) => code === "PGRST205" || code === "42P01";

/** True once the festival end (Festival Settings) is set and at least 30 days have passed. */
async function feedbackEligible(client: SupabaseClient, now: Date): Promise<boolean> {
  const { data, error } = await client
    .from("festival_settings")
    .select("festival_ends_at")
    .eq("id", 1)
    .maybeSingle();
  if (error) {
    if (missingTable(error.code)) return false;
    throw new Error(`festival_settings read failed: ${error.message}`);
  }
  const ends = (data as { festival_ends_at: string | null } | null)?.festival_ends_at;
  if (!ends) return false;
  const endsAt = Date.parse(ends);
  if (Number.isNaN(endsAt)) return false;
  return now.getTime() >= endsAt + FEEDBACK_GRACE_MS;
}

export async function countExpiredFeedback(
  client: SupabaseClient,
  now: Date = new Date(),
): Promise<number> {
  if (!(await feedbackEligible(client, now))) return 0;
  const { count, error } = await client
    .from("feedback_entries")
    .select("id", { count: "exact", head: true });
  if (error) {
    if (missingTable(error.code)) return 0;
    throw new Error(`feedback count failed: ${error.message}`);
  }
  return count ?? 0;
}

/** Deletes at most `batch` eligible entries (oldest first) and returns how many. */
export async function purgeFeedback(
  client: SupabaseClient,
  batch: number,
  now: Date = new Date(),
): Promise<number> {
  if (!Number.isInteger(batch) || batch < 1 || batch > 10_000) throw new Error("invalid batch");
  if (!(await feedbackEligible(client, now))) return 0;
  const { data: rows, error } = await client
    .from("feedback_entries")
    .select("id")
    .order("created_at", { ascending: true })
    .limit(batch);
  if (error) {
    if (missingTable(error.code)) return 0;
    throw new Error(`feedback purge failed: ${error.message}`);
  }
  const ids = ((rows ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length === 0) return 0;
  const { data: deleted, error: deleteError } = await client
    .from("feedback_entries")
    .delete()
    .in("id", ids)
    .select("id");
  if (deleteError) throw new Error(`feedback purge failed: ${deleteError.message}`);
  return (deleted ?? []).length;
}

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
export const FUTURE_POLICIES: readonly { label: string; policy: string }[] = [
  {
    label: "Certificate records",
    policy:
      "Kept while certificate verification is offered on this website (privacy notice v1.0), so issued certificates can still be checked. Not purged here; revoke or delete them one by one in Certificates.",
  },
];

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
