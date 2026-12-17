import { isDepartmentId, type DepartmentId } from "@/data/departments";
import { getEventBySlug } from "@/data/events";
import { isRegistrationMode, normalizeMobile, type RegistrationMode } from "@/lib/registration";
import { clean, result, type Result } from "./collection-form";
import type { FieldErrors } from "./event-form";

/**
 * Registration: validation and payloads for the admin forms. Pure — no I/O. The database repeats
 * these rules (20261219120000_cms_registration.sql). Nothing is defaulted or guessed: names and
 * numbers come only from the admin.
 */

export const PRESIDENT_NAME_MAX = 120;

export interface PresidentValues {
  departmentId: string;
  name: string;
  phone: string;
  /** "published" or "draft" (default: draft). */
  status?: string;
}
export interface PresidentPayload {
  department_id: DepartmentId;
  president_name: string;
  phone: string;
  is_published: boolean;
}

export function validatePresident(values: PresidentValues): Result<PresidentPayload> {
  const errors: FieldErrors = {};
  const departmentId = clean(values.departmentId);
  if (!isDepartmentId(departmentId)) errors.departmentId = "Choose a department.";
  const name = clean(values.name);
  if (!name) errors.name = "Enter the president's name.";
  else if (name.length > PRESIDENT_NAME_MAX)
    errors.name = `At most ${PRESIDENT_NAME_MAX} characters.`;
  const phone = normalizeMobile(values.phone);
  if (!phone.ok) errors.phone = phone.error;
  const status = clean(values.status) || "draft";
  if (status !== "draft" && status !== "published") errors.status = "Choose Published or Draft.";
  return result(errors, {
    department_id: departmentId as DepartmentId,
    president_name: name,
    phone: phone.ok ? phone.phone : "",
    is_published: status === "published",
  });
}

/** One per-event choice from the admin form: a mode, or "default" (follow the global mode). */
export type EventModeChoice = RegistrationMode | "default";

/**
 * The per-event modes form: `{ [slug]: mode | "default" }` for live events only. Returns the rows
 * to keep (upsert) and the slugs that follow the default (delete their row).
 */
export function validateEventModes(
  input: Record<string, unknown>,
): Result<{ upsert: { event_slug: string; mode: RegistrationMode }[]; reset: string[] }> {
  const errors: FieldErrors = {};
  const upsert: { event_slug: string; mode: RegistrationMode }[] = [];
  const reset: string[] = [];
  for (const [slug, value] of Object.entries(input)) {
    if (!getEventBySlug(slug)) {
      errors[slug] = "Unknown event.";
      continue;
    }
    if (value === "default") reset.push(slug);
    else if (isRegistrationMode(value)) upsert.push({ event_slug: slug, mode: value });
    else errors[slug] = "Choose a registration mode.";
  }
  return result(errors, { upsert, reset });
}
