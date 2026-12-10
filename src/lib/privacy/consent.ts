import type { PrivacyNotice } from "@/data/privacy";

/**
 * Consent for public form submissions (Phase 0). The checkbox is unticked by default; the form
 * also sends the notice version it showed. Consent is valid only for the CURRENT approved notice.
 * With no approved notice (privacyNotice = null) no consent is possible at all.
 */

export const CONSENT_FIELD = "privacyConsent";
export const CONSENT_VERSION_FIELD = "privacyConsentVersion";

export interface ConsentRecord {
  consent_version: string;
  consented_at: string;
}

export type ConsentResult =
  | { ok: true; record: ConsentRecord }
  | { ok: false; reason: "no-notice" | "not-given" | "outdated" };

export function validateConsent(
  data: FormData,
  notice: PrivacyNotice | null,
  now: Date = new Date(),
): ConsentResult {
  if (!notice) return { ok: false, reason: "no-notice" };
  const ticked = data.get(CONSENT_FIELD);
  if (ticked !== "on" && ticked !== "yes") return { ok: false, reason: "not-given" };
  if (data.get(CONSENT_VERSION_FIELD) !== notice.version) return { ok: false, reason: "outdated" };
  return { ok: true, record: { consent_version: notice.version, consented_at: now.toISOString() } };
}
