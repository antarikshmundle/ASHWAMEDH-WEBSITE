import "server-only";
import { cache } from "react";
import { requireAdmin } from "@/lib/admin/auth";
import { departmentName, isDepartmentId } from "@/data/departments";
import {
  DEFAULT_REGISTRATION_MODE,
  isRegistrationMode,
  presidentLinks,
  type PublicPresident,
  type PublicRegistration,
  type RegistrationMode,
} from "@/lib/registration";
import type { CollectionOutcome } from "./collections";
import { contentSourceMode } from "./config";
import { validateEventModes, validatePresident, type PresidentValues } from "./registration-form";
import { expireRegistration } from "./revalidate";
import { CMS_TABLES, REGISTRATION_TAG } from "./schema";
import { cmsAdminClient, cmsPublicReadClient } from "./server";

/**
 * Registration modes and the Department President directory (owner 2026-12-17).
 *
 * Public (event pages): the global mode, the per-event modes and the PUBLISHED presidents with a
 * valid number, read through the data cache (cms:registration). Repository mode, or before the
 * migration: the default mode for every event and no presidents.
 *
 * Admin: every function checks the session and validates on the server; settings and presidents
 * use the row's updated_at as their version. The service-role client never reaches the browser.
 */

const missingTable = (code?: string) => code === "PGRST205" || code === "42P01";

type PresidentRow = {
  department_id: string;
  president_name: string;
  phone: string;
  is_published: boolean;
  updated_at: string;
};

/** Before the migration, or with no CMS: the default mode, no per-event modes, no presidents. */
export const fallbackRegistration = (): PublicRegistration => ({
  defaultMode: DEFAULT_REGISTRATION_MODE,
  eventModes: {},
  presidents: {},
});

/** Pure: rows → the public registration data. Unknown values and invalid numbers are dropped. */
export function buildRegistration(
  defaultMode: unknown,
  modes: { event_slug: string; mode: string }[],
  presidents: Pick<PresidentRow, "department_id" | "president_name" | "phone" | "is_published">[],
): PublicRegistration {
  const out: PublicRegistration = {
    defaultMode: isRegistrationMode(defaultMode) ? defaultMode : DEFAULT_REGISTRATION_MODE,
    eventModes: {},
    presidents: {},
  };
  for (const row of modes)
    if (isRegistrationMode(row.mode)) out.eventModes[row.event_slug] = row.mode;
  for (const row of presidents) {
    if (row.is_published !== true || !isDepartmentId(row.department_id)) continue;
    const links = presidentLinks(row.phone);
    if (!links || !row.president_name?.trim()) continue;
    const president: PublicPresident = {
      departmentName: departmentName(row.department_id),
      name: row.president_name,
      phone: links.display,
      telHref: links.telHref,
      whatsappHref: links.whatsappHref,
    };
    out.presidents[row.department_id] = president;
  }
  return out;
}

export const loadRegistration = cache(async (): Promise<PublicRegistration> => {
  if (contentSourceMode() === "repository") return fallbackRegistration();
  const { client } = cmsPublicReadClient([REGISTRATION_TAG]);
  const [settings, modes, presidents] = await Promise.all([
    client.from(CMS_TABLES.registrationSettings).select("default_mode").eq("id", 1).maybeSingle(),
    client.from(CMS_TABLES.eventRegistrationModes).select("event_slug, mode"),
    client
      .from(CMS_TABLES.departmentPresidents)
      .select("department_id, president_name, phone, is_published")
      .eq("is_published", true),
  ]);
  for (const { error } of [settings, modes, presidents]) {
    if (!error) continue;
    if (missingTable(error.code)) return fallbackRegistration();
    throw new Error(`Reading the registration settings failed: ${error.message}`);
  }
  return buildRegistration(
    (settings.data as { default_mode: string } | null)?.default_mode,
    (modes.data ?? []) as { event_slug: string; mode: string }[],
    (presidents.data ?? []) as PresidentRow[],
  );
});

/* ---------- admin ---------- */

export interface AdminRegistration {
  defaultMode: RegistrationMode;
  /** The settings row's version (null if the row is missing). */
  settingsVersion: string | null;
  eventModes: Partial<Record<string, RegistrationMode>>;
  presidents: PresidentRow[];
}

const FAILED = "Something went wrong — nothing was changed. Please try again.";
const fail = (reason: "conflict" | "failed", error = FAILED): CollectionOutcome => ({
  ok: false,
  reason,
  error,
});
const invalid = (errors: Record<string, string>): CollectionOutcome => ({
  ok: false,
  reason: "invalid",
  error: "Please fix the marked fields.",
  errors,
});

/** Everything for the admin page; `null` before the migration. */
export async function loadRegistrationForAdmin(): Promise<AdminRegistration | null> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const [settings, modes, presidents] = await Promise.all([
    client
      .from(CMS_TABLES.registrationSettings)
      .select("default_mode, updated_at")
      .eq("id", 1)
      .maybeSingle(),
    client.from(CMS_TABLES.eventRegistrationModes).select("event_slug, mode"),
    client
      .from(CMS_TABLES.departmentPresidents)
      .select("department_id, president_name, phone, is_published, updated_at"),
  ]);
  for (const { error } of [settings, modes, presidents]) {
    if (!error) continue;
    if (missingTable(error.code)) return null;
    throw new Error(`Loading the registration settings failed: ${error.message}`);
  }
  const row = settings.data as { default_mode: string; updated_at: string } | null;
  const built = buildRegistration(row?.default_mode, (modes.data ?? []) as never[], []);
  return {
    defaultMode: built.defaultMode,
    settingsVersion: row?.updated_at ?? null,
    eventModes: built.eventModes,
    presidents: (presidents.data ?? []) as PresidentRow[],
  };
}

/** The global mode (version-checked). */
export async function saveDefaultMode(mode: string, version: string): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!isRegistrationMode(mode)) return invalid({ defaultMode: "Choose a registration mode." });
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(CMS_TABLES.registrationSettings)
    .update({ default_mode: mode })
    .eq("id", 1)
    .eq("updated_at", version)
    .select("id");
  if (error) return fail("failed");
  if (!data?.length)
    return fail("conflict", "The registration setting was changed elsewhere. Reload the page.");
  await expireRegistration();
  return { ok: true };
}

/** Per-event modes: a mode is saved for the event; "default" removes the event's own mode. */
export async function saveEventModes(input: Record<string, unknown>): Promise<CollectionOutcome> {
  await requireAdmin();
  const checked = validateEventModes(input);
  if (!checked.ok) return invalid(checked.errors);
  const { client } = cmsAdminClient();
  if (checked.payload.upsert.length) {
    const { error } = await client
      .from(CMS_TABLES.eventRegistrationModes)
      .upsert(checked.payload.upsert, { onConflict: "event_slug" });
    if (error) return fail("failed");
  }
  if (checked.payload.reset.length) {
    const { error } = await client
      .from(CMS_TABLES.eventRegistrationModes)
      .delete()
      .in("event_slug", checked.payload.reset);
    if (error) return fail("failed");
  }
  await expireRegistration();
  return { ok: true };
}

/**
 * Adds (no version) or updates (version-checked) one department's president.
 * A department has at most one president.
 */
export async function savePresident(
  values: PresidentValues,
  version: string | null,
): Promise<CollectionOutcome> {
  await requireAdmin();
  const checked = validatePresident(values);
  if (!checked.ok) return invalid(checked.errors);
  const { client } = cmsAdminClient();
  if (!version) {
    const { error } = await client
      .from(CMS_TABLES.departmentPresidents)
      .insert(checked.payload)
      .select("department_id");
    if (error)
      return error.code === "23505"
        ? fail("conflict", "This department already has a president. Reload the page.")
        : fail("failed");
  } else {
    const { data, error } = await client
      .from(CMS_TABLES.departmentPresidents)
      .update(checked.payload)
      .eq("department_id", checked.payload.department_id)
      .eq("updated_at", version)
      .select("department_id");
    if (error) return fail("failed");
    if (!data?.length)
      return fail("conflict", "This entry was changed elsewhere. Reload the page and try again.");
  }
  await expireRegistration();
  return { ok: true };
}

/** Removes one department's president (version-checked). */
export async function deletePresident(
  departmentId: string,
  version: string,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!isDepartmentId(departmentId)) return fail("failed");
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(CMS_TABLES.departmentPresidents)
    .delete()
    .eq("department_id", departmentId)
    .eq("updated_at", version)
    .select("department_id");
  if (error) return fail("failed");
  if (!data?.length)
    return fail("conflict", "This entry was changed elsewhere. Reload the page and try again.");
  await expireRegistration();
  return { ok: true };
}
