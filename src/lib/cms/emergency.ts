import "server-only";
import { cache } from "react";
import { requireAdmin } from "@/lib/admin/auth";
import { verifiedNationalHelplines } from "@/data/emergency";
import {
  CATEGORIES,
  contactOrder,
  emergencyTelHref,
  isCategoryFor,
  isContactType,
  type ContactType,
} from "@/lib/emergency";
import type { CollectionOutcome } from "./collections";
import { contentSourceMode } from "./config";
import { validateEmergencyContact, type EmergencyValues } from "./emergency-form";
import { expireEmergency } from "./revalidate";
import { CMS_TABLES, EMERGENCY_TAG } from "./schema";
import { cmsAdminClient, cmsPublicReadClient } from "./server";

/**
 * Emergency Contacts (/emergency): National Emergency Helplines and Festival Emergency Contacts,
 * from emergency_contacts, plus the section's visibility switch (emergency_settings).
 *
 * Public: only ENABLED contacts with a valid phone number, only while the section is visible;
 * national helplines first, each type grouped by category (fixed order), then the admin's order.
 * Read through the data cache (cms:emergency). Repository mode, or before the migration: the
 * verified national helplines from src/data/emergency.ts and no festival contacts.
 *
 * Admin: every function checks the session, validates on the server and uses the row's updated_at
 * as its version. The service-role client never reaches the browser.
 */

const missingTable = (code?: string) => code === "PGRST205" || code === "42P01";

export interface PublicEmergencyContact {
  id: string;
  name: string;
  designation: string | null;
  /** As stored (for display). */
  phone: string;
  /** Safe tel: link built from the digits only. */
  telHref: string;
  description: string | null;
  /** The https:// address in the official source reference, if there is one. */
  sourceUrl: string | null;
}
export interface PublicEmergencyGroup {
  category: string;
  label: string;
  contacts: PublicEmergencyContact[];
}
export interface PublicEmergency {
  national: PublicEmergencyGroup[];
  festival: PublicEmergencyGroup[];
  /** True when the verified repository list is shown (no CMS, or before the migration). */
  fallback: boolean;
}

type ContactRow = {
  id: string;
  contact_type: string;
  category: string;
  name: string;
  designation: string | null;
  phone: string;
  description: string | null;
  sort_order: number;
  is_enabled: boolean;
  source_kind: string;
  source_reference: string;
  source_date: string;
  updated_at: string;
};
const PUBLIC_SELECT =
  "id, contact_type, category, name, designation, phone, description, sort_order, is_enabled, source_reference";
const ADMIN_SELECT =
  "id, contact_type, category, name, designation, phone, description, sort_order, is_enabled, source_kind, source_reference, source_date, updated_at";

/** The first https:// address in a source reference (trailing punctuation dropped), or null. */
export function sourceUrlOf(reference: string | null | undefined): string | null {
  const match = /https:\/\/[^\s"'<>]+/.exec(reference ?? "");
  if (!match) return null;
  const url = match[0].replace(/[).,;:]+$/, "");
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

const ordered = <T extends Pick<ContactRow, "contact_type" | "category" | "sort_order">>(
  rows: T[],
) =>
  contactOrder(
    rows.map((row) => ({
      row,
      contactType: row.contact_type,
      category: row.category,
      sortOrder: row.sort_order,
    })),
  ).map(({ row }) => row);

type PublicRow = Pick<
  ContactRow,
  | "id"
  | "contact_type"
  | "category"
  | "name"
  | "designation"
  | "phone"
  | "description"
  | "sort_order"
  | "is_enabled"
  | "source_reference"
>;

/**
 * Pure: rows → the public page. Disabled contacts, unknown types / categories and invalid phone
 * numbers are dropped here as well as in the query. Exported for tests.
 */
export function buildEmergency(rows: PublicRow[], fallback = false): PublicEmergency {
  const groups: Record<ContactType, Map<string, PublicEmergencyGroup>> = {
    national: new Map(),
    festival: new Map(),
  };
  for (const row of ordered(rows)) {
    if (row.is_enabled !== true) continue;
    if (!isContactType(row.contact_type) || !isCategoryFor(row.contact_type, row.category))
      continue;
    const telHref = emergencyTelHref(row.phone);
    if (!telHref) continue;
    const type = row.contact_type;
    const label = CATEGORIES[type].find((c) => c.value === row.category)!.label;
    const group = groups[type].get(row.category) ?? {
      category: row.category,
      label,
      contacts: [],
    };
    group.contacts.push({
      id: row.id,
      name: row.name,
      designation: row.designation,
      phone: row.phone,
      telHref,
      description: row.description,
      sourceUrl: sourceUrlOf(row.source_reference),
    });
    groups[type].set(row.category, group);
  }
  return {
    national: [...groups.national.values()],
    festival: [...groups.festival.values()],
    fallback,
  };
}

/** The verified national helplines from the repository; no festival contacts. */
export function fallbackEmergency(): PublicEmergency {
  return buildEmergency(
    verifiedNationalHelplines.map((h, i) => ({
      id: `national-${i}`,
      contact_type: "national",
      category: h.category,
      name: h.name,
      designation: null,
      phone: h.phone,
      description: h.description,
      sort_order: i,
      is_enabled: true,
      source_reference: h.sourceUrl,
    })),
    true,
  );
}

/** The section's visibility. Missing table or row: visible (the migration's default). */
async function sectionVisible(client: ReturnType<typeof cmsPublicReadClient>["client"]) {
  const { data, error } = await client
    .from(CMS_TABLES.emergencySettings)
    .select("is_visible")
    .eq("id", 1)
    .maybeSingle();
  if (error) {
    if (missingTable(error.code)) return true;
    throw new Error(`Reading the emergency settings failed: ${error.message}`);
  }
  return (data as { is_visible: boolean } | null)?.is_visible !== false;
}

/** The public emergency contacts, or `null` while the admin has hidden the section. */
export const loadEmergencyContacts = cache(async (): Promise<PublicEmergency | null> => {
  if (contentSourceMode() === "repository") return fallbackEmergency();
  const { client } = cmsPublicReadClient([EMERGENCY_TAG]);
  if (!(await sectionVisible(client))) return null;
  const { data, error } = await client
    .from(CMS_TABLES.emergencyContacts)
    .select(PUBLIC_SELECT)
    .eq("is_enabled", true)
    .order("sort_order")
    .order("created_at");
  if (error) {
    if (missingTable(error.code)) return fallbackEmergency();
    throw new Error(`Reading the emergency contacts failed: ${error.message}`);
  }
  return buildEmergency(data as unknown as PublicRow[]);
});

/* ---------- admin ---------- */

export type AdminEmergencyContact = ContactRow;
export interface AdminEmergency {
  contacts: AdminEmergencyContact[];
  visible: boolean;
  /** The settings row's version (null if the row is missing). */
  visibilityVersion: string | null;
}

const CONFLICT = "This contact was changed elsewhere. Reload the page and try again.";
const FAILED = "Something went wrong — nothing was changed. Please try again.";
const fail = (reason: "conflict" | "failed", error = reason === "conflict" ? CONFLICT : FAILED) =>
  ({ ok: false, reason, error }) as const;
const invalid = (errors: Record<string, string>): CollectionOutcome => ({
  ok: false,
  reason: "invalid",
  error: "Please fix the marked fields.",
  errors,
});

/** Every contact (enabled or not) in the display order, and the visibility switch. `null` before the migration. */
export async function listEmergencyForAdmin(): Promise<AdminEmergency | null> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const contacts = await client
    .from(CMS_TABLES.emergencyContacts)
    .select(ADMIN_SELECT)
    .order("sort_order")
    .order("created_at");
  if (contacts.error) {
    if (missingTable(contacts.error.code)) return null;
    throw new Error(`Loading the emergency contacts failed: ${contacts.error.message}`);
  }
  const settings = await client
    .from(CMS_TABLES.emergencySettings)
    .select("is_visible, updated_at")
    .eq("id", 1)
    .maybeSingle();
  if (settings.error) {
    if (missingTable(settings.error.code)) return null;
    throw new Error(`Loading the emergency settings failed: ${settings.error.message}`);
  }
  const row = settings.data as { is_visible: boolean; updated_at: string } | null;
  return {
    contacts: ordered(contacts.data as unknown as ContactRow[]),
    visible: row?.is_visible !== false,
    visibilityVersion: row?.updated_at ?? null,
  };
}

/** Adds a contact at the end of its type (disabled unless the admin chose Enabled). */
export async function createEmergencyContact(values: EmergencyValues): Promise<CollectionOutcome> {
  await requireAdmin();
  const checked = validateEmergencyContact(values);
  if (!checked.ok) return invalid(checked.errors);
  const { client } = cmsAdminClient();
  const last = await client
    .from(CMS_TABLES.emergencyContacts)
    .select("sort_order")
    .eq("contact_type", checked.payload.contact_type)
    .order("sort_order", { ascending: false })
    .limit(1);
  if (last.error) return fail("failed");
  const sort_order = ((last.data as { sort_order: number }[])[0]?.sort_order ?? -1) + 1;
  const { error } = await client
    .from(CMS_TABLES.emergencyContacts)
    .insert({ ...checked.payload, sort_order });
  if (error) return fail("failed");
  await expireEmergency();
  return { ok: true };
}

/** Every field of one contact (version-checked). */
export async function saveEmergencyContact(
  id: string,
  version: string,
  values: EmergencyValues,
): Promise<CollectionOutcome> {
  await requireAdmin();
  const checked = validateEmergencyContact(values);
  if (!checked.ok) return invalid(checked.errors);
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(CMS_TABLES.emergencyContacts)
    .update(checked.payload)
    .eq("id", id)
    .eq("updated_at", version)
    .select("id");
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict");
  await expireEmergency();
  return { ok: true };
}

/** Enables or disables one contact (version-checked). */
export async function setEmergencyContactEnabled(
  id: string,
  version: string,
  enabled: boolean,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof enabled !== "boolean") return invalid({ enabled: "Choose Enabled or Disabled." });
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(CMS_TABLES.emergencyContacts)
    .update({ is_enabled: enabled })
    .eq("id", id)
    .eq("updated_at", version)
    .select("id");
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict");
  await expireEmergency();
  return { ok: true };
}

/** Deletes one contact (version-checked). */
export async function deleteEmergencyContact(
  id: string,
  version: string,
): Promise<CollectionOutcome> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(CMS_TABLES.emergencyContacts)
    .delete()
    .eq("id", id)
    .eq("updated_at", version)
    .select("id");
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict");
  await expireEmergency();
  return { ok: true };
}

/** Sets the whole order of one contact type at once. */
export async function reorderEmergencyContacts(
  type: string,
  ids: string[],
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!isContactType(type) || !Array.isArray(ids) || ids.some((id) => typeof id !== "string"))
    return fail("failed");
  const { client } = cmsAdminClient();
  const { error } = await client.rpc("cms_reorder_emergency_contacts", {
    p_type: type,
    p_ids: ids,
  });
  if (error)
    return fail(
      /cms_invalid_order/.test(error.message) ? "conflict" : "failed",
      /cms_invalid_order/.test(error.message)
        ? "The list was changed elsewhere. Reload the page and try again."
        : FAILED,
    );
  await expireEmergency();
  return { ok: true };
}

/** Shows or hides the whole emergency section on the public site (version-checked). */
export async function setEmergencyVisible(
  visible: boolean,
  version: string,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof visible !== "boolean") return invalid({ visible: "Choose Visible or Hidden." });
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(CMS_TABLES.emergencySettings)
    .update({ is_visible: visible })
    .eq("id", 1)
    .eq("updated_at", version)
    .select("id");
  if (error) return fail("failed");
  if (!data?.length)
    return fail("conflict", "The visibility setting was changed elsewhere. Reload the page.");
  await expireEmergency();
  return { ok: true };
}
