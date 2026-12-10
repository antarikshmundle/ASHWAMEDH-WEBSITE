"use server";

import { requireAdmin } from "@/lib/admin/auth";
import type { CollectionOutcome } from "@/lib/cms/collections";
import {
  approveLostFoundItem,
  deleteLostFoundClaim,
  deleteLostFoundItem,
  saveLostFoundNote,
  setLostFoundAccepting,
  setLostFoundModeration,
  setLostFoundStatus,
  updateLostFoundClaim,
} from "@/lib/cms/lost-found";

/**
 * Lost & Found Server Actions (Feature 8): review, public text, status, notes, claims, delete and
 * the "accepting submissions" switch. Each re-checks the admin session; the service validates again.
 */

export type { CollectionOutcome };

const text = (value: unknown) => (typeof value === "string" ? value : "");
const INVALID: CollectionOutcome = {
  ok: false,
  reason: "invalid",
  error: "This request is not valid.",
};

export async function approveLostFoundItemAction(
  id: unknown,
  version: unknown,
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return approveLostFoundItem(text(id), text(version), {
    publicTitle: text(input?.publicTitle),
    publicLocation: text(input?.publicLocation),
    publicDescription: text(input?.publicDescription),
    category: text(input?.category),
    itemDate: text(input?.itemDate),
  });
}

export async function setLostFoundModerationAction(
  id: unknown,
  version: unknown,
  moderation: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (moderation !== "pending" && moderation !== "rejected") return INVALID;
  return setLostFoundModeration(text(id), text(version), moderation);
}

export async function setLostFoundStatusAction(
  id: unknown,
  version: unknown,
  status: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return setLostFoundStatus(text(id), text(version), text(status));
}

export async function saveLostFoundNoteAction(
  id: unknown,
  version: unknown,
  note: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return saveLostFoundNote(text(id), text(version), text(note));
}

export async function deleteLostFoundItemAction(
  id: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return deleteLostFoundItem(text(id), text(version));
}

export async function updateLostFoundClaimAction(
  id: unknown,
  version: unknown,
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return updateLostFoundClaim(text(id), text(version), {
    status: text(input?.status),
    note: text(input?.note),
  });
}

export async function deleteLostFoundClaimAction(
  id: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return deleteLostFoundClaim(text(id), text(version));
}

export async function setLostFoundAcceptingAction(
  accepting: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof accepting !== "boolean") return INVALID;
  return setLostFoundAccepting(accepting, text(version));
}
