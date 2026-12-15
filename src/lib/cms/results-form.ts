import { isDepartmentId, type DepartmentId } from "@/data/departments";
import {
  DANCE_POINTS_MAX,
  DANCE_POINTS_MIN,
  isDancePosition,
  isEventPosition,
  isValidDancePoints,
  isWinnerOnlyTrophy,
  type DancePosition,
  type EventPosition,
  type WinnerOnlyTrophy,
} from "@/lib/trophies";
import { clean } from "./collection-form";
import { isPastOrToday, type FieldErrors } from "./event-form";

/**
 * Results & Trophy (R2-3): input parsing at the server boundary. Pure — no I/O. Converts raw form
 * values into database payloads; the trophy RULES (live event of the right trophy, one position per
 * department, joint winners, …) are applied by the service with the R2-1 validators in
 * src/lib/trophies.ts, and the database repeats them (supabase/migrations/20261218120000_…).
 *
 * Nothing here sets `changed_by`, `revision`, `published_at`, `voided_at` or history: the service
 * adds `changed_by` from the admin session and the database sets the rest.
 */

export const RESULT_LIMITS = { note: 500, voidReason: 500, reference: 200, actor: 60 } as const;
const SOURCE_KINDS = ["official-pdf", "official-form", "owner-confirmed"] as const;
export type ResultSourceKind = (typeof SOURCE_KINDS)[number];

export type Parsed<T> = { ok: true; payload: T } | { ok: false; errors: FieldErrors };
const parsed = <T>(errors: FieldErrors, payload: T): Parsed<T> =>
  Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, payload };

/* ---------- shared fields ---------- */

/** Optional fields every result form may carry (evidence is optional, U-13). */
export interface CommonResultValues {
  /** "draft" (default) or "published" — used on create only; publication changes are separate. */
  status?: string;
  adminNote?: string;
  sourceKind?: string;
  sourceReference?: string;
  sourceDate?: string;
}
export interface CommonResultPayload {
  admin_note: string | null;
  source_kind: ResultSourceKind | null;
  source_reference: string | null;
  source_date: string | null;
}

/**
 * Admin note: multi-line text. Line breaks are KEPT (CRLF / CR → LF); spaces and tabs within a line
 * collapse, each line is trimmed, and more than one blank line in a row becomes one.
 */
export function cleanNote(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[^\S\n]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function common(errors: FieldErrors, values: CommonResultValues, today: Date): CommonResultPayload {
  const note = cleanNote(values.adminNote);
  if (note.length > RESULT_LIMITS.note)
    errors.adminNote = `At most ${RESULT_LIMITS.note} characters.`;
  const kind = clean(values.sourceKind);
  const reference = clean(values.sourceReference);
  const date = clean(values.sourceDate);
  if (kind && !(SOURCE_KINDS as readonly string[]).includes(kind))
    errors.sourceKind = "Choose where the information came from, or leave the evidence empty.";
  if (!kind && (reference || date))
    errors.sourceKind = "Choose the kind of evidence, or leave the evidence empty.";
  if (kind && !reference)
    errors.sourceReference = "Enter the evidence (file name, form or person).";
  else if (reference.length > RESULT_LIMITS.reference)
    errors.sourceReference = `At most ${RESULT_LIMITS.reference} characters.`;
  if (date && !isPastOrToday(date, today))
    errors.sourceDate = "Enter a valid date that is not in the future.";
  return {
    admin_note: note || null,
    source_kind: kind ? (kind as ResultSourceKind) : null,
    source_reference: kind ? reference : null,
    source_date: kind && date ? date : null,
  };
}

function status(errors: FieldErrors, value: unknown): boolean {
  const v = clean(value) || "draft";
  if (v !== "draft" && v !== "published") errors.status = "Choose Draft or Published.";
  return v === "published";
}

/** A small whole number written as digits (form input) or a number. */
const wholeNumber = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : null;
  const v = clean(value);
  return /^\d{1,3}$/.test(v) ? Number(v) : null;
};

/* ---------- versions, reasons, actor ---------- */

/**
 * The record version sent back by the admin form = the database `revision` (R2-3 req. 4). A
 * positive whole number; anything else is not a valid version.
 */
export function parseVersion(value: unknown): number | null {
  const v = typeof value === "number" ? String(value) : clean(value);
  if (!/^[1-9]\d{0,9}$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

/** Mandatory void reason (U-22): trimmed, 1–500 characters. */
export function parseVoidReason(
  value: unknown,
): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = clean(value);
  if (!reason) return { ok: false, error: "Give the reason for voiding this result." };
  if (reason.length > RESULT_LIMITS.voidReason)
    return { ok: false, error: `At most ${RESULT_LIMITS.voidReason} characters.` };
  return { ok: true, reason };
}

/**
 * The shared admin account identifier written as `changed_by` / `resolved_by` (U-14): the session's
 * `sub`, exactly as the database accepts it (trimmed, 1–60 characters). Anything else → null, and
 * the service refuses to write.
 */
export function actorOf(session: unknown): string | null {
  const sub = (session as { sub?: unknown } | null | undefined)?.sub;
  return typeof sub === "string" &&
    sub.length >= 1 &&
    sub.length <= RESULT_LIMITS.actor &&
    sub === sub.trim()
    ? sub
    : null;
}

/* ---------- Dance points (R2-3 req. 4 / 5) ---------- */

const POINTS_ERROR = `Enter whole points from ${DANCE_POINTS_MIN} to ${DANCE_POINTS_MAX}.`;

/** Form input → points: whole numbers 0–100 only ("7", " 42 ", 100). Fractions, signs, "1e2" rejected. */
export function parseDancePoints(
  value: unknown,
): { ok: true; points: number } | { ok: false; error: string } {
  const n = wholeNumber(value);
  return n !== null && isValidDancePoints(n)
    ? { ok: true, points: n }
    : { ok: false, error: POINTS_ERROR };
}

/**
 * Database value → points. `dance_points.points` is `numeric`, which PostgREST may return as a JSON
 * number or a numeric string ("50", "50.0"). Returns a valid number, or null for anything that is
 * not a whole number 0–100 (such a row is then flagged invalid and never counted).
 */
export function toDancePoints(value: unknown): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d{1,3}(\.0+)?$/.test(value.trim())
        ? Number(value)
        : Number.NaN;
  return isValidDancePoints(n) ? n : null;
}

/* ---------- the four result kinds ---------- */

const department = (errors: FieldErrors, value: unknown): DepartmentId => {
  const v = clean(value);
  if (!isDepartmentId(v)) errors.departmentId = "Choose a department.";
  return v as DepartmentId;
};

export interface EventResultValues extends CommonResultValues {
  eventSlug: string;
  position: string | number;
  departmentId: string;
}
export interface EventResultPayload extends CommonResultPayload {
  event_slug: string;
  position: EventPosition;
  department_id: DepartmentId;
  is_published: boolean;
}

/** Event slug validity (live inventory event of the right trophy, A-9) is checked by the service. */
export function parseEventResult(
  values: EventResultValues,
  today = new Date(),
): Parsed<EventResultPayload> {
  const errors: FieldErrors = {};
  const eventSlug = clean(values.eventSlug);
  if (!eventSlug) errors.eventSlug = "Choose the event.";
  const position = wholeNumber(values.position);
  if (!isEventPosition(position)) errors.position = "Choose 1st or 2nd position.";
  return parsed(errors, {
    event_slug: eventSlug,
    position: position as EventPosition,
    department_id: department(errors, values.departmentId),
    is_published: status(errors, values.status),
    ...common(errors, values, today),
  });
}

export interface DancePlacingValues extends CommonResultValues {
  position: string | number;
  departmentId: string;
}
export interface DancePlacingPayload extends CommonResultPayload {
  position: DancePosition;
  department_id: DepartmentId;
  is_published: boolean;
}

export function parseDancePlacing(
  values: DancePlacingValues,
  today = new Date(),
): Parsed<DancePlacingPayload> {
  const errors: FieldErrors = {};
  const position = wholeNumber(values.position);
  if (!isDancePosition(position)) errors.position = "Choose a position from 1 to 4.";
  return parsed(errors, {
    position: position as DancePosition,
    department_id: department(errors, values.departmentId),
    is_published: status(errors, values.status),
    ...common(errors, values, today),
  });
}

export interface DancePointsValues extends CommonResultValues {
  departmentId: string;
  points: string | number;
}
export interface DancePointsPayload extends CommonResultPayload {
  department_id: DepartmentId;
  points: number;
  is_published: boolean;
}

export function parseDancePointsEntry(
  values: DancePointsValues,
  today = new Date(),
): Parsed<DancePointsPayload> {
  const errors: FieldErrors = {};
  const points = parseDancePoints(values.points);
  if (!points.ok) errors.points = points.error;
  return parsed(errors, {
    department_id: department(errors, values.departmentId),
    points: points.ok ? points.points : 0,
    is_published: status(errors, values.status),
    ...common(errors, values, today),
  });
}

export interface WinnerOnlyValues extends CommonResultValues {
  trophy: string;
  departmentId: string;
}
export interface WinnerOnlyPayload extends CommonResultPayload {
  trophy: WinnerOnlyTrophy;
  department_id: DepartmentId;
  is_published: boolean;
}

export function parseWinnerOnly(
  values: WinnerOnlyValues,
  today = new Date(),
): Parsed<WinnerOnlyPayload> {
  const errors: FieldErrors = {};
  const trophy = clean(values.trophy);
  if (!isWinnerOnlyTrophy(trophy)) errors.trophy = "Choose Marchpast or Best Ambience Decoration.";
  return parsed(errors, {
    trophy: trophy as WinnerOnlyTrophy,
    department_id: department(errors, values.departmentId),
    is_published: status(errors, values.status),
    ...common(errors, values, today),
  });
}
