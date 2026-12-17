"use server";

import { requireAdmin } from "@/lib/admin/auth";
import type { CollectionOutcome } from "@/lib/cms/collections";
import {
  deletePresident,
  saveDefaultMode,
  saveEventModes,
  savePresident,
} from "@/lib/cms/registration";

/**
 * Registration Server Actions: the global mode, per-event modes and the Department President
 * directory. Each re-checks the admin session; the service validates everything again.
 */

export type { CollectionOutcome };

const text = (value: unknown) => (typeof value === "string" ? value : "");
const INVALID: CollectionOutcome = {
  ok: false,
  reason: "invalid",
  error: "This request is not valid.",
};

export async function saveDefaultModeAction(
  mode: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return saveDefaultMode(text(mode), text(version));
}

export async function saveEventModesAction(input: unknown): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!input || typeof input !== "object" || Array.isArray(input)) return INVALID;
  return saveEventModes(input as Record<string, unknown>);
}

export async function savePresidentAction(
  input: Record<string, unknown>,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return savePresident(
    {
      departmentId: text(input?.departmentId),
      name: text(input?.name),
      phone: text(input?.phone),
      status: text(input?.status),
    },
    text(version) || null,
  );
}

export async function deletePresidentAction(
  departmentId: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return deletePresident(text(departmentId), text(version));
}
