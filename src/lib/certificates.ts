/**
 * Digital certificates (Feature 7): types, statuses and certificate IDs. Pure — no I/O; safe for
 * client components. The database repeats the rules (supabase/migrations/20261216120000_cms_certificates.sql).
 *
 * A certificate ID is "ASH-" + 4 groups of 4 Crockford base32 characters: 80 random bits from the
 * platform's cryptographic generator. IDs are never sequential or derived from the record, so they
 * cannot be guessed or enumerated; public verification is rate-limited on top.
 */

export const CERTIFICATE_TYPES = [
  { value: "participation", label: "Participation", needsEvent: true },
  { value: "first-place", label: "1st place", needsEvent: true },
  { value: "second-place", label: "2nd place", needsEvent: true },
  { value: "third-place", label: "3rd place", needsEvent: true },
  { value: "special-mention", label: "Special mention", needsEvent: true },
  { value: "volunteer", label: "Volunteer", needsEvent: false },
  { value: "organising-committee", label: "Organising committee", needsEvent: false },
] as const;
export type CertificateType = (typeof CERTIFICATE_TYPES)[number]["value"];
export const isCertificateType = (value: unknown): value is CertificateType =>
  CERTIFICATE_TYPES.some((t) => t.value === value);
export const certificateTypeLabel = (value: string) =>
  CERTIFICATE_TYPES.find((t) => t.value === value)?.label ?? value;
export const typeNeedsEvent = (value: string) =>
  CERTIFICATE_TYPES.find((t) => t.value === value)?.needsEvent ?? true;

export const CERTIFICATE_STATUSES = [
  { value: "draft", label: "Draft — not verifiable" },
  { value: "issued", label: "Issued" },
  { value: "revoked", label: "Revoked" },
] as const;
export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number]["value"];
export const certificateStatusLabel = (value: string) =>
  CERTIFICATE_STATUSES.find((s) => s.value === value)?.label ?? value;

export const CERTIFICATE_LIMITS = { name: 120, note: 500 } as const;

/* ---------- IDs ---------- */

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const CERTIFICATE_CODE_PATTERN = /^ASH(-[0-9A-HJKMNP-TV-Z]{4}){4}$/;
/** The longest input the verification form accepts before normalising (anything longer is invalid). */
export const CODE_INPUT_MAX = 40;

/** A new random ID, e.g. "ASH-7K2M-9QXA-3DFG-H8RT". */
export function newCertificateCode(
  random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b),
): string {
  // 16 characters × 5 bits; each byte's low 5 bits are uniform (256 is a multiple of 32).
  const chars = Array.from(random(new Uint8Array(16)), (b) => ALPHABET[b & 31]).join("");
  return `ASH-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12)}`;
}

/**
 * A typed or scanned ID in its canonical form, or null. Forgiving about what people actually type:
 * case, spaces and hyphens anywhere, and the look-alikes O → 0, I / L → 1 (Crockford decoding).
 */
export function normalizeCertificateCode(input: unknown): string | null {
  if (typeof input !== "string" || input.length > CODE_INPUT_MAX) return null;
  const compact = input
    .toUpperCase()
    .replace(/[\s-]+/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (!/^ASH[0-9A-HJKMNP-TV-Z]{16}$/.test(compact)) return null;
  const c = compact.slice(3);
  return `ASH-${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 12)}-${c.slice(12)}`;
}

/** The public verification path for an ID (used in the admin and for QR codes / printed links). */
export const verificationPath = (code: string) =>
  `/verify-certificate?code=${encodeURIComponent(code)}`;

/* ---------- public verification result ---------- */

/**
 * What public verification may reveal — the minimum to confirm authenticity. Never the record id,
 * note, source, status history or anything about drafts (a draft is indistinguishable from an
 * unknown ID).
 */
export type VerificationResult =
  | {
      kind: "valid";
      code: string;
      name: string;
      type: string;
      event: string | null;
      issueDate: string;
    }
  | { kind: "revoked"; code: string }
  | { kind: "not-found" }
  | { kind: "invalid-format" }
  | { kind: "rate-limited" }
  | { kind: "unavailable" };
