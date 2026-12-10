"use server";

import { headers } from "next/headers";
import { submitFeedback } from "@/lib/cms/feedback";
import type { FeedbackOutcome } from "@/lib/feedback";

/**
 * Public feedback submission. Reachable by anyone (as every Server Action is), so it trusts
 * nothing: submitFeedback checks the security prerequisites, validates every field, runs the
 * public-write guard (honeypot, size, consent, Turnstile, rate limit) and the administrator's
 * switch before anything is written.
 */
export async function submitFeedbackAction(
  _previous: FeedbackOutcome | null,
  data: FormData,
): Promise<FeedbackOutcome> {
  if (!(data instanceof FormData)) return { ok: false, error: "This request is not valid." };
  return submitFeedback(data, await headers());
}
