import { eventInventory } from "@/data/events";
import { cleanMultiline, type Checked, type FieldErrors } from "@/lib/help-desk";

/**
 * Feedback (Feature 6): ratings, moderation statuses and validation. Pure — no I/O. The database
 * repeats every rule (supabase/migrations/20261215120000_cms_feedback.sql). Collected, as the
 * privacy notice draft says: a rating and an optional comment (plus an optional event) — no name,
 * no contact details, never the IP address.
 */

export const RATINGS = [
  { value: 5, label: "Excellent" },
  { value: 4, label: "Good" },
  { value: 3, label: "Okay" },
  { value: 2, label: "Poor" },
  { value: 1, label: "Very poor" },
] as const;
export type Rating = 1 | 2 | 3 | 4 | 5;
export const ratingLabel = (value: number) => RATINGS.find((r) => r.value === value)?.label ?? "";

export const FEEDBACK_STATUSES = [
  { value: "new", label: "New" },
  { value: "reviewed", label: "Reviewed" },
  { value: "flagged", label: "Flagged (not suitable)" },
] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number]["value"];
export const isFeedbackStatus = (value: unknown): value is FeedbackStatus =>
  FEEDBACK_STATUSES.some((s) => s.value === value);
export const feedbackStatusLabel = (value: string) =>
  FEEDBACK_STATUSES.find((s) => s.value === value)?.label ?? value;

export const FEEDBACK_LIMITS = { comment: 1000, note: 500 } as const;
/** The separate, optional "my comment may be published" checkbox. */
export const PUBLISH_CONSENT_FIELD = "publishConsent";

const EVENT_SLUGS = new Set<string>(eventInventory.map((e) => e.slug));
const one = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export interface FeedbackValues {
  rating: unknown;
  eventSlug: unknown;
  comment: unknown;
  publishConsent: unknown;
}
export interface FeedbackPayload {
  rating: Rating;
  event_slug: string | null;
  comment: string | null;
  publish_consent: boolean;
}

export function validateFeedback(values: FeedbackValues): Checked<FeedbackPayload> {
  const errors: FieldErrors = {};
  const ratingText = one(values.rating);
  const rating = /^[1-5]$/.test(ratingText) ? (Number(ratingText) as Rating) : null;
  if (!rating) errors.rating = "Choose a rating from 1 to 5.";

  const eventSlug = one(values.eventSlug);
  if (eventSlug && !EVENT_SLUGS.has(eventSlug)) errors.eventSlug = "Choose an event from the list.";

  const comment = cleanMultiline(values.comment);
  if (comment.length > FEEDBACK_LIMITS.comment)
    errors.comment = `At most ${FEEDBACK_LIMITS.comment} characters.`;

  const consent = one(values.publishConsent);
  if (consent && consent !== "on" && consent !== "yes")
    errors.publishConsent = "This request is not valid.";

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    payload: {
      rating: rating!,
      event_slug: eventSlug || null,
      comment: comment || null,
      // Permission to publish means nothing without a comment.
      publish_consent: Boolean(consent) && comment.length > 0,
    },
  };
}

/** Admin moderation: status and the admin-only note. */
export function validateModeration(values: {
  status: unknown;
  note: unknown;
}): Checked<{ status: FeedbackStatus; admin_note: string | null }> {
  const errors: FieldErrors = {};
  const status = one(values.status);
  if (!isFeedbackStatus(status)) errors.status = "Choose a status.";
  const note = cleanMultiline(values.note);
  if (note.length > FEEDBACK_LIMITS.note)
    errors.note = `At most ${FEEDBACK_LIMITS.note} characters.`;
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, payload: { status: status as FeedbackStatus, admin_note: note || null } };
}

/** Whether an entry may be published (the database's feedback_entries_publishable rule). */
export const canPublish = (entry: {
  publishConsent: boolean;
  comment: string | null;
  status: string;
}) => entry.publishConsent && Boolean(entry.comment) && entry.status === "reviewed";

/** What a public submission returns. Nothing the person wrote is echoed back. */
export type FeedbackOutcome = { ok: true } | { ok: false; error: string; errors?: FieldErrors };

/** One published entry as the public page shows it — no id, no status, no note, no dates but publication. */
export interface PublicFeedback {
  rating: Rating;
  eventName: string | null;
  comment: string;
  publishedAt: string;
}
