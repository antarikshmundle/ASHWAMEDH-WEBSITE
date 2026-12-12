"use server";

import { requireAdmin } from "@/lib/admin/auth";
import type { CollectionOutcome } from "@/lib/cms/collections";
import {
  deleteFeedback,
  moderateFeedback,
  setFeedbackAccepting,
  setFeedbackPublished,
} from "@/lib/cms/feedback";

/**
 * Feedback Server Actions: moderation (status, note), publish / unpublish, delete and the
 * "accepting feedback" switch. Each re-checks the admin session; the service validates again.
 */

export type { CollectionOutcome };

const text = (value: unknown) => (typeof value === "string" ? value : "");
const INVALID: CollectionOutcome = {
  ok: false,
  reason: "invalid",
  error: "This request is not valid.",
};

export async function moderateFeedbackAction(
  id: unknown,
  version: unknown,
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return moderateFeedback(text(id), text(version), {
    status: text(input?.status),
    note: text(input?.note),
  });
}

export async function setFeedbackPublishedAction(
  id: unknown,
  version: unknown,
  published: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof published !== "boolean") return INVALID;
  return setFeedbackPublished(text(id), text(version), published);
}

export async function deleteFeedbackAction(
  id: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return deleteFeedback(text(id), text(version));
}

export async function setFeedbackAcceptingAction(
  accepting: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof accepting !== "boolean") return INVALID;
  return setFeedbackAccepting(accepting, text(version));
}
