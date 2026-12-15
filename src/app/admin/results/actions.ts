"use server";

import { requireAdmin } from "@/lib/admin/auth";
import type { CollectionOutcome } from "@/lib/cms/collections";
import {
  createDancePlacing,
  createDancePoints,
  createEventResult,
  createWinnerOnlyResult,
  recordTieResolution,
  saveDancePlacing,
  saveDancePoints,
  saveEventResult,
  saveWinnerOnlyResult,
  setDancePlacingPublished,
  setDancePointsPublished,
  setEventResultPublished,
  setResultsSetting,
  setTieResolutionPublished,
  setWinnerOnlyResultPublished,
  voidDancePlacing,
  voidDancePoints,
  voidEventResult,
  voidWinnerOnlyResult,
  listResultsHistoryForAdmin,
} from "@/lib/cms/results";
import { historyEntryOf } from "@/lib/cms/results-admin-view";
import type { AdminHistoryEntryView } from "@/types/admin-results";

/**
 * Results & Trophy Server Actions (R2-3). Each re-checks the admin session; the service validates
 * everything again, adds `changed_by` from the session and never trusts client-supplied versions of
 * database-owned data (tie snapshot, fingerprint, revision, timestamps, history). No admin UI yet
 * (R2-5).
 */

export type { CollectionOutcome };

type Input = Record<string, unknown> | undefined;
const text = (value: unknown) => (typeof value === "string" ? value : "");
const INVALID: CollectionOutcome = {
  ok: false,
  reason: "invalid",
  error: "This request is not valid.",
};
const common = (input: Input) => ({
  status: text(input?.status),
  adminNote: text(input?.adminNote),
  sourceKind: text(input?.sourceKind),
  sourceReference: text(input?.sourceReference),
  sourceDate: text(input?.sourceDate),
});
const eventResult = (input: Input) => ({
  ...common(input),
  eventSlug: text(input?.eventSlug),
  position: text(input?.position),
  departmentId: text(input?.departmentId),
});
const dancePlacing = (input: Input) => ({
  ...common(input),
  position: text(input?.position),
  departmentId: text(input?.departmentId),
});
const dancePoints = (input: Input) => ({
  ...common(input),
  departmentId: text(input?.departmentId),
  points: text(input?.points),
});
const winnerOnly = (input: Input) => ({
  ...common(input),
  trophy: text(input?.trophy),
  departmentId: text(input?.departmentId),
});

/* event results */
export async function createEventResultAction(input: Input): Promise<CollectionOutcome> {
  await requireAdmin();
  return createEventResult(eventResult(input));
}
export async function saveEventResultAction(id: unknown, version: unknown, input: Input) {
  await requireAdmin();
  return saveEventResult(text(id), text(version), eventResult(input));
}
export async function setEventResultPublishedAction(
  id: unknown,
  version: unknown,
  published: unknown,
) {
  await requireAdmin();
  if (typeof published !== "boolean") return INVALID;
  return setEventResultPublished(text(id), text(version), published);
}
export async function voidEventResultAction(id: unknown, version: unknown, reason: unknown) {
  await requireAdmin();
  return voidEventResult(text(id), text(version), text(reason));
}

/* Dance placings */
export async function createDancePlacingAction(input: Input): Promise<CollectionOutcome> {
  await requireAdmin();
  return createDancePlacing(dancePlacing(input));
}
export async function saveDancePlacingAction(id: unknown, version: unknown, input: Input) {
  await requireAdmin();
  return saveDancePlacing(text(id), text(version), dancePlacing(input));
}
export async function setDancePlacingPublishedAction(
  id: unknown,
  version: unknown,
  published: unknown,
) {
  await requireAdmin();
  if (typeof published !== "boolean") return INVALID;
  return setDancePlacingPublished(text(id), text(version), published);
}
export async function voidDancePlacingAction(id: unknown, version: unknown, reason: unknown) {
  await requireAdmin();
  return voidDancePlacing(text(id), text(version), text(reason));
}

/* Dance points */
export async function createDancePointsAction(input: Input): Promise<CollectionOutcome> {
  await requireAdmin();
  return createDancePoints(dancePoints(input));
}
export async function saveDancePointsAction(id: unknown, version: unknown, input: Input) {
  await requireAdmin();
  return saveDancePoints(text(id), text(version), dancePoints(input));
}
export async function setDancePointsPublishedAction(
  id: unknown,
  version: unknown,
  published: unknown,
) {
  await requireAdmin();
  if (typeof published !== "boolean") return INVALID;
  return setDancePointsPublished(text(id), text(version), published);
}
export async function voidDancePointsAction(id: unknown, version: unknown, reason: unknown) {
  await requireAdmin();
  return voidDancePoints(text(id), text(version), text(reason));
}

/* Marchpast / Best Ambience Decoration */
export async function createWinnerOnlyResultAction(input: Input): Promise<CollectionOutcome> {
  await requireAdmin();
  return createWinnerOnlyResult(winnerOnly(input));
}
export async function saveWinnerOnlyResultAction(id: unknown, version: unknown, input: Input) {
  await requireAdmin();
  return saveWinnerOnlyResult(text(id), text(version), winnerOnly(input));
}
export async function setWinnerOnlyResultPublishedAction(
  id: unknown,
  version: unknown,
  published: unknown,
) {
  await requireAdmin();
  if (typeof published !== "boolean") return INVALID;
  return setWinnerOnlyResultPublished(text(id), text(version), published);
}
export async function voidWinnerOnlyResultAction(id: unknown, version: unknown, reason: unknown) {
  await requireAdmin();
  return voidWinnerOnlyResult(text(id), text(version), text(reason));
}

/* settings */
export async function setResultsSettingAction(key: unknown, value: unknown, version: unknown) {
  await requireAdmin();
  if (typeof value !== "boolean") return INVALID;
  return setResultsSetting(text(key), value, text(version));
}

/* tie decisions — only the fields the admin chooses; snapshot / fingerprint are rebuilt server-side */
export async function recordTieResolutionAction(input: Input): Promise<CollectionOutcome> {
  await requireAdmin();
  const ids = input?.departmentIds;
  return recordTieResolution({
    trophy: text(input?.trophy),
    departmentIds: Array.isArray(ids) ? ids.map(text) : [],
    reason: text(input?.reason),
    publish: input?.publish === true,
    expectedCurrentId: text(input?.expectedCurrentId) || null,
    seenFingerprint: text(input?.seenFingerprint),
  });
}
export async function setTieResolutionPublishedAction(
  id: unknown,
  version: unknown,
  published: unknown,
) {
  await requireAdmin();
  if (typeof published !== "boolean") return INVALID;
  return setTieResolutionPublished(text(id), text(version), published);
}

/* history of one record, loaded on demand (read-only) */
const HISTORY_TABLES = {
  event: "event_results",
  placing: "dance_placings",
  points: "dance_points",
  winner: "winner_only_results",
} as const;
const RECORD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HISTORY_LIMIT = 500;

export type RecordHistoryOutcome =
  { ok: true; entries: AdminHistoryEntryView[]; complete: boolean } | { ok: false; error: string };

/**
 * Every change of ONE result record, newest first, in plain language only (no before / after data,
 * no internal columns). Uses the read-only history service; the kind maps to a fixed table name.
 */
export async function loadResultHistoryAction(
  kind: unknown,
  recordId: unknown,
): Promise<RecordHistoryOutcome> {
  await requireAdmin();
  const tableName =
    typeof kind === "string" && Object.hasOwn(HISTORY_TABLES, kind)
      ? HISTORY_TABLES[kind as keyof typeof HISTORY_TABLES]
      : null;
  const id = text(recordId);
  if (!tableName || !RECORD_ID.test(id)) return { ok: false, error: "This request is not valid." };
  try {
    const rows = await listResultsHistoryForAdmin({
      tableName,
      recordId: id,
      limit: HISTORY_LIMIT,
    });
    if (rows === null) return { ok: false, error: "The history is not available yet." };
    return { ok: true, entries: rows.map(historyEntryOf), complete: rows.length < HISTORY_LIMIT };
  } catch (error) {
    console.error(`[cms] loading a result history failed: ${(error as Error).message}`);
    return { ok: false, error: "The history could not be loaded. Try again." };
  }
}
