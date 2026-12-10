/**
 * Privacy notice for the public forms (Phase 0).
 *
 * NOT APPROVED. The draft for owner and legal review is docs/privacy/privacy-notice-draft.md and is
 * deliberately NOT copied here. While `privacyNotice` is null:
 *   - /privacy says the notice is being finalised,
 *   - no consent can be given (src/lib/privacy/consent.ts), and
 *   - every public write is unavailable (src/lib/security/public-write.ts).
 * Only the owner's approved, legally reviewed text may replace null.
 */

export interface PrivacyNotice {
  /** Changing the version makes earlier consents invalid for new submissions. */
  version: string;
  /** YYYY-MM-DD */
  effectiveDate: string;
  sections: readonly { heading: string; paragraphs: readonly string[] }[];
}

export const privacyNotice: PrivacyNotice | null = null;
