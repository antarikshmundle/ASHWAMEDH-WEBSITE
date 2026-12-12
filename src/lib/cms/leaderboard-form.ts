import { eventInventory } from "@/data/events";
import { isEntrantType, parsePoints, type EntrantType } from "@/lib/leaderboard";
import {
  clean,
  required,
  result,
  source,
  type Result,
  type SourcePayload,
  type SourceValues,
} from "./collection-form";
import type { FieldErrors } from "./event-form";

/**
 * Leaderboard (Feature 4): validation and payloads. Pure — no I/O. The database repeats these
 * rules. Nothing is defaulted to "published": entrants and results start hidden.
 */

export const LEADERBOARD_LIMITS = { name: 120, affiliation: 120, note: 200 } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_SLUGS = new Set<string>(eventInventory.map((e) => e.slug));

const publication = (errors: FieldErrors, value: unknown) => {
  const v = clean(value) || "draft";
  if (v !== "draft" && v !== "published") errors.status = "Choose Draft or Published.";
  return v === "published";
};

export interface EntrantValues {
  entrantType: string;
  name: string;
  affiliation?: string;
  /** "draft" (default) or "published". */
  status?: string;
}
export interface EntrantPayload {
  entrant_type: EntrantType;
  name: string;
  affiliation: string | null;
  is_published: boolean;
}

export function validateEntrant(values: EntrantValues): Result<EntrantPayload> {
  const errors: FieldErrors = {};
  const type = clean(values.entrantType);
  if (!isEntrantType(type)) errors.entrantType = "Choose Individual or Team.";
  const name = required(errors, "name", values.name, LEADERBOARD_LIMITS.name, "name");
  const affiliation = clean(values.affiliation);
  if (affiliation.length > LEADERBOARD_LIMITS.affiliation)
    errors.affiliation = `At most ${LEADERBOARD_LIMITS.affiliation} characters.`;
  return result(errors, {
    entrant_type: type as EntrantType,
    name,
    affiliation: affiliation || null,
    is_published: publication(errors, values.status),
  });
}

export interface ResultValues extends SourceValues {
  entrantId: string;
  eventSlug: string;
  points: string;
  note?: string;
  status?: string;
}
export interface ResultPayload extends SourcePayload {
  entrant_id: string;
  event_slug: string;
  points: number;
  note: string | null;
  is_published: boolean;
}

export function validateResult(values: ResultValues, today = new Date()): Result<ResultPayload> {
  const errors: FieldErrors = {};
  const entrantId = clean(values.entrantId);
  if (!UUID.test(entrantId)) errors.entrantId = "Choose the participant or team.";
  const eventSlug = clean(values.eventSlug);
  if (!EVENT_SLUGS.has(eventSlug)) errors.eventSlug = "Choose the event.";
  const points = parsePoints(values.points);
  if (!points.ok) errors.points = points.error;
  const note = clean(values.note);
  if (note.length > LEADERBOARD_LIMITS.note)
    errors.note = `At most ${LEADERBOARD_LIMITS.note} characters.`;
  return result(errors, {
    entrant_id: entrantId.toLowerCase(),
    event_slug: eventSlug,
    points: points.ok ? points.points : 0,
    note: note || null,
    is_published: publication(errors, values.status),
    ...source(errors, values, today),
  });
}
