import { eventInventory } from "@/data/events";
import {
  CERTIFICATE_LIMITS,
  isCertificateType,
  typeNeedsEvent,
  type CertificateType,
} from "@/lib/certificates";
import {
  clean,
  required,
  result,
  source,
  type Result,
  type SourcePayload,
  type SourceValues,
} from "./collection-form";
import { isPastOrToday, type FieldErrors } from "./event-form";

/**
 * Certificates (Feature 7): validation and payloads. Pure — no I/O. Every record needs its official
 * source (the official result sheet, list or confirmation it is based on). Nothing is invented or
 * defaulted: the name, type, event (for event certificates) and issue date are all required.
 */

const EVENT_SLUGS = new Set<string>(eventInventory.map((e) => e.slug));

export interface CertificateValues extends SourceValues {
  participantName: string;
  certificateType: string;
  eventSlug: string;
  issueDate: string;
  note?: string;
}
export interface CertificatePayload extends SourcePayload {
  participant_name: string;
  certificate_type: CertificateType;
  event_slug: string | null;
  issue_date: string;
  admin_note: string | null;
}

export function validateCertificate(
  values: CertificateValues,
  today = new Date(),
): Result<CertificatePayload> {
  const errors: FieldErrors = {};
  const name = required(
    errors,
    "participantName",
    values.participantName,
    CERTIFICATE_LIMITS.name,
    "participant's name as it appears on the certificate",
  );
  const type = clean(values.certificateType);
  if (!isCertificateType(type)) errors.certificateType = "Choose the certificate type.";
  const eventSlug = clean(values.eventSlug);
  if (eventSlug && !EVENT_SLUGS.has(eventSlug)) errors.eventSlug = "Choose an event from the list.";
  else if (!eventSlug && isCertificateType(type) && typeNeedsEvent(type))
    errors.eventSlug = "This certificate type needs its event.";
  const issueDate = clean(values.issueDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate) || Number.isNaN(Date.parse(issueDate)))
    errors.issueDate = "Enter the issue date printed on the certificate.";
  else if (!isPastOrToday(issueDate, today))
    errors.issueDate = "The issue date cannot be in the future.";
  const note = noteValue(errors, values.note);
  return result(errors, {
    participant_name: name,
    certificate_type: type as CertificateType,
    event_slug: eventSlug || null,
    issue_date: issueDate,
    admin_note: note,
    ...source(errors, values, today),
  });
}

function noteValue(errors: FieldErrors, value: unknown): string | null {
  const note = clean(value);
  if (note.length > CERTIFICATE_LIMITS.note)
    errors.note = `At most ${CERTIFICATE_LIMITS.note} characters.`;
  return note || null;
}

/** The admin-only note on its own (the only thing that can change after issuing). */
export function validateNote(value: unknown): Result<{ admin_note: string | null }> {
  const errors: FieldErrors = {};
  const note = noteValue(errors, value);
  return result(errors, { admin_note: note });
}
