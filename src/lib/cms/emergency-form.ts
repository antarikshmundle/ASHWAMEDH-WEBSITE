import { isCategoryFor, isContactType, normalizePhone, type ContactType } from "@/lib/emergency";
import { clean, required, result, type Result } from "./collection-form";
import { isPastOrToday, type FieldErrors } from "./event-form";

/**
 * Emergency Contacts: validation and payload. Pure — no I/O. Every contact needs its official
 * source; the database repeats these rules. Nothing is defaulted or guessed: no phone number,
 * category or source is ever filled in for the admin.
 */

export const EMERGENCY_LIMITS = {
  name: 120,
  designation: 120,
  description: 300,
  reference: 300,
} as const;
export const EMERGENCY_SOURCE_KINDS = [
  "official-pdf",
  "official-form",
  "official-website",
  "owner-confirmed",
] as const;

export interface EmergencyValues {
  contactType: string;
  category: string;
  name: string;
  designation?: string;
  phone: string;
  description?: string;
  /** "enabled" or "disabled" (default: disabled). */
  enabled?: string;
  sourceKind: string;
  sourceReference: string;
  sourceDate: string;
}
export interface EmergencyPayload {
  contact_type: ContactType;
  category: string;
  name: string;
  designation: string | null;
  phone: string;
  description: string | null;
  is_enabled: boolean;
  source_kind: (typeof EMERGENCY_SOURCE_KINDS)[number];
  source_reference: string;
  source_date: string;
}

const optional = (errors: FieldErrors, key: string, value: unknown, max: number) => {
  const v = clean(value);
  if (v.length > max) errors[key] = `At most ${max} characters.`;
  return v || null;
};

export function validateEmergencyContact(
  values: EmergencyValues,
  today = new Date(),
): Result<EmergencyPayload> {
  const errors: FieldErrors = {};
  const type = clean(values.contactType);
  if (!isContactType(type)) errors.contactType = "Choose Festival or National.";
  const category = clean(values.category);
  if (isContactType(type) && !isCategoryFor(type, category))
    errors.category = `Choose a ${type === "national" ? "national helpline" : "festival"} category.`;
  const phone = normalizePhone(values.phone);
  if (!phone.ok) errors.phone = phone.error;
  const enabled = clean(values.enabled) || "disabled";
  if (enabled !== "enabled" && enabled !== "disabled")
    errors.enabled = "Choose Enabled or Disabled.";

  const kind = clean(values.sourceKind);
  if (!(EMERGENCY_SOURCE_KINDS as readonly string[]).includes(kind))
    errors.sourceKind = "Choose where the official number came from.";
  const reference = required(
    errors,
    "sourceReference",
    values.sourceReference,
    EMERGENCY_LIMITS.reference,
    "source (document, web page, or who officially confirmed it)",
  );
  const date = clean(values.sourceDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)))
    errors.sourceDate = "Enter the date the number was confirmed.";
  else if (!isPastOrToday(date, today)) errors.sourceDate = "The date cannot be in the future.";

  return result(errors, {
    contact_type: type as ContactType,
    category,
    name: required(errors, "name", values.name, EMERGENCY_LIMITS.name, "contact or service name"),
    designation: optional(errors, "designation", values.designation, EMERGENCY_LIMITS.designation),
    phone: phone.ok ? phone.phone : "",
    description: optional(errors, "description", values.description, EMERGENCY_LIMITS.description),
    is_enabled: enabled === "enabled",
    source_kind: kind as EmergencyPayload["source_kind"],
    source_reference: reference,
    source_date: date,
  });
}
