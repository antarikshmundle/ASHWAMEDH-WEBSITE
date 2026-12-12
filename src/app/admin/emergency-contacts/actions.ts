"use server";

import { requireAdmin } from "@/lib/admin/auth";
import type { CollectionOutcome } from "@/lib/cms/collections";
import {
  createEmergencyContact,
  deleteEmergencyContact,
  reorderEmergencyContacts,
  saveEmergencyContact,
  setEmergencyContactEnabled,
  setEmergencyVisible,
} from "@/lib/cms/emergency";

/**
 * Emergency Contacts Server Actions: festival contacts and national helplines, each with its
 * official source; enable / disable, order and the section's visibility. Each re-checks the admin
 * session; the service validates everything again.
 */

export type { CollectionOutcome };

const text = (value: unknown) => (typeof value === "string" ? value : "");
const INVALID: CollectionOutcome = {
  ok: false,
  reason: "invalid",
  error: "This request is not valid.",
};
const contact = (input: Record<string, unknown> | undefined) => ({
  contactType: text(input?.contactType),
  category: text(input?.category),
  name: text(input?.name),
  designation: text(input?.designation),
  phone: text(input?.phone),
  description: text(input?.description),
  enabled: text(input?.enabled),
  sourceKind: text(input?.sourceKind),
  sourceReference: text(input?.sourceReference),
  sourceDate: text(input?.sourceDate),
});

export async function createEmergencyContactAction(
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return createEmergencyContact(contact(input));
}

export async function saveEmergencyContactAction(
  id: unknown,
  version: unknown,
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return saveEmergencyContact(text(id), text(version), contact(input));
}

export async function setEmergencyContactEnabledAction(
  id: unknown,
  version: unknown,
  enabled: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof enabled !== "boolean") return INVALID;
  return setEmergencyContactEnabled(text(id), text(version), enabled);
}

export async function deleteEmergencyContactAction(
  id: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return deleteEmergencyContact(text(id), text(version));
}

export async function reorderEmergencyContactsAction(
  type: unknown,
  order: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!Array.isArray(order)) return INVALID;
  return reorderEmergencyContacts(text(type), order.map(text));
}

export async function setEmergencyVisibleAction(
  visible: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof visible !== "boolean") return INVALID;
  return setEmergencyVisible(visible, text(version));
}
