/**
 * Server-side preparation and public selection of manual first-place tie resolutions (U-5, U-14,
 * U-15, U-23). Pure: no I/O. The R2-3 server layer reads the CURRENT records from the database,
 * passes them here, and calls `cms_record_tie_resolution` only with what this module returns.
 *
 * Trust rule: the tied snapshot and the result-set fingerprint are NEVER taken from request input.
 * Both are rebuilt from the fresh database read. The only request values used are the chosen
 * departments, the reason, the publish flag, the id of the current resolution the admin saw
 * (version check, enforced again by the database) and the fingerprint the admin saw — the latter
 * only to detect stale data; it is compared, never stored.
 */

import {
  RESOLVABLE_TROPHIES,
  danceTrophyOutcome,
  eventTrophyOutcome,
  resultSetFingerprint,
  validateTieResolution,
  type Problem,
  type ResolvableTrophy,
  type TrophyOutcome,
  type TrophyResultSet,
} from "@/lib/trophies";

const isResolvableTrophy = (value: unknown): value is ResolvableTrophy =>
  (RESOLVABLE_TROPHIES as readonly unknown[]).includes(value);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the admin form may contribute. Any other field on the request object is ignored. */
export interface TieResolutionRequest {
  trophy: unknown;
  departmentIds: readonly unknown[];
  reason: unknown;
  publish?: unknown;
  /** Id of the current (non-superseded) resolution the admin saw; null when there was none. */
  expectedCurrentId: unknown;
  /** Fingerprint shown with the form: compared with the fresh one to detect stale data. */
  seenFingerprint: unknown;
}

/** The trophy's records and settings as just read from the database by the server. */
export interface FreshTrophyState {
  set: TrophyResultSet;
  dancePointsEnabled: boolean;
}

/** Arguments for public.cms_record_tie_resolution, in parameter order. */
export interface RecordTieResolutionArgs {
  p_trophy: ResolvableTrophy;
  p_expected_current: string | null;
  p_tied_snapshot: { department_id: string; points: number }[];
  p_resolved: string[];
  p_fingerprint: string;
  p_reason: string;
  p_resolved_by: string;
  p_publish: boolean;
}

export type PreparedTieResolution =
  | { ok: true; args: RecordTieResolutionArgs; outcome: TrophyOutcome }
  | { ok: false; problems: Problem[] };

const problem = (code: string, message: string): Problem => ({ index: -1, code, message });

/** The trophy outcome from fresh records, ignoring any existing resolution (a new one replaces it). */
export function freshOutcome(trophy: ResolvableTrophy, fresh: FreshTrophyState): TrophyOutcome {
  return trophy === "cultural-dance"
    ? danceTrophyOutcome(
        fresh.dancePointsEnabled,
        fresh.set.dancePlacings ?? [],
        fresh.set.dancePoints ?? [],
      )
    : eventTrophyOutcome(trophy, fresh.set.events ?? []);
}

/**
 * Validates an admin's tie resolution against FRESH data and builds the database call. Rejects:
 * an unknown / non-resolvable trophy, a malformed expected-current id, stale data (the admin saw a
 * different result set), a first place that is not tied, and any choice `validateTieResolution`
 * rejects. `resolvedBy` comes from the admin session, never from the request.
 */
export async function prepareTieResolution(
  request: TieResolutionRequest,
  fresh: FreshTrophyState,
  resolvedBy: string,
): Promise<PreparedTieResolution> {
  if (!isResolvableTrophy(request.trophy))
    return { ok: false, problems: [problem("invalid-trophy", "This trophy cannot be resolved.")] };
  const trophy = request.trophy;
  const expected = request.expectedCurrentId;
  if (expected !== null && !(typeof expected === "string" && UUID.test(expected)))
    return { ok: false, problems: [problem("invalid-version", "Reload the page and try again.")] };

  const fingerprint = await resultSetFingerprint(trophy, fresh.set);
  if (request.seenFingerprint !== fingerprint)
    return {
      ok: false,
      problems: [
        problem("stale", "The results changed. Reload the page and review the tie again."),
      ],
    };

  const outcome = freshOutcome(trophy, fresh);
  const problems = validateTieResolution(outcome, {
    departmentIds: request.departmentIds,
    reason: request.reason,
  });
  if (problems.length > 0 || outcome.kind !== "tie-pending") return { ok: false, problems };

  return {
    ok: true,
    outcome,
    args: {
      p_trophy: trophy,
      p_expected_current: expected,
      p_tied_snapshot: outcome.tied.map((id) => ({ department_id: id, points: outcome.points })),
      p_resolved: request.departmentIds as string[],
      p_fingerprint: fingerprint,
      p_reason: (request.reason as string).trim(),
      p_resolved_by: resolvedBy,
      p_publish: request.publish === true,
    },
  };
}

/** A tie-resolution row as read by the server (column names as in the database). */
export interface TieResolutionRow {
  id: string;
  trophy: string;
  resolved_department_ids: readonly string[];
  result_set_fingerprint: string;
  is_published: boolean;
  superseded_at: string | Date | null;
}

/**
 * The one resolution the PUBLIC site may apply for a trophy: published, current
 * (`superseded_at IS NULL`) and recorded for exactly the current result set (stored fingerprint =
 * freshly computed fingerprint). Anything else — superseded, unpublished, stale, another trophy —
 * gives null, so the public view shows the tie as pending instead of an outdated decision. The
 * server query must also filter `superseded_at is null and is_published` (defence in depth).
 */
export function publicResolution(
  rows: readonly TieResolutionRow[],
  trophy: ResolvableTrophy,
  currentFingerprint: string,
): TieResolutionRow | null {
  const candidates = rows.filter(
    (r) =>
      r.trophy === trophy &&
      r.is_published === true &&
      r.superseded_at === null &&
      r.result_set_fingerprint === currentFingerprint,
  );
  // The database allows one current resolution per trophy; anything else is not trusted.
  return candidates.length === 1 ? candidates[0]! : null;
}
