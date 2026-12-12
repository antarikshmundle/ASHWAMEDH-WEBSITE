"use server";

import { requireAdmin } from "@/lib/admin/auth";
import type { CollectionOutcome } from "@/lib/cms/collections";
import { deleteHelpRequest, setHelpDeskAccepting, updateHelpRequest } from "@/lib/cms/help-desk";

/**
 * Help Desk Server Actions: status and reply, delete, and the "accepting requests" switch. Each
 * re-checks the admin session; the service validates everything again.
 */

export type { CollectionOutcome };

const text = (value: unknown) => (typeof value === "string" ? value : "");
const INVALID: CollectionOutcome = {
  ok: false,
  reason: "invalid",
  error: "This request is not valid.",
};

export async function updateHelpRequestAction(
  id: unknown,
  version: unknown,
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return updateHelpRequest(text(id), text(version), {
    status: text(input?.status),
    response: text(input?.response),
  });
}

export async function deleteHelpRequestAction(
  id: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return deleteHelpRequest(text(id), text(version));
}

export async function setHelpDeskAcceptingAction(
  accepting: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof accepting !== "boolean") return INVALID;
  return setHelpDeskAccepting(accepting, text(version));
}
