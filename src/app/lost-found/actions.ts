"use server";

import { headers } from "next/headers";
import { submitLostFoundClaim, submitLostFoundReport } from "@/lib/cms/lost-found";
import type { LostFoundOutcome } from "@/lib/lost-found";

/**
 * Public Lost & Found submissions. Reachable by anyone (as every Server Action is), so they trust
 * nothing: the services check the security prerequisites, validate every field, run the public-write
 * guard (honeypot, size, consent, Turnstile, rate limit) and the administrator's switch before
 * anything is written. Only a reference comes back — never the submitted data.
 */

const INVALID: LostFoundOutcome = { ok: false, error: "This request is not valid." };

export async function submitLostFoundReportAction(
  _previous: LostFoundOutcome | null,
  data: FormData,
): Promise<LostFoundOutcome> {
  if (!(data instanceof FormData)) return INVALID;
  return submitLostFoundReport(data, await headers());
}

export async function submitLostFoundClaimAction(
  _previous: LostFoundOutcome | null,
  data: FormData,
): Promise<LostFoundOutcome> {
  if (!(data instanceof FormData)) return INVALID;
  return submitLostFoundClaim(data, await headers());
}
