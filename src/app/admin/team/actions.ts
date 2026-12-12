"use server";

import { requireAdmin } from "@/lib/admin/auth";
import { reorderCollection, type CollectionOutcome } from "@/lib/cms/collections";
import {
  finalizeTeamPhotoUpload,
  requestTeamPhotoUpload,
  type FinalizedTeamPhoto,
  type MediaResult,
  type UploadTicket,
} from "@/lib/cms/media-admin";
import {
  createTeamMember,
  deleteTeamMember,
  removeTeamPhoto,
  saveTeamMember,
  setTeamDirectoryVisible,
} from "@/lib/cms/team-directory";

/**
 * Leadership & Team Directory Server Actions: profiles (Higher Authorities and Ashwamedh Team),
 * their authorized photos, the order and the directory's visibility. No personal contact details.
 * Each re-checks the admin session; the services validate everything again.
 */

export type { CollectionOutcome, FinalizedTeamPhoto, MediaResult, UploadTicket };

const text = (value: unknown) => (typeof value === "string" ? value : "");
const member = (input: Record<string, unknown> | undefined) => ({
  profileType: text(input?.profileType),
  authorityTier: text(input?.authorityTier),
  name: text(input?.name),
  role: text(input?.role),
  groupLabel: text(input?.groupLabel),
  description: text(input?.description),
  status: text(input?.status),
  sourceKind: text(input?.sourceKind),
  sourceReference: text(input?.sourceReference),
  sourceDate: text(input?.sourceDate),
});

export async function createTeamMemberAction(
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return createTeamMember(member(input));
}

export async function saveTeamMemberAction(
  id: string,
  version: string,
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return saveTeamMember(text(id), text(version), member(input));
}

export async function deleteTeamMemberAction(
  id: string,
  version: string,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return deleteTeamMember(text(id), text(version));
}

export async function reorderTeamAction(order: unknown): Promise<CollectionOutcome> {
  await requireAdmin();
  return reorderCollection("team", Array.isArray(order) ? order.map(text) : []);
}

export async function setTeamDirectoryVisibleAction(
  visible: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof visible !== "boolean")
    return { ok: false, reason: "invalid", error: "This request is not valid." };
  return setTeamDirectoryVisible(visible, text(version));
}

export async function removeTeamPhotoAction(
  id: string,
  version: string,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return removeTeamPhoto(text(id), text(version));
}

export async function requestTeamPhotoUploadAction(input: {
  memberId: unknown;
  version: unknown;
  authorization: unknown;
  filename: unknown;
  type: unknown;
  size: unknown;
}): Promise<MediaResult<UploadTicket>> {
  await requireAdmin();
  return requestTeamPhotoUpload({
    memberId: text(input?.memberId),
    version: text(input?.version),
    authorization: text(input?.authorization),
    filename: text(input?.filename),
    type: text(input?.type),
    size: typeof input?.size === "number" ? input.size : Number.NaN,
  });
}

export async function finalizeTeamPhotoUploadAction(input: {
  memberId: unknown;
  version: unknown;
  ticketId: unknown;
  authorization: unknown;
  altText: unknown;
}): Promise<MediaResult<FinalizedTeamPhoto>> {
  await requireAdmin();
  return finalizeTeamPhotoUpload({
    memberId: text(input?.memberId),
    version: text(input?.version),
    ticketId: text(input?.ticketId),
    authorization: text(input?.authorization),
    altText: text(input?.altText),
  });
}
