/**
 * Emergency Contacts: contact types, categories, phone rules, safe tel: links and the display
 * order. Pure (no I/O) and outside src/lib/cms, so client components, the server and tests share
 * one definition. The database repeats the allowed values
 * (supabase/migrations/20261212120000_cms_emergency_contacts.sql).
 */

export const CONTACT_TYPES = ["national", "festival"] as const;
export type ContactType = (typeof CONTACT_TYPES)[number];

export const CONTACT_TYPE_LABELS: Record<ContactType, string> = {
  national: "National Emergency Helplines",
  festival: "Festival Emergency Contacts",
};

/** Categories per type, in display order. */
export const CATEGORIES = {
  festival: [
    { value: "organising-committee", label: "Organising Committee" },
    { value: "security", label: "Security" },
    { value: "medical", label: "Medical / First Aid" },
    { value: "help-desk", label: "Help Desk" },
    { value: "venue", label: "Venue Emergency Contact" },
    { value: "other", label: "Other" },
  ],
  national: [
    { value: "emergency-response", label: "National Emergency Response" },
    { value: "police", label: "Police" },
    { value: "fire", label: "Fire" },
    { value: "ambulance", label: "Ambulance" },
    { value: "other", label: "Other verified helplines" },
  ],
} as const satisfies Record<ContactType, readonly { value: string; label: string }[]>;

export const isContactType = (value: unknown): value is ContactType =>
  (CONTACT_TYPES as readonly unknown[]).includes(value);

export const isCategoryFor = (type: ContactType, category: unknown): boolean =>
  CATEGORIES[type].some((c) => c.value === category);

export const categoryLabel = (type: ContactType, category: string): string =>
  CATEGORIES[type].find((c) => c.value === category)?.label ?? "Other";

const categoryRank = (type: ContactType, category: string) => {
  const i = CATEGORIES[type].findIndex((c) => c.value === category);
  return i === -1 ? CATEGORIES[type].length : i;
};

/** Phone as displayed: optional +, digits, spaces, hyphens, parentheses (as the database). */
const PHONE_SHAPE = /^\+?[0-9(][0-9 ()-]*[0-9]$/;
export const PHONE_MAX = 30;

/**
 * Checks and tidies a phone number: single spaces, trimmed; 3 to 15 digits (short codes such as
 * 112 included); a leading + needs at least 8 digits. Nothing is added or guessed (no country code).
 */
export function normalizePhone(
  value: unknown,
): { ok: true; phone: string } | { ok: false; error: string } {
  const phone = typeof value === "string" ? value.normalize("NFC").replace(/\s+/g, " ").trim() : "";
  if (!phone) return { ok: false, error: "Enter the phone number." };
  if (phone.length > PHONE_MAX || !PHONE_SHAPE.test(phone))
    return {
      ok: false,
      error: "Use digits only, with an optional leading +, spaces, hyphens or brackets.",
    };
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 3 || digits.length > 15)
    return { ok: false, error: "A phone number has 3 to 15 digits." };
  if (phone.startsWith("+") && digits.length < 8)
    return { ok: false, error: "An international number (+…) needs the full number." };
  return { ok: true, phone };
}

/**
 * The tel: link for a stored phone number, built from its digits only (and a leading +), or
 * `null` when the value is not a valid number — then no call button is shown.
 */
export function emergencyTelHref(value: string | null | undefined): string | null {
  const checked = normalizePhone(value);
  if (!checked.ok) return null;
  const digits = checked.phone.replace(/\D/g, "");
  return `tel:${checked.phone.startsWith("+") ? "+" : ""}${digits}`;
}

export interface OrderedContact {
  contactType: string;
  category: string;
  sortOrder: number;
}

/** Within one type: by category (fixed order above), then the admin's order. Stable. */
export function contactOrder<T extends OrderedContact>(contacts: readonly T[]): T[] {
  const typeRank = (t: string) => (t === "national" ? 0 : t === "festival" ? 1 : 2);
  const rank = (c: T) =>
    isContactType(c.contactType)
      ? categoryRank(c.contactType, c.category)
      : Number.MAX_SAFE_INTEGER;
  return contacts
    .map((c, i) => ({ c, i }))
    .sort(
      (a, b) =>
        typeRank(a.c.contactType) - typeRank(b.c.contactType) ||
        rank(a.c) - rank(b.c) ||
        a.c.sortOrder - b.c.sortOrder ||
        a.i - b.i,
    )
    .map(({ c }) => c);
}
