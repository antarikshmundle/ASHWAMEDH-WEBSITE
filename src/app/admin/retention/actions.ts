"use server";

import { requireAdmin } from "@/lib/admin/auth";
import { purgePolicy, retentionPolicy } from "@/lib/cms/retention";
import type { PurgeOutcome } from "@/lib/retention-report";
import { cmsAdminClient } from "@/lib/cms/server";

/**
 * Manual retention purge (Phase 0). Admin session required; an explicit confirmation value; the
 * policy id is checked against the registry (the browser cannot name anything else to delete).
 * One click runs at most PURGE_MAX_BATCHES bounded batches.
 */

export interface PurgeActionState {
  status: "idle" | "done" | "not-confirmed" | "unknown-policy" | "error";
  outcome?: PurgeOutcome;
  nonce: number;
}

export async function purgeRetentionAction(
  previous: PurgeActionState,
  formData: FormData,
): Promise<PurgeActionState> {
  await requireAdmin();
  const nonce = (previous?.nonce ?? 0) + 1;
  if (formData.get("confirm") !== "purge-expired") return { status: "not-confirmed", nonce };
  const policy = retentionPolicy(String(formData.get("policy") ?? ""));
  if (!policy) return { status: "unknown-policy", nonce };
  try {
    const { client } = cmsAdminClient();
    const outcome = await purgePolicy(policy, client);
    if (outcome.error) console.error(`[cms] retention purge "${policy.id}": ${outcome.error}`);
    return { status: "done", outcome, nonce };
  } catch (error) {
    console.error(`[cms] retention purge failed: ${(error as Error).message}`);
    return { status: "error", nonce };
  }
}
