import { departments, type DepartmentId } from "@/data/departments";
import {
  REGISTRATION_OPENING_SOON,
  registrationState,
  type RegistrationState,
} from "@/lib/display";
import type { EventRecord } from "@/types/festival";

/**
 * Event registration modes and the Department President directory (owner 2026-12-17). Pure (no
 * I/O) and outside src/lib/cms, so client components, the server and tests share one definition.
 * The database repeats the allowed values (supabase/migrations/20261219120000_cms_registration.sql).
 *
 * The mode decides the primary CTA on an event page:
 *   open               the event's own registration status and official form link (as before:
 *                      "Register Now" only with a valid link, else "Registration Opening Soon")
 *   opening_soon       "Registration Opening Soon"
 *   contact_president  "Contact Dept. President to Register" → the department president's details
 *   closed             "Registration Closed"
 * The global default applies to every event without its own mode.
 */

export const REGISTRATION_MODES = ["open", "opening_soon", "contact_president", "closed"] as const;
export type RegistrationMode = (typeof REGISTRATION_MODES)[number];

/** The global default before the admin changes it (and in repository mode). */
export const DEFAULT_REGISTRATION_MODE: RegistrationMode = "contact_president";

export const REGISTRATION_MODE_LABELS: Record<RegistrationMode, string> = {
  open: "Open — the event's own registration form link",
  opening_soon: "Registration Opening Soon",
  contact_president: "Contact Dept. President to Register",
  closed: "Registration Closed",
};

export const isRegistrationMode = (value: unknown): value is RegistrationMode =>
  (REGISTRATION_MODES as readonly unknown[]).includes(value);

export const CONTACT_PRESIDENT_LABEL = "Contact Dept. President to Register";

/* ---------- phone numbers (Indian mobile numbers) ---------- */

/**
 * A president's phone: an Indian mobile number, stored as its 10 digits (first digit 6–9). Accepts
 * spaces, hyphens and brackets, and an optional +91 / 91 / 0 prefix. Nothing is guessed.
 */
export function normalizeMobile(
  value: unknown,
): { ok: true; phone: string } | { ok: false; error: string } {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return { ok: false, error: "Enter the phone number." };
  if (raw.length > 20 || !/^\+?[0-9][0-9 ()-]*$/.test(raw))
    return { ok: false, error: "Use digits only, with optional spaces, hyphens or +91." };
  let digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+") && !digits.startsWith("91"))
    return { ok: false, error: "Enter an Indian mobile number (+91)." };
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (!/^[6-9][0-9]{9}$/.test(digits))
    return { ok: false, error: "Enter a 10-digit Indian mobile number." };
  return { ok: true, phone: digits };
}

/** "+91 98765 43210" for a stored 10-digit number. */
export const formatMobile = (phone: string) => `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`;

/** Safe links built from a stored number only; `null` for anything that is not a valid number. */
export function presidentLinks(phone: string | null | undefined) {
  const checked = normalizeMobile(phone);
  if (!checked.ok) return null;
  return {
    display: formatMobile(checked.phone),
    telHref: `tel:+91${checked.phone}`,
    whatsappHref: `https://wa.me/91${checked.phone}`,
  };
}

/* ---------- departments ---------- */

const DEPARTMENT_BY_NAME = new Map<string, DepartmentId>(departments.map((d) => [d.name, d.id]));

/** The department id for an event's department name (null for Sports and Cultural events without one). */
export const departmentIdOf = (name: string | null | undefined): DepartmentId | null =>
  (name && DEPARTMENT_BY_NAME.get(name)) || null;

/* ---------- the event page CTA ---------- */

export interface PublicPresident {
  departmentName: string;
  name: string;
  phone: string;
  telHref: string;
  whatsappHref: string;
}

export type EventRegistrationCta =
  | RegistrationState
  | { kind: "contact"; label: string; president: PublicPresident }
  /** Contact mode, but no published president for this department yet. */
  | { kind: "contact-pending"; label: string };

export interface PublicRegistration {
  defaultMode: RegistrationMode;
  /** Per-event modes; an event that is not listed follows the default. */
  eventModes: Partial<Record<string, RegistrationMode>>;
  /** Published presidents with a valid number, by department id. */
  presidents: Partial<Record<DepartmentId, PublicPresident>>;
}

export const effectiveMode = (slug: string, registration: PublicRegistration): RegistrationMode =>
  registration.eventModes[slug] ?? registration.defaultMode;

/**
 * The CTA for one event. Contact mode needs a department: for events without one (Sports, some
 * Cultural events) it falls back to the event's own registration status, as before.
 */
export function eventRegistrationCta(
  event: Pick<EventRecord, "slug" | "department" | "registrationLink" | "status">,
  registration: PublicRegistration,
): EventRegistrationCta {
  const mode = effectiveMode(event.slug, registration);
  switch (mode) {
    case "opening_soon":
      return { kind: "opening-soon", label: REGISTRATION_OPENING_SOON };
    case "closed":
      return { kind: "closed", label: "Registration Closed" };
    case "contact_president": {
      const id = departmentIdOf(event.department);
      if (!id) return registrationState(event);
      const president = registration.presidents[id];
      return president
        ? { kind: "contact", label: CONTACT_PRESIDENT_LABEL, president }
        : { kind: "contact-pending", label: CONTACT_PRESIDENT_LABEL };
    }
    default:
      return registrationState(event);
  }
}
