"use server";

import { requireAdmin } from "@/lib/admin/auth";
import type { CollectionOutcome } from "@/lib/cms/collections";
import {
  createEntrant,
  createResult,
  deleteEntrant,
  deleteResult,
  saveEntrant,
  saveResult,
  setEntrantPublished,
  setLeaderboardVisible,
  setResultPublished,
} from "@/lib/cms/leaderboard";

/**
 * Leaderboard Server Actions: participants / teams, their event results, publication and the
 * page's visibility. Each re-checks the admin session; the service validates everything again.
 */

export type { CollectionOutcome };

const text = (value: unknown) => (typeof value === "string" ? value : "");
const INVALID: CollectionOutcome = {
  ok: false,
  reason: "invalid",
  error: "This request is not valid.",
};
const entrant = (input: Record<string, unknown> | undefined) => ({
  entrantType: text(input?.entrantType),
  name: text(input?.name),
  affiliation: text(input?.affiliation),
  status: text(input?.status),
});
const result = (input: Record<string, unknown> | undefined) => ({
  entrantId: text(input?.entrantId),
  eventSlug: text(input?.eventSlug),
  points: text(input?.points),
  note: text(input?.note),
  status: text(input?.status),
  sourceKind: text(input?.sourceKind),
  sourceReference: text(input?.sourceReference),
  sourceDate: text(input?.sourceDate),
});

export async function createEntrantAction(
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return createEntrant(entrant(input));
}

export async function saveEntrantAction(
  id: unknown,
  version: unknown,
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return saveEntrant(text(id), text(version), entrant(input));
}

export async function setEntrantPublishedAction(
  id: unknown,
  version: unknown,
  published: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof published !== "boolean") return INVALID;
  return setEntrantPublished(text(id), text(version), published);
}

export async function deleteEntrantAction(
  id: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return deleteEntrant(text(id), text(version));
}

export async function createResultAction(
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return createResult(result(input));
}

export async function saveResultAction(
  id: unknown,
  version: unknown,
  input: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return saveResult(text(id), text(version), result(input));
}

export async function setResultPublishedAction(
  id: unknown,
  version: unknown,
  published: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof published !== "boolean") return INVALID;
  return setResultPublished(text(id), text(version), published);
}

export async function deleteResultAction(
  id: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  return deleteResult(text(id), text(version));
}

export async function setLeaderboardVisibleAction(
  visible: unknown,
  version: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof visible !== "boolean") return INVALID;
  return setLeaderboardVisible(visible, text(version));
}
