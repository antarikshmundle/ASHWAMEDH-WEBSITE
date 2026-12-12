"use server";

import { headers } from "next/headers";
import { submitHelpRequest, type SubmitOutcome } from "@/lib/cms/help-desk";

/**
 * Public Help Desk submission. Reachable by anyone (as every Server Action is), so it trusts
 * nothing: submitHelpRequest checks the security prerequisites, validates every field, runs the
 * public-write guard (honeypot, size, consent, Turnstile, rate limit) and the administrator's
 * switch before anything is written.
 */
export async function submitHelpRequestAction(
  _previous: SubmitOutcome | null,
  data: FormData,
): Promise<SubmitOutcome> {
  if (!(data instanceof FormData)) return { ok: false, error: "This request is not valid." };
  return submitHelpRequest(data, await headers());
}
