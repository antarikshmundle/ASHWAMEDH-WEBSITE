import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DepartmentId } from "@/data/departments";
import { requireAdmin } from "@/lib/admin/auth";
import {
  prepareTieResolution,
  publicResolution,
  type FreshTrophyState,
  type TieResolutionRow,
} from "@/lib/tie-resolution";
import {
  EVENT_POINT_TROPHIES,
  RESOLVABLE_TROPHIES,
  RESULTS_SETTINGS_DEFAULTS,
  WINNER_ONLY_TROPHIES,
  danceSettingsOf,
  danceTrophyOutcome,
  eventTrophy,
  eventTrophyOutcome,
  eventTrophyStandings,
  publicDanceView,
  resultSetFingerprint,
  validateDancePlacings,
  validateDancePoints,
  validateEventResults,
  validateWinnerOnlyResults,
  winnerOnlyWinner,
  type DancePlacingRecord,
  type DancePointsRecord,
  type DepartmentStanding,
  type EventPointTrophy,
  type EventPosition,
  type EventResultRecord,
  type Problem,
  type PublicDanceView,
  type ResolutionInput,
  type ResolvableTrophy,
  type ResultRecordBase,
  type ResultsVisibilitySettings,
  type TrophyOutcome,
  type TrophyResultSet,
  type WinnerOnlyRecord,
  type WinnerOnlyTrophy,
} from "@/lib/trophies";
import type { CollectionOutcome } from "./collections";
import { contentSourceMode, localResultsPreviewEnabled } from "./config";
import type { FieldErrors } from "./event-form";
import {
  actorOf,
  parseDancePlacing,
  parseDancePointsEntry,
  parseEventResult,
  parseVersion,
  parseVoidReason,
  parseWinnerOnly,
  toDancePoints,
  type CommonResultPayload,
  type DancePlacingValues,
  type DancePointsValues,
  type EventResultValues,
  type Parsed,
  type WinnerOnlyValues,
} from "./results-form";
import { expireResults, expireResultsSettings } from "./revalidate";
import { CMS_TABLES, RESULTS_SETTINGS_TAG, RESULTS_TAG } from "./schema";
import { cmsAdminClient, cmsPublicReadClient } from "./server";

/**
 * Results & Trophy server layer (R2-3). Admin services for the four result kinds, the four
 * visibility switches and manual first-place tie decisions; the public read model.
 *
 * Rules (docs/requirements/results-trophy-r2-plan.md §B, "R2-3 requirements"):
 *  1. Every admin function starts with requireAdmin(); every insert and update sends `changed_by` =
 *     the session's `sub` (shared admin account, U-14). An invalid account identifier writes nothing.
 *  2. Every event-result write path (create, edit, publish, unpublish, void) runs
 *     validateEventResults() on the affected record with its active siblings: removed or unknown
 *     events (A-9) and duplicates are rejected before the database is asked.
 *  3. SQLSTATE 23505 on trophy_tie_resolutions_one_current → the version-conflict response.
 *  4. The record version is the database `revision` (optimistic concurrency: `revision = version`
 *     on every update); `dance_points.points` (numeric) is converted to a number on read.
 *  5. Nothing here writes `results_history`: the database audit triggers do (direct inserts are
 *     refused by the database anyway).
 *  6. Tie decisions: the tied snapshot and the fingerprint are rebuilt from a FRESH database read and
 *     checked by prepareTieResolution(); only its arguments reach cms_record_tie_resolution, which
 *     repeats the expected-current check.
 *  7. Public tie decisions: only current (`superseded_at is null`) and published rows are read, and
 *     publicResolution() applies one only when its fingerprint equals the freshly computed one.
 *
 * Public: only published, active results; the fingerprint inputs (id, revision, event, position,
 * department, publish / void state) are read server-side to verify decisions and never returned.
 * Admin notes, evidence, reasons, changed_by and history never leave the admin functions.
 */

type Client = SupabaseClient;
type Row = Record<string, unknown>;
type DbError = { code?: string; message: string };

const T = CMS_TABLES;
const missingTable = (code?: string) => code === "PGRST205" || code === "42P01";

const CONFLICT = "Someone changed this result — reload the page and try again.";
const FAILED = "Something went wrong — nothing was changed. Please try again.";
const BAD_SESSION = "Your admin session is not valid for saving results. Sign in again.";
const fail = (reason: "conflict" | "failed", error = reason === "conflict" ? CONFLICT : FAILED) =>
  ({ ok: false, reason, error }) as const;
const invalid = (
  errors: FieldErrors,
  error = "Please fix the marked fields.",
): CollectionOutcome => ({
  ok: false,
  reason: "invalid",
  error,
  errors,
});

/* ---------- row ↔ record mapping (req. 4) ---------- */

/** Columns needed to build domain records and fingerprints. No admin-only data. */
const EVENT_RECORD_SELECT =
  "id, revision, event_slug, position, department_id, is_published, voided_at";
const PLACING_RECORD_SELECT = "id, revision, position, department_id, is_published, voided_at";
const POINTS_RECORD_SELECT = "id, revision, department_id, points, is_published, voided_at";
const WINNER_RECORD_SELECT = "id, revision, trophy, department_id, is_published, voided_at";
const ADMIN_EXTRA =
  "published_at, void_reason, admin_note, source_kind, source_reference, source_date, changed_by, created_at, updated_at";
const SETTINGS_SELECT =
  "public_leaderboard_visible, homepage_section_visible, dance_results_visible, dance_points_enabled";
const PUBLIC_RESOLUTION_SELECT =
  "id, trophy, resolved_department_ids, result_set_fingerprint, is_published, superseded_at";
const ADMIN_RESOLUTION_SELECT =
  "id, trophy, tied_snapshot, resolved_department_ids, outcome, result_set_fingerprint, reason, resolved_by, resolved_at, is_published, stale_at, superseded_at, superseded_by, updated_at";
const HISTORY_SELECT = "id, table_name, record_id, action, changed_by, before, after, changed_at";

const base = (r: Row): ResultRecordBase => ({
  id: String(r.id),
  version: String(r.revision),
  published: r.is_published === true,
  voided: r.voided_at !== null && r.voided_at !== undefined,
});
export const toEventRecord = (r: Row): EventResultRecord => ({
  ...base(r),
  eventSlug: String(r.event_slug),
  position: Number(r.position),
  departmentId: String(r.department_id),
});
export const toPlacingRecord = (r: Row): DancePlacingRecord => ({
  ...base(r),
  position: Number(r.position),
  departmentId: String(r.department_id),
});
/** Invalid stored points become NaN: the validators flag them and they never count. */
export const toPointsRecord = (r: Row): DancePointsRecord => ({
  ...base(r),
  departmentId: String(r.department_id),
  points: toDancePoints(r.points) ?? Number.NaN,
});
export const toWinnerRecord = (r: Row): WinnerOnlyRecord => ({
  ...base(r),
  trophy: String(r.trophy),
  departmentId: String(r.department_id),
});

/* ---------- the four result kinds ---------- */

interface KindSpec<
  R extends ResultRecordBase,
  V,
  P extends CommonResultPayload & { is_published: boolean },
> {
  table: string;
  recordSelect: string;
  toRecord: (row: Row) => R;
  parse: (values: V) => Parsed<P>;
  /** The record the payload would produce (for validation before the write). */
  fromPayload: (payload: P, base: ResultRecordBase) => R;
  /** Payload keys that form the record's EDITABLE content (sent on edit). */
  content: readonly (keyof P & string)[];
  /** Content that may never change on edit (a correction = void + new record, U-22). */
  fixed?: (payload: P, stored: R) => FieldErrors | null;
  /**
   * True when an edit changes a MATERIAL field of a PUBLISHED record, which must then be
   * re-published explicitly (owner decisions U-25 for event results, U-26 for Dance placings, Dance
   * points and winner-only results): the same version-checked UPDATE also sets is_published = false.
   * Note / evidence-only edits keep the publication state.
   */
  unpublishOnEdit?: (payload: P, stored: R) => boolean;
  /** Siblings to validate with: active rows with the same value in this column (null = whole table). */
  scope: ((record: R) => { column: string; value: string }) | null;
  validate: (records: R[], candidate: R) => Problem[];
  duplicate: { field: string; message: string };
}

const COMMON_KEYS = ["admin_note", "source_kind", "source_reference", "source_date"] as const;

const EVENT: KindSpec<
  EventResultRecord,
  EventResultValues,
  ReturnType<typeof parseEventResult> extends Parsed<infer P> ? P : never
> = {
  table: T.eventResults,
  recordSelect: EVENT_RECORD_SELECT,
  toRecord: toEventRecord,
  parse: (v) => parseEventResult(v),
  fromPayload: (p, b) => ({
    ...b,
    eventSlug: p.event_slug,
    position: p.position,
    departmentId: p.department_id,
  }),
  // event_slug is NOT editable: moving a result to another event is a correction (void + new).
  content: ["position", "department_id"],
  // U-25: a published result whose department or position changes is unpublished by the edit.
  unpublishOnEdit: (p, stored) =>
    p.position !== stored.position || p.department_id !== stored.departmentId,
  fixed: (p, stored) =>
    p.event_slug === stored.eventSlug
      ? null
      : {
          eventSlug:
            "The event of a result cannot be changed. Void this result and enter a new one for the right event.",
        },
  scope: (r) => ({ column: "event_slug", value: r.eventSlug }),
  // An unknown or removed slug has no trophy; it is reported as `unknown-event` whatever trophy is
  // passed, so the first one is used as the frame (A-9).
  validate: (records, candidate) =>
    validateEventResults(eventTrophy(candidate.eventSlug) ?? EVENT_POINT_TROPHIES[0], records),
  duplicate: {
    field: "departmentId",
    message: "This department already has a position in this event.",
  },
};

const PLACING: KindSpec<
  DancePlacingRecord,
  DancePlacingValues,
  ReturnType<typeof parseDancePlacing> extends Parsed<infer P> ? P : never
> = {
  table: T.dancePlacings,
  recordSelect: PLACING_RECORD_SELECT,
  toRecord: toPlacingRecord,
  parse: (v) => parseDancePlacing(v),
  fromPayload: (p, b) => ({ ...b, position: p.position, departmentId: p.department_id }),
  content: ["position", "department_id"],
  // U-26: a published placing whose department or placing changes is unpublished by the edit.
  unpublishOnEdit: (p, stored) =>
    p.position !== stored.position || p.department_id !== stored.departmentId,
  scope: null,
  validate: (records) => validateDancePlacings(records),
  duplicate: {
    field: "position",
    message: "This position or department already has a Dance placing.",
  },
};

const POINTS: KindSpec<
  DancePointsRecord,
  DancePointsValues,
  ReturnType<typeof parseDancePointsEntry> extends Parsed<infer P> ? P : never
> = {
  table: T.dancePoints,
  recordSelect: POINTS_RECORD_SELECT,
  toRecord: toPointsRecord,
  parse: (v) => parseDancePointsEntry(v),
  fromPayload: (p, b) => ({ ...b, departmentId: p.department_id, points: p.points }),
  content: ["department_id", "points"],
  // U-26: a published points entry whose department or points change is unpublished by the edit.
  unpublishOnEdit: (p, stored) =>
    p.department_id !== stored.departmentId || p.points !== stored.points,
  scope: null,
  validate: (records) => validateDancePoints(records),
  duplicate: { field: "departmentId", message: "This department already has Dance points." },
};

const WINNER: KindSpec<
  WinnerOnlyRecord,
  WinnerOnlyValues,
  ReturnType<typeof parseWinnerOnly> extends Parsed<infer P> ? P : never
> = {
  table: T.winnerOnlyResults,
  recordSelect: WINNER_RECORD_SELECT,
  toRecord: toWinnerRecord,
  parse: (v) => parseWinnerOnly(v),
  fromPayload: (p, b) => ({ ...b, trophy: p.trophy, departmentId: p.department_id }),
  content: ["trophy", "department_id"],
  // U-26: a published winner whose department (or trophy) changes is unpublished by the edit.
  unpublishOnEdit: (p, stored) =>
    p.department_id !== stored.departmentId || p.trophy !== stored.trophy,
  scope: (r) => ({ column: "trophy", value: r.trophy }),
  validate: (records) => validateWinnerOnlyResults(records),
  duplicate: { field: "trophy", message: "This trophy already has a winner." },
};

const FIELD_OF_PROBLEM: Record<string, string> = {
  "unknown-event": "eventSlug",
  "wrong-trophy": "eventSlug",
  "invalid-position": "position",
  "duplicate-position": "position",
  "unknown-department": "departmentId",
  "duplicate-department": "departmentId",
  "invalid-points": "points",
  "joint-winner": "trophy",
  "not-winner-only": "trophy",
};

/** Active siblings of the candidate (fresh read), excluding the record itself. */
async function siblings<R extends ResultRecordBase>(
  client: Client,
  spec: KindSpec<R, never, never>,
  candidate: R,
): Promise<{ records: R[] } | { error: DbError }> {
  let query = client.from(spec.table).select(spec.recordSelect).is("voided_at", null);
  const scope = spec.scope?.(candidate);
  if (scope) query = query.eq(scope.column, scope.value);
  const { data, error } = await query;
  if (error) return { error };
  return {
    records: ((data ?? []) as unknown as Row[])
      .map(spec.toRecord)
      .filter((r) => r.id !== candidate.id),
  };
}

/**
 * Problem codes skipped for RETIREMENT operations (unpublish, void) only: a result whose event was
 * removed from the inventory after it was entered must still be retirable. Nothing else is skipped.
 */
const RETIREMENT_SKIPS = ["unknown-event"] as const;

/** Runs the R2-1 validator for the candidate among its active siblings (req. 2 for events). */
async function check<R extends ResultRecordBase>(
  client: Client,
  spec: KindSpec<R, never, never>,
  candidate: R,
  skip: readonly string[] = [],
): Promise<{ errors: FieldErrors } | { error: DbError }> {
  const read = await siblings(client, spec, candidate);
  if ("error" in read) return read;
  const all = [...read.records, candidate];
  const errors: FieldErrors = {};
  for (const p of spec.validate(all, candidate))
    if (p.index === all.length - 1 && !skip.includes(p.code))
      errors[FIELD_OF_PROBLEM[p.code] ?? "form"] ??= p.message;
  return { errors };
}

function writeError(
  error: DbError,
  spec: { duplicate: { field: string; message: string } },
): CollectionOutcome {
  const m = error.message ?? "";
  if (m.includes("cms_version_conflict")) return fail("conflict");
  if (m.includes("results_voided_final"))
    return invalid(
      { form: "This result is voided and can no longer change." },
      "This result is voided.",
    );
  if (m.includes("results_void_with_changes"))
    return invalid(
      { form: "Void a result without changing it." },
      "Void a result without changing it.",
    );
  if (error.code === "23505")
    return invalid({ [spec.duplicate.field]: spec.duplicate.message }, spec.duplicate.message);
  if (error.code === "23503")
    return invalid(
      { form: "The event or department is not available in the CMS. Reload the page." },
      "The event or department is not available.",
    );
  if (error.code === "23514" || error.code === "23502") {
    // Server log only: the code and the constraint / column named in the message. The error's
    // DETAIL (which can contain the row, e.g. an admin note) is never logged or returned.
    const name = /(?:constraint|column) "([^"]+)"/.exec(m)?.[1] ?? "unknown";
    console.error(`[cms] results write rejected by the database: ${error.code} ${name}`);
    return invalid({ form: "The database rejected these values." }, "Please check the values.");
  }
  console.error(`[cms] results write failed: ${error.code ?? ""} ${m}`);
  return fail("failed");
}

/** The admin account identifier for `changed_by`, or null (then nothing is written). */
async function sessionActor(): Promise<string | null> {
  return actorOf(await requireAdmin());
}

/** After any successful write: stale check, then cache expiry (switch changes expire both tags). */
async function done(
  client: Client,
  scope: "data" | "settings" = "data",
): Promise<CollectionOutcome> {
  await markStaleResolutions(client);
  await (scope === "settings" ? expireResultsSettings() : expireResults());
  return { ok: true };
}

async function readRecord<R extends ResultRecordBase>(
  client: Client,
  spec: KindSpec<R, never, never>,
  id: string,
): Promise<{ record: R | null } | { error: DbError }> {
  const { data, error } = await client
    .from(spec.table)
    .select(spec.recordSelect)
    .eq("id", id)
    .maybeSingle();
  if (error) return { error };
  return { record: data ? spec.toRecord(data as unknown as Row) : null };
}

/** UPDATE … WHERE id = ? AND revision = version — 0 rows means someone else changed it (req. 4). */
async function versionedUpdate(
  client: Client,
  table: string,
  id: string,
  version: number,
  patch: Row,
) {
  const { data, error } = await client
    .from(table)
    .update(patch)
    .eq("id", id)
    .eq("revision", version)
    .select("id");
  return { data: data as unknown[] | null, error: error as DbError | null };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function createResult<
  R extends ResultRecordBase,
  V,
  P extends CommonResultPayload & { is_published: boolean },
>(spec: KindSpec<R, V, P>, values: V): Promise<CollectionOutcome> {
  const actor = await sessionActor();
  if (!actor) return fail("failed", BAD_SESSION);
  const parsed = spec.parse(values);
  if (!parsed.ok) return invalid(parsed.errors);
  const { client } = cmsAdminClient();
  const candidate = spec.fromPayload(parsed.payload, {
    id: "(new)",
    version: "0",
    published: parsed.payload.is_published,
    voided: false,
  });
  const checked = await check(client, spec as never, candidate);
  if ("error" in checked) return writeError(checked.error, spec);
  if (Object.keys(checked.errors).length) return invalid(checked.errors);
  const { error } = await client
    .from(spec.table)
    .insert({ ...parsed.payload, changed_by: actor })
    .select("id");
  if (error) return writeError(error, spec);
  return done(client);
}

async function saveResult<
  R extends ResultRecordBase,
  V,
  P extends CommonResultPayload & { is_published: boolean },
>(
  spec: KindSpec<R, V, P>,
  id: string,
  versionInput: unknown,
  values: V,
): Promise<CollectionOutcome> {
  const actor = await sessionActor();
  if (!actor) return fail("failed", BAD_SESSION);
  const version = parseVersion(versionInput);
  if (!UUID.test(id) || version === null) return fail("conflict");
  const parsed = spec.parse(values);
  if (!parsed.ok) return invalid(parsed.errors);
  const { client } = cmsAdminClient();
  const current = await readRecord(client, spec as never, id);
  if ("error" in current) return writeError(current.error, spec);
  const stored = current.record as R | null;
  if (!stored || stored.version !== String(version)) return fail("conflict");
  if (stored.voided) return writeError({ message: "results_voided_final" }, spec);
  const fixedErrors = spec.fixed?.(parsed.payload, stored);
  if (fixedErrors) return invalid(fixedErrors, Object.values(fixedErrors)[0]);
  // An edit never PUBLISHES (the client's status is ignored here). It UNPUBLISHES a published record
  // only when a material field changed (U-25 event results, U-26 Dance placings / points and
  // winner-only results) — in the same version-checked UPDATE, so a conflict changes nothing at all.
  const unpublish = stored.published && (spec.unpublishOnEdit?.(parsed.payload, stored) ?? false);
  const candidate = spec.fromPayload(parsed.payload, {
    ...stored,
    published: stored.published && !unpublish,
  });
  const checked = await check(client, spec as never, candidate);
  if ("error" in checked) return writeError(checked.error, spec);
  if (Object.keys(checked.errors).length) return invalid(checked.errors);
  const patch: Row = { changed_by: actor };
  for (const key of [...spec.content, ...COMMON_KEYS]) patch[key] = parsed.payload[key as keyof P];
  if (unpublish) patch.is_published = false;
  const { data, error } = await versionedUpdate(client, spec.table, id, version, patch);
  if (error) return writeError(error, spec);
  if (!data?.length) return fail("conflict");
  return done(client);
}

async function setPublished<R extends ResultRecordBase>(
  spec: KindSpec<R, never, never>,
  id: string,
  versionInput: unknown,
  published: unknown,
): Promise<CollectionOutcome> {
  const actor = await sessionActor();
  if (!actor) return fail("failed", BAD_SESSION);
  if (typeof published !== "boolean") return invalid({ status: "Choose Draft or Published." });
  const version = parseVersion(versionInput);
  if (!UUID.test(id) || version === null) return fail("conflict");
  const { client } = cmsAdminClient();
  const current = await readRecord(client, spec, id);
  if ("error" in current) return writeError(current.error, spec);
  const stored = current.record;
  if (!stored || stored.version !== String(version)) return fail("conflict");
  if (stored.voided) return writeError({ message: "results_voided_final" }, spec);
  // Publishing applies every rule; unpublishing is a retirement and skips only `unknown-event`.
  const checked = await check(
    client,
    spec,
    { ...stored, published },
    published ? [] : RETIREMENT_SKIPS,
  );
  if ("error" in checked) return writeError(checked.error, spec);
  if (Object.keys(checked.errors).length) return invalid(checked.errors);
  const { data, error } = await versionedUpdate(client, spec.table, id, version, {
    is_published: published,
    changed_by: actor,
  });
  if (error) return writeError(error, spec);
  if (!data?.length) return fail("conflict");
  return done(client);
}

/**
 * Voids a result (U-22): irreversible, reason mandatory; the database sets voided_at and
 * unpublishes. The stored record is validated first (req. 2) except for `unknown-event`: a result
 * whose event was removed after it was entered can always be retired.
 */
async function voidResult<R extends ResultRecordBase>(
  spec: KindSpec<R, never, never>,
  id: string,
  versionInput: unknown,
  reasonInput: unknown,
): Promise<CollectionOutcome> {
  const actor = await sessionActor();
  if (!actor) return fail("failed", BAD_SESSION);
  const reason = parseVoidReason(reasonInput);
  if (!reason.ok) return invalid({ voidReason: reason.error });
  const version = parseVersion(versionInput);
  if (!UUID.test(id) || version === null) return fail("conflict");
  const { client } = cmsAdminClient();
  const current = await readRecord(client, spec, id);
  if ("error" in current) return writeError(current.error, spec);
  const stored = current.record;
  if (!stored || stored.version !== String(version)) return fail("conflict");
  if (stored.voided) return writeError({ message: "results_voided_final" }, spec);
  const checked = await check(client, spec, stored, RETIREMENT_SKIPS);
  if ("error" in checked) return writeError(checked.error, spec);
  if (Object.keys(checked.errors).length) return invalid(checked.errors);
  const { data, error } = await versionedUpdate(client, spec.table, id, version, {
    void_reason: reason.reason,
    changed_by: actor,
  });
  if (error) return writeError(error, spec);
  if (!data?.length) return fail("conflict");
  return done(client);
}

/* event results (Technomedh, Cultural Events, Sports) */
export const createEventResult = (values: EventResultValues) => createResult(EVENT, values);
export const saveEventResult = (id: string, version: unknown, values: EventResultValues) =>
  saveResult(EVENT, id, version, values);
export const setEventResultPublished = (id: string, version: unknown, published: unknown) =>
  setPublished(EVENT as never, id, version, published);
export const voidEventResult = (id: string, version: unknown, reason: unknown) =>
  voidResult(EVENT as never, id, version, reason);

/* Cultural Dance placings */
export const createDancePlacing = (values: DancePlacingValues) => createResult(PLACING, values);
export const saveDancePlacing = (id: string, version: unknown, values: DancePlacingValues) =>
  saveResult(PLACING, id, version, values);
export const setDancePlacingPublished = (id: string, version: unknown, published: unknown) =>
  setPublished(PLACING as never, id, version, published);
export const voidDancePlacing = (id: string, version: unknown, reason: unknown) =>
  voidResult(PLACING as never, id, version, reason);

/* Cultural Dance points */
export const createDancePoints = (values: DancePointsValues) => createResult(POINTS, values);
export const saveDancePoints = (id: string, version: unknown, values: DancePointsValues) =>
  saveResult(POINTS, id, version, values);
export const setDancePointsPublished = (id: string, version: unknown, published: unknown) =>
  setPublished(POINTS as never, id, version, published);
export const voidDancePoints = (id: string, version: unknown, reason: unknown) =>
  voidResult(POINTS as never, id, version, reason);

/* Marchpast / Best Ambience Decoration */
export const createWinnerOnlyResult = (values: WinnerOnlyValues) => createResult(WINNER, values);
export const saveWinnerOnlyResult = (id: string, version: unknown, values: WinnerOnlyValues) =>
  saveResult(WINNER, id, version, values);
export const setWinnerOnlyResultPublished = (id: string, version: unknown, published: unknown) =>
  setPublished(WINNER as never, id, version, published);
export const voidWinnerOnlyResult = (id: string, version: unknown, reason: unknown) =>
  voidResult(WINNER as never, id, version, reason);

/* ---------- settings (four independent switches, C-11) ---------- */

export const RESULTS_SETTING_COLUMNS = {
  publicLeaderboard: "public_leaderboard_visible",
  homepageSection: "homepage_section_visible",
  danceResults: "dance_results_visible",
  dancePoints: "dance_points_enabled",
} as const satisfies Record<keyof ResultsVisibilitySettings, string>;
export type ResultsSettingKey = keyof typeof RESULTS_SETTING_COLUMNS;

const settingsOf = (row: Row | null): ResultsVisibilitySettings =>
  row
    ? {
        publicLeaderboard: row.public_leaderboard_visible === true,
        homepageSection: row.homepage_section_visible === true,
        danceResults: row.dance_results_visible === true,
        dancePoints: row.dance_points_enabled === true,
      }
    : { ...RESULTS_SETTINGS_DEFAULTS };

/** Changes ONE switch. Version = the settings row's updated_at (project convention; no revision column). */
export async function setResultsSetting(
  key: unknown,
  value: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  const actor = await sessionActor();
  if (!actor) return fail("failed", BAD_SESSION);
  if (typeof key !== "string" || !Object.hasOwn(RESULTS_SETTING_COLUMNS, key))
    return invalid({ setting: "Unknown setting." });
  if (typeof value !== "boolean") return invalid({ setting: "Choose On or Off." });
  if (typeof version !== "string" || !version) return fail("conflict");
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(T.resultsSettings)
    .update({ [RESULTS_SETTING_COLUMNS[key as ResultsSettingKey]]: value, changed_by: actor })
    .eq("id", 1)
    .eq("updated_at", version)
    .select("id");
  if (error) return writeError(error, { duplicate: { field: "setting", message: FAILED } });
  if (!data?.length)
    return fail("conflict", "This setting was changed elsewhere. Reload the page.");
  return done(client, "settings");
}

/* ---------- fresh reads and fingerprints ---------- */

interface ResultSetRead {
  set: TrophyResultSet;
  dancePointsEnabled: boolean;
}

/** Every record of the needed kinds in ANY state (fingerprints cover drafts and voided rows, U-23). */
async function readResultSet(
  client: Client,
  needs: { events: boolean; dance: boolean },
): Promise<{ ok: true; read: ResultSetRead } | { ok: false; error: DbError }> {
  const [events, placings, points, settings] = await Promise.all([
    needs.events ? client.from(T.eventResults).select(EVENT_RECORD_SELECT) : null,
    needs.dance ? client.from(T.dancePlacings).select(PLACING_RECORD_SELECT) : null,
    needs.dance ? client.from(T.dancePoints).select(POINTS_RECORD_SELECT) : null,
    needs.dance
      ? client.from(T.resultsSettings).select("dance_points_enabled").eq("id", 1).maybeSingle()
      : null,
  ]);
  for (const r of [events, placings, points, settings])
    if (r?.error) return { ok: false, error: r.error };
  const rows = (r: { data: unknown } | null) => (r?.data ?? []) as Row[];
  return {
    ok: true,
    read: {
      set: {
        events: rows(events).map(toEventRecord),
        dancePlacings: rows(placings).map(toPlacingRecord),
        dancePoints: rows(points).map(toPointsRecord),
      },
      dancePointsEnabled: (settings?.data as Row | null)?.dance_points_enabled === true,
    },
  };
}

const needsFor = (trophy: ResolvableTrophy) => ({
  events: trophy !== "cultural-dance",
  dance: trophy === "cultural-dance",
});

const isResolvable = (value: unknown): value is ResolvableTrophy =>
  (RESOLVABLE_TROPHIES as readonly unknown[]).includes(value);

/**
 * Sets `stale_at` (once; database time) on current decisions whose result set changed (U-23).
 * Informational: staleness is always re-derived by fingerprint, so a failure here is logged and
 * never undoes or fails the admin's write.
 */
async function markStaleResolutions(client: Client): Promise<void> {
  try {
    const { data, error } = await client
      .from(T.tieResolutions)
      .select("id, trophy, result_set_fingerprint")
      .is("superseded_at", null)
      .is("stale_at", null);
    if (error) {
      if (!missingTable(error.code))
        console.error(`[cms] reading tie decisions failed: ${error.message}`);
      return;
    }
    const current = ((data ?? []) as Row[]).filter((r) => isResolvable(r.trophy));
    if (current.length === 0) return;
    const fresh = await readResultSet(client, { events: true, dance: true });
    if (!fresh.ok) return;
    for (const r of current) {
      const fingerprint = await resultSetFingerprint(r.trophy as ResolvableTrophy, fresh.read.set);
      if (fingerprint === r.result_set_fingerprint) continue;
      const { error: updateError } = await client
        .from(T.tieResolutions)
        .update({ stale_at: new Date().toISOString() })
        .eq("id", String(r.id))
        .is("stale_at", null)
        .is("superseded_at", null)
        .select("id");
      if (updateError)
        console.error(`[cms] marking a tie decision stale failed: ${updateError.message}`);
    }
  } catch (error) {
    console.error(`[cms] tie staleness check failed: ${(error as Error).message}`);
  }
}

/* ---------- tie decisions (req. 3, 6) ---------- */

export interface TieResolutionValues {
  trophy: unknown;
  departmentIds: unknown;
  reason: unknown;
  publish?: unknown;
  /** Id of the current decision the admin saw, or null / "" when there was none. */
  expectedCurrentId: unknown;
  /** Fingerprint shown with the form (from listResultsForAdmin) — compared, never stored. */
  seenFingerprint: unknown;
}

const isOneCurrentConflict = (error: DbError) =>
  error.code === "23505" && (error.message ?? "").includes("trophy_tie_resolutions_one_current");

/**
 * Records a manual first-place decision (single winner or joint award, U-5, U-15). The tied
 * snapshot and fingerprint are rebuilt from a fresh read (any such values in the request are
 * ignored); stale submissions, non-tied outcomes and invalid choices are refused; the database
 * repeats the expected-current check. A concurrent first decision (23505 on the one-current index)
 * is reported as a version conflict.
 */
export async function recordTieResolution(values: TieResolutionValues): Promise<CollectionOutcome> {
  const actor = await sessionActor();
  if (!actor) return fail("failed", BAD_SESSION);
  if (!isResolvable(values.trophy))
    return invalid({ trophy: "This trophy cannot have a tie decision." });
  const trophy = values.trophy;
  const { client } = cmsAdminClient();
  const fresh = await readResultSet(client, needsFor(trophy));
  if (!fresh.ok) return writeError(fresh.error, { duplicate: { field: "form", message: FAILED } });
  const state: FreshTrophyState = {
    set: fresh.read.set,
    dancePointsEnabled: fresh.read.dancePointsEnabled,
  };
  const expected =
    values.expectedCurrentId === "" || values.expectedCurrentId === undefined
      ? null
      : values.expectedCurrentId;
  const prepared = await prepareTieResolution(
    {
      trophy,
      departmentIds: Array.isArray(values.departmentIds) ? values.departmentIds : [],
      reason: values.reason,
      publish: values.publish,
      expectedCurrentId: expected,
      seenFingerprint: values.seenFingerprint,
    },
    state,
    actor,
  );
  if (!prepared.ok) {
    const codes = prepared.problems.map((p) => p.code);
    if (codes.includes("stale"))
      return fail(
        "conflict",
        "The results changed since you opened this form. Reload and review the tie again.",
      );
    if (codes.includes("invalid-version")) return fail("conflict");
    const errors: FieldErrors = {};
    for (const p of prepared.problems)
      errors[
        p.code === "reason-required" || p.code === "reason-too-long" ? "reason" : "departmentIds"
      ] ??= p.message;
    return invalid(errors);
  }
  const { error } = await client.rpc("cms_record_tie_resolution", prepared.args);
  if (error) {
    if ((error.message ?? "").includes("cms_version_conflict") || isOneCurrentConflict(error))
      return fail("conflict", "Another tie decision was recorded meanwhile. Reload and review it.");
    console.error(`[cms] recording a tie decision failed: ${error.code ?? ""} ${error.message}`);
    return fail("failed");
  }
  return done(client);
}

/**
 * Publishes / unpublishes the CURRENT decision (version = its updated_at). Publishing is refused
 * while the decision is stale (its result set changed); superseded decisions are never published
 * (the database refuses too).
 */
export async function setTieResolutionPublished(
  id: unknown,
  version: unknown,
  published: unknown,
): Promise<CollectionOutcome> {
  const actor = await sessionActor();
  if (!actor) return fail("failed", BAD_SESSION);
  if (typeof published !== "boolean") return invalid({ status: "Choose Published or Hidden." });
  if (typeof id !== "string" || !UUID.test(id) || typeof version !== "string" || !version)
    return fail("conflict");
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(T.tieResolutions)
    .select("id, trophy, result_set_fingerprint, superseded_at")
    .eq("id", id)
    .maybeSingle();
  if (error) return writeError(error, { duplicate: { field: "form", message: FAILED } });
  const row = data as Row | null;
  if (!row || row.superseded_at !== null || !isResolvable(row.trophy))
    return fail("conflict", "This decision has been replaced. Reload the page.");
  if (published) {
    const fresh = await readResultSet(client, needsFor(row.trophy));
    if (!fresh.ok)
      return writeError(fresh.error, { duplicate: { field: "form", message: FAILED } });
    if ((await resultSetFingerprint(row.trophy, fresh.read.set)) !== row.result_set_fingerprint)
      return invalid(
        { form: "Results changed since this decision — review required." },
        "This decision is out of date. Record a new decision instead.",
      );
  }
  const update = await client
    .from(T.tieResolutions)
    .update({ is_published: published })
    .eq("id", id)
    .eq("updated_at", version)
    .is("superseded_at", null)
    .select("id");
  if (update.error) {
    if ((update.error.message ?? "").includes("results_resolution_superseded_publish"))
      return fail("conflict", "This decision has been replaced. Reload the page.");
    return writeError(update.error, { duplicate: { field: "form", message: FAILED } });
  }
  if (!(update.data as unknown[] | null)?.length) return fail("conflict");
  return done(client);
}

/* ---------- admin read model ---------- */

export interface AdminTrophyState {
  /** Fingerprint of the trophy's current result set — sent back with a tie decision form. */
  fingerprint: string;
  /** The current (non-superseded) decision, or null. */
  currentResolutionId: string | null;
  /** True when the current decision no longer matches the results (review required). */
  currentResolutionStale: boolean;
  outcome: TrophyOutcome;
}
export interface AdminResults {
  settings: ResultsVisibilitySettings;
  /** The settings row's updated_at (version for setResultsSetting), or null if the row is missing. */
  settingsVersion: string | null;
  /** Rows with `version` (= revision) and admin fields; Dance points converted to numbers. */
  eventResults: Row[];
  dancePlacings: Row[];
  dancePoints: Row[];
  winnerOnly: Row[];
  /** Every decision, current and superseded, newest first (admin only: includes reasons). */
  tieResolutions: Row[];
  trophies: Record<ResolvableTrophy, AdminTrophyState>;
}

const withVersion = (r: Row): Row => ({ ...r, version: String(r.revision) });

const resolutionInput = (row: Row | undefined, fingerprint: string): ResolutionInput | null =>
  row
    ? {
        resolution: {
          id: String(row.id),
          trophy: row.trophy as ResolvableTrophy,
          departmentIds: (row.resolved_department_ids as string[]) ?? [],
          resultSetFingerprint: String(row.result_set_fingerprint),
        },
        currentFingerprint: fingerprint,
      }
    : null;

/** Everything the admin screen needs. `null` before the migration. */
export async function listResultsForAdmin(): Promise<AdminResults | null> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const [settings, events, placings, points, winners, resolutions] = await Promise.all([
    client
      .from(T.resultsSettings)
      .select(`${SETTINGS_SELECT}, updated_at`)
      .eq("id", 1)
      .maybeSingle(),
    client
      .from(T.eventResults)
      .select(`${EVENT_RECORD_SELECT}, ${ADMIN_EXTRA}`)
      .order("created_at"),
    client
      .from(T.dancePlacings)
      .select(`${PLACING_RECORD_SELECT}, ${ADMIN_EXTRA}`)
      .order("created_at"),
    client
      .from(T.dancePoints)
      .select(`${POINTS_RECORD_SELECT}, ${ADMIN_EXTRA}`)
      .order("created_at"),
    client
      .from(T.winnerOnlyResults)
      .select(`${WINNER_RECORD_SELECT}, ${ADMIN_EXTRA}`)
      .order("created_at"),
    client
      .from(T.tieResolutions)
      .select(ADMIN_RESOLUTION_SELECT)
      .order("resolved_at", { ascending: false }),
  ]);
  for (const r of [settings, events, placings, points, winners, resolutions])
    if (r.error) {
      if (missingTable(r.error.code)) return null;
      throw new Error(`Loading the results failed: ${r.error.message}`);
    }
  const settingsRow = settings.data as Row | null;
  const visibility = settingsOf(settingsRow);
  const rows = (r: { data: unknown }) => (r.data ?? []) as Row[];
  const set: TrophyResultSet = {
    events: rows(events).map(toEventRecord),
    dancePlacings: rows(placings).map(toPlacingRecord),
    dancePoints: rows(points).map(toPointsRecord),
  };
  const allResolutions = rows(resolutions);
  const trophies = {} as Record<ResolvableTrophy, AdminTrophyState>;
  for (const trophy of RESOLVABLE_TROPHIES) {
    const fingerprint = await resultSetFingerprint(trophy, set);
    const current = allResolutions.find((r) => r.trophy === trophy && r.superseded_at === null);
    const input = resolutionInput(current, fingerprint);
    trophies[trophy] = {
      fingerprint,
      currentResolutionId: current ? String(current.id) : null,
      currentResolutionStale: current ? current.result_set_fingerprint !== fingerprint : false,
      outcome:
        trophy === "cultural-dance"
          ? danceTrophyOutcome(visibility.dancePoints, set.dancePlacings!, set.dancePoints!, input)
          : eventTrophyOutcome(trophy, set.events!, input),
    };
  }
  return {
    settings: visibility,
    settingsVersion: settingsRow ? String(settingsRow.updated_at) : null,
    eventResults: rows(events).map(withVersion),
    dancePlacings: rows(placings).map(withVersion),
    dancePoints: rows(points).map((r) => ({ ...withVersion(r), points: toDancePoints(r.points) })),
    winnerOnly: rows(winners).map(withVersion),
    tieResolutions: allResolutions,
    trophies,
  };
}

/** Read-only audit trail (written only by database triggers), newest first. */
export async function listResultsHistoryForAdmin(
  filter: { tableName?: string; recordId?: string; limit?: number } = {},
): Promise<Row[] | null> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  let query = client.from(T.resultsHistory).select(HISTORY_SELECT);
  if (filter.tableName) query = query.eq("table_name", filter.tableName);
  if (filter.recordId) query = query.eq("record_id", filter.recordId);
  const limit = Math.min(Math.max(Math.trunc(filter.limit ?? 200), 1), 500);
  const { data, error } = await query.order("id", { ascending: false }).limit(limit);
  if (error) {
    if (missingTable(error.code)) return null;
    throw new Error(`Loading the results history failed: ${error.message}`);
  }
  return (data ?? []) as Row[];
}

/* ---------- public read model (req. 7, visibility switches C-11) ---------- */

/**
 * A trophy outcome as the PUBLIC may see it: no internal decision ids (current or stale) — only
 * who holds or shares first place.
 */
export type PublicTrophyOutcome =
  | { kind: "no-result" }
  | { kind: "winner"; departmentId: DepartmentId }
  | { kind: "tie-pending"; tied: DepartmentId[]; points: number }
  | { kind: "resolved-single"; departmentId: DepartmentId; tied: DepartmentId[] }
  | { kind: "resolved-joint"; departmentIds: DepartmentId[]; tied: DepartmentId[] };

/** Strips everything but the public facts from a trophy outcome. */
export function toPublicOutcome(o: TrophyOutcome): PublicTrophyOutcome {
  switch (o.kind) {
    case "no-result":
      return { kind: "no-result" };
    case "winner":
      return { kind: "winner", departmentId: o.departmentId };
    case "tie-pending":
      return { kind: "tie-pending", tied: [...o.tied], points: o.points };
    case "resolved-single":
      return { kind: "resolved-single", departmentId: o.departmentId, tied: [...o.tied] };
    case "resolved-joint":
      return { kind: "resolved-joint", departmentIds: [...o.departmentIds], tied: [...o.tied] };
  }
}

export type PublicDanceResults =
  | { visible: false }
  | {
      visible: true;
      placings: { position: number; label: string; departmentId: DepartmentId }[];
      /** `null` while the Dance Points System is OFF. */
      standings: DepartmentStanding[] | null;
      outcome: PublicTrophyOutcome;
    };

const toPublicDance = (view: PublicDanceView): PublicDanceResults =>
  view.visible
    ? {
        visible: true,
        placings: view.placings.map((p) => ({ ...p })),
        standings: view.standings,
        outcome: toPublicOutcome(view.outcome),
      }
    : { visible: false };

export interface PublicTrophyBoard {
  standings: DepartmentStanding[];
  outcome: PublicTrophyOutcome;
}

/** The public leaderboard page — only while "Public leaderboard" is ON. */
export interface PublicLeaderboardResults {
  boards: Record<EventPointTrophy, PublicTrophyBoard>;
  /** Hidden ({ visible: false }) while Dance Results Visibility is OFF (U-19). */
  dance: PublicDanceResults;
  winnerOnly: Record<WinnerOnlyTrophy, DepartmentId | null>;
}

/** The homepage Results & Trophy Winners section — only while "Homepage section" is ON. */
export interface PublicHomepageResults {
  winners: Record<EventPointTrophy, PublicTrophyOutcome>;
  /** Hidden ({ visible: false }) while Dance Results Visibility is OFF — on the homepage too (U-19). */
  dance: PublicDanceResults;
  winnerOnly: Record<WinnerOnlyTrophy, DepartmentId | null>;
}

/** Published, active results per LIVE event (event-detail winners block, U-18: no switch applies). */
export type PublicEventWinners = Record<
  string,
  { position: EventPosition; departmentId: DepartmentId }[]
>;

export interface PublicResultsInput {
  eventRows: Row[];
  placingRows: Row[];
  pointsRows: Row[];
  /** Published, active winner-only rows (trophy, department_id). */
  winnerRows: Row[];
  /** Current (superseded_at is null), published decisions only. */
  resolutionRows: TieResolutionRow[];
}

/** Everything both public surfaces are built from (never returned as such). */
export interface PublicModel {
  boards: Record<EventPointTrophy, PublicTrophyBoard>;
  dance: PublicDanceResults;
  winnerOnly: Record<WinnerOnlyTrophy, DepartmentId | null>;
}

/**
 * Pure (async only for hashing): rows → the public model. Only published, active, valid records
 * count; a tie decision applies only through publicResolution() (current, published, fingerprint
 * equal to the freshly computed one). Dance follows its own two switches. Exported for tests.
 */
export async function buildPublicModel(
  input: PublicResultsInput,
  settings: ResultsVisibilitySettings,
): Promise<PublicModel> {
  const set: TrophyResultSet = {
    events: input.eventRows.map(toEventRecord),
    dancePlacings: input.placingRows.map(toPlacingRecord),
    dancePoints: input.pointsRows.map(toPointsRecord),
  };
  const decision = async (trophy: ResolvableTrophy): Promise<ResolutionInput | null> => {
    const fingerprint = await resultSetFingerprint(trophy, set);
    const row = publicResolution(input.resolutionRows, trophy, fingerprint);
    return row ? resolutionInput(row as unknown as Row, fingerprint) : null;
  };
  const boards = {} as PublicModel["boards"];
  for (const trophy of EVENT_POINT_TROPHIES)
    boards[trophy] = {
      standings: eventTrophyStandings(trophy, set.events!),
      outcome: toPublicOutcome(eventTrophyOutcome(trophy, set.events!, await decision(trophy))),
    };
  const winnerRecords = input.winnerRows.map((r) =>
    toWinnerRecord({
      ...r,
      id: String(r.trophy),
      revision: 1,
      is_published: true,
      voided_at: null,
    }),
  );
  const winnerOnly = {} as PublicModel["winnerOnly"];
  for (const trophy of WINNER_ONLY_TROPHIES)
    winnerOnly[trophy] = winnerOnlyWinner(trophy, winnerRecords);
  return {
    boards,
    dance: toPublicDance(
      publicDanceView(
        danceSettingsOf(settings),
        set.dancePlacings!,
        set.dancePoints!,
        await decision("cultural-dance"),
      ),
    ),
    winnerOnly,
  };
}

/** Leaderboard projection; `null` unless "Public leaderboard" is ON. */
export const leaderboardView = (
  settings: ResultsVisibilitySettings,
  model: PublicModel,
): PublicLeaderboardResults | null =>
  settings.publicLeaderboard === true
    ? { boards: model.boards, dance: model.dance, winnerOnly: model.winnerOnly }
    : null;

/** Homepage projection; `null` unless "Homepage section" is ON. No standings, only holders. */
export function homepageView(
  settings: ResultsVisibilitySettings,
  model: PublicModel,
): PublicHomepageResults | null {
  if (settings.homepageSection !== true) return null;
  const winners = {} as PublicHomepageResults["winners"];
  for (const trophy of EVENT_POINT_TROPHIES) winners[trophy] = model.boards[trophy].outcome;
  return { winners, dance: model.dance, winnerOnly: model.winnerOnly };
}

/** Pure: published, active rows → winners per live event (removed / unknown events dropped). */
export function publicEventWinners(rows: Row[]): PublicEventWinners {
  const records = rows.map((r, i) =>
    toEventRecord({ ...r, id: String(i), revision: 1, is_published: true, voided_at: null }),
  );
  const winners: PublicEventWinners = {};
  for (const trophy of EVENT_POINT_TROPHIES) {
    const invalid = new Set(validateEventResults(trophy, records).map((p) => p.index));
    records.forEach((r, index) => {
      if (invalid.has(index) || eventTrophy(r.eventSlug) !== trophy) return;
      (winners[r.eventSlug] ??= []).push({
        position: r.position as EventPosition,
        departmentId: r.departmentId as DepartmentId,
      });
    });
  }
  for (const list of Object.values(winners)) list.sort((a, b) => a.position - b.position);
  return winners;
}

type PublicClient = ReturnType<typeof cmsPublicReadClient>["client"];

let previewAnnounced = false;
/**
 * Whether the public Results reads are off: in repository mode (which includes local-memory mode),
 * unless the LOCAL RESULTS PREVIEW is explicitly enabled (config.ts, localResultsPreviewEnabled —
 * development + opt-in flag + local-memory only). `process.env.NODE_ENV` is written literally so
 * production builds inline "production" and the preview branch is dead code there. With the
 * preview on, cmsPublicReadClient() already returns the local-memory client (server.ts), so the
 * same loaders, calculations and public DTOs run on the admin's in-memory database.
 */
function publicResultsOff(): boolean {
  if (contentSourceMode() !== "repository") return false;
  if (process.env.NODE_ENV !== "development" || !localResultsPreviewEnabled()) return true;
  if (!previewAnnounced) {
    previewAnnounced = true;
    console.warn(
      "[cms] LOCAL RESULTS PREVIEW: public Results surfaces read the local-memory database (development only).",
    );
  }
  return false;
}

/** The four switches (public read), or null before the migration / in repository mode. */
async function readPublicSettings(client: PublicClient): Promise<ResultsVisibilitySettings | null> {
  const { data, error } = await client
    .from(T.resultsSettings)
    .select(SETTINGS_SELECT)
    .eq("id", 1)
    .maybeSingle();
  if (error) {
    if (missingTable(error.code)) return null;
    throw new Error(`Reading the results settings failed: ${error.message}`);
  }
  return settingsOf(data as Row | null);
}

/**
 * The rows the public model is built from. Event and Dance rows are read in ANY state, but only the
 * fingerprint columns (no notes, evidence, reasons, changed_by): drafts and voided rows serve only
 * to verify tie decisions server-side and never reach the output.
 */
async function readPublicRows(client: PublicClient): Promise<PublicResultsInput | null> {
  const [events, placings, points, winners, resolutions] = await Promise.all([
    client.from(T.eventResults).select(EVENT_RECORD_SELECT),
    client.from(T.dancePlacings).select(PLACING_RECORD_SELECT),
    client.from(T.dancePoints).select(POINTS_RECORD_SELECT),
    client
      .from(T.winnerOnlyResults)
      .select("trophy, department_id")
      .eq("is_published", true)
      .is("voided_at", null),
    client
      .from(T.tieResolutions)
      .select(PUBLIC_RESOLUTION_SELECT)
      .is("superseded_at", null)
      .eq("is_published", true),
  ]);
  for (const r of [events, placings, points, winners, resolutions])
    if (r.error) {
      if (missingTable(r.error.code)) return null;
      throw new Error(`Reading the results failed: ${r.error.message}`);
    }
  const rows = (r: { data: unknown }) => (r.data ?? []) as Row[];
  return {
    eventRows: rows(events),
    placingRows: rows(placings),
    pointsRows: rows(points),
    winnerRows: rows(winners),
    resolutionRows: rows(resolutions) as unknown as TieResolutionRow[],
  };
}

/**
 * Reads the switches first; when the surface's switch is OFF nothing else is read and `null` is
 * returned — disabled data is never loaded, not merely hidden by the page.
 */
async function loadSurface<T>(
  enabled: (s: ResultsVisibilitySettings) => boolean,
  view: (s: ResultsVisibilitySettings, m: PublicModel) => T | null,
): Promise<T | null> {
  if (publicResultsOff()) return null;
  const settings = await readPublicSettings(cmsPublicReadClient([RESULTS_SETTINGS_TAG]).client);
  if (!settings || !enabled(settings)) return null;
  const input = await readPublicRows(cmsPublicReadClient([RESULTS_TAG]).client);
  if (!input) return null;
  return view(settings, await buildPublicModel(input, settings));
}

/** /leaderboard data, or `null` while "Public leaderboard" is OFF (or not set up). */
export const loadPublicLeaderboardResults = cache((): Promise<PublicLeaderboardResults | null> =>
  loadSurface((s) => s.publicLeaderboard === true, leaderboardView),
);

/** Homepage section data, or `null` while "Homepage section" is OFF (or not set up). */
export const loadHomepageResults = cache((): Promise<PublicHomepageResults | null> =>
  loadSurface((s) => s.homepageSection === true, homepageView),
);

/** Whether the public leaderboard is ON (footer link). Never throws: unknown = hidden. */
export const resultsLeaderboardVisible = cache(async (): Promise<boolean> => {
  if (publicResultsOff()) return false;
  try {
    const { client } = cmsPublicReadClient([RESULTS_SETTINGS_TAG]);
    return (await readPublicSettings(client))?.publicLeaderboard === true;
  } catch {
    return false;
  }
});

/**
 * Winners of each live event (event-detail block). Per-result publishing only (U-18): no switch
 * applies. Reads only published, active rows and only their public columns. `null` before the
 * migration / in repository mode.
 */
export const loadPublicEventWinners = cache(async (): Promise<PublicEventWinners | null> => {
  if (publicResultsOff()) return null;
  const { client } = cmsPublicReadClient([RESULTS_TAG]);
  const { data, error } = await client
    .from(T.eventResults)
    .select("event_slug, position, department_id")
    .eq("is_published", true)
    .is("voided_at", null);
  if (error) {
    if (missingTable(error.code)) return null;
    throw new Error(`Reading the event results failed: ${error.message}`);
  }
  return publicEventWinners((data ?? []) as Row[]);
});
