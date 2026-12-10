"use server";

import { requireAdmin } from "@/lib/admin/auth";
import {
  createCertificate,
  deleteCertificate,
  saveCertificate,
  saveCertificateNote,
  setCertificateStatus,
  setVerificationEnabled,
} from "@/lib/cms/certificates";
import type { CollectionOutcome } from "@/lib/cms/collections";

/**
 * Certificate Server Actions: create (draft), edit drafts, issue, revoke, note, delete drafts and
 * the verification switch. Each re-checks the admin session; the service validates again and the
 * database enforces the lifecycle.
 */

export type { CollectionOutcome };

const text = (value: unknown) => (typeof value === "string" ? value : "");
const INVALID: CollectionOutcome = {
  ok: false,
  reason: "invalid",
  error: "This request is not valid.",
};
const values = (input: Record<string, unknown> | undefined) => ({
  participantName: text(input?.participantName),
  certificateType: text(input?.certificateType),
  eventSlug: text(input?.eventSlug),
  issueDate: text(input?.issueDate),
  note: text(input?.note),
  sourceKind: text(input?.sourceKind),
  sourceReference: text(input?.sourceReference),
  sourceDate: text(input?.sourceDate),
});

export async function createCertificateAction(
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return createCertificate(values(input));
}

export async function saveCertificateAction(
  id: unknown,
  version: unknown,
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return saveCertificate(text(id), text(version), values(input));
}

export async function saveCertificateNoteAction(
  id: unknown,
  version: unknown,
  note: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return saveCertificateNote(text(id), text(version), text(note));
}

export async function setCertificateStatusAction(
  id: unknown,
  version: unknown,
  status: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (status !== "issued" && status !== "revoked") return INVALID;
  return setCertificateStatus(text(id), text(version), status);
}

export async function deleteCertificateAction(
  id: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return deleteCertificate(text(id), text(version));
}

export async function setVerificationEnabledAction(
  enabled: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof enabled !== "boolean") return INVALID;
  return setVerificationEnabled(enabled, text(version));
}
