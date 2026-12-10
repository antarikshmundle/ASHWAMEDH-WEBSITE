import { eventInventory } from "@/data/events";
import { normalizePhone } from "@/lib/emergency";

/**
 * Help Desk (Feature 5): categories, statuses, validation of a public request and the reply link.
 * Pure — no I/O. The database repeats every rule (supabase/migrations/20261214120000_cms_help_desk.sql).
 * What is collected follows the privacy notice draft: a name, an e-mail address or phone number,
 * the event (optional) and the message — nothing else, and never the client's IP address.
 */

export const HELP_CATEGORIES = [
  { value: "registration", label: "Registration and participation" },
  { value: "event-information", label: "Event rules and details" },
  { value: "schedule-venue", label: "Schedule, venue and directions" },
  { value: "technical", label: "Problem with this website" },
  { value: "accessibility", label: "Accessibility support" },
  { value: "other", label: "Something else" },
] as const;
export type HelpCategory = (typeof HELP_CATEGORIES)[number]["value"];

export const HELP_STATUSES = [
  { value: "new", label: "New" },
  { value: "in-progress", label: "In progress" },
  { value: "resolved", label: "Resolved" },
  { value: "closed", label: "Closed" },
] as const;
export type HelpStatus = (typeof HELP_STATUSES)[number]["value"];
/** Statuses that end a request; its 90-day retention period starts then (SF-09). */
export const CLOSED_STATUSES: readonly HelpStatus[] = ["resolved", "closed"];

export const HELP_LIMITS = {
  name: 100,
  email: 254,
  message: 2000,
  messageMin: 10,
  response: 2000,
} as const;

const label = <T extends { value: string; label: string }>(list: readonly T[], value: string) =>
  list.find((c) => c.value === value)?.label ?? value;
export const isHelpCategory = (value: unknown): value is HelpCategory =>
  HELP_CATEGORIES.some((c) => c.value === value);
export const isHelpStatus = (value: unknown): value is HelpStatus =>
  HELP_STATUSES.some((s) => s.value === value);
export const categoryLabel = (value: string) => label(HELP_CATEGORIES, value);
export const statusLabel = (value: string) => label(HELP_STATUSES, value);

/** Single-line text: NFC, single spaces, trimmed (as the CMS forms). */
const clean = (value: unknown) =>
  typeof value === "string" ? value.normalize("NFC").replace(/\s+/g, " ").trim() : "";

const EVENT_SLUGS = new Set<string>(eventInventory.map((e) => e.slug));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Multi-line text: NFC, Unix line ends, no control characters other than line breaks and tabs,
 * at most one empty line in a row, trimmed. Line breaks are kept (unlike single-line `clean`).
 */
export function cleanMultiline(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n\t]/gu, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface HelpRequestValues {
  category: unknown;
  name: unknown;
  email: unknown;
  phone: unknown;
  eventSlug: unknown;
  message: unknown;
}
export interface HelpRequestPayload {
  category: HelpCategory;
  name: string;
  contact_email: string | null;
  contact_phone: string | null;
  event_slug: string | null;
  message: string;
}
export type FieldErrors = Record<string, string>;

/** What a public submission returns: only the reference on success, never the submitted data. */
export type SubmitOutcome =
  { ok: true; reference: string } | { ok: false; error: string; errors?: FieldErrors };
export type Checked<T> = { ok: true; payload: T } | { ok: false; errors: FieldErrors };

export function validateHelpRequest(values: HelpRequestValues): Checked<HelpRequestPayload> {
  const errors: FieldErrors = {};

  const category = clean(values.category);
  if (!isHelpCategory(category)) errors.category = "Choose what your request is about.";

  const name = clean(values.name);
  if (!name) errors.name = "Enter your name.";
  else if (name.length > HELP_LIMITS.name) errors.name = `At most ${HELP_LIMITS.name} characters.`;

  const emailText = clean(values.email);
  const phoneText = clean(values.phone);
  let email: string | null = null;
  let phone: string | null = null;
  if (emailText) {
    if (emailText.length > HELP_LIMITS.email || !EMAIL.test(emailText))
      errors.email = "Enter a valid e-mail address, for example name@example.com.";
    else email = emailText;
  }
  if (phoneText) {
    const checked = normalizePhone(phoneText);
    if (!checked.ok) errors.phone = checked.error;
    else phone = checked.phone;
  }
  if (!emailText && !phoneText)
    errors.contact = "Enter an e-mail address or a phone number so that we can reply.";

  const eventText = clean(values.eventSlug);
  if (eventText && !EVENT_SLUGS.has(eventText)) errors.eventSlug = "Choose an event from the list.";

  const message = cleanMultiline(values.message);
  if (message.length < HELP_LIMITS.messageMin)
    errors.message = `Describe what you need help with (at least ${HELP_LIMITS.messageMin} characters).`;
  else if (message.length > HELP_LIMITS.message)
    errors.message = `At most ${HELP_LIMITS.message} characters.`;

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    payload: {
      category: category as HelpCategory,
      name,
      contact_email: email,
      contact_phone: phone,
      event_slug: eventText || null,
      message,
    },
  };
}

/** Admin update: status and the reply / notes. */
export function validateHelpUpdate(values: {
  status: unknown;
  response: unknown;
}): Checked<{ status: HelpStatus; response: string | null }> {
  const errors: FieldErrors = {};
  const status = clean(values.status);
  if (!isHelpStatus(status)) errors.status = "Choose a status.";
  const response = cleanMultiline(values.response);
  if (response.length > HELP_LIMITS.response)
    errors.response = `At most ${HELP_LIMITS.response} characters.`;
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, payload: { status: status as HelpStatus, response: response || null } };
}

/* ---------- reference ---------- */

/** Crockford base32 without I, L, O, U (as the database check). */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const REFERENCE_PATTERN = /^HD-[0-9A-HJKMNP-TV-Z]{8}$/;

/** A random reference such as "HD-7K2M9QXA" (40 random bits; uniqueness is enforced by the database). */
export function newReference(
  random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b),
): string {
  const bytes = random(new Uint8Array(8));
  return `HD-${Array.from(bytes, (b) => ALPHABET[b & 31]).join("")}`;
}

/* ---------- reply ---------- */

/**
 * A mailto: link that opens the administrator's own mail program with the reply prefilled. The
 * site sends no e-mail itself. `null` when the request has no (valid) e-mail address.
 */
export function replyMailto(
  email: string | null,
  reference: string,
  response: string | null,
): string | null {
  if (!email || !EMAIL.test(email)) return null;
  const subject = `ASHWAMEDH 2026 Help Desk — ${reference}`;
  const params = [`subject=${encodeURIComponent(subject)}`];
  if (response) params.push(`body=${encodeURIComponent(response)}`);
  return `mailto:${encodeURIComponent(email).replace(/%40/g, "@")}?${params.join("&")}`;
}
