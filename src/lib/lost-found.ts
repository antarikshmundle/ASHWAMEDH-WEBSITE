import { normalizePhone } from "@/lib/emergency";
import { cleanMultiline, type Checked, type FieldErrors } from "@/lib/help-desk";

/**
 * Lost & Found (Feature 8): types, categories, statuses, validation and the public filters. Pure —
 * no I/O, no CMS imports (the public forms use it). The database repeats every rule
 * (supabase/migrations/20261217120000_cms_lost_found.sql).
 *
 * Privacy model: what a reporter or claimant types is PRIVATE (admin only). The public listing shows
 * only what an administrator wrote when approving a report — a public title, an approximate location
 * and an optional safe description — plus the type, category, date and status. Text an administrator
 * publishes is checked for links, e-mail addresses and long numbers (phone / ID numbers).
 */

export const REPORT_TYPES = [
  { value: "lost", label: "Lost" },
  { value: "found", label: "Found" },
] as const;
export type ReportType = (typeof REPORT_TYPES)[number]["value"];

/** A working list for the owner to confirm (LF-13). */
export const LOST_FOUND_CATEGORIES = [
  { value: "phones-electronics", label: "Phones and electronics" },
  { value: "bags-wallets", label: "Bags and wallets" },
  { value: "id-documents", label: "ID cards and documents" },
  { value: "keys", label: "Keys" },
  { value: "clothing", label: "Clothing" },
  { value: "jewellery-watches", label: "Jewellery and watches" },
  { value: "books-stationery", label: "Books, bottles and stationery" },
  { value: "other", label: "Something else" },
] as const;
export type LostFoundCategory = (typeof LOST_FOUND_CATEGORIES)[number]["value"];

export const ITEM_STATUSES = [
  { value: "open", label: "Open" },
  { value: "claimed", label: "Claimed" },
  { value: "returned", label: "Returned" },
] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number]["value"];

export const MODERATION_STATES = [
  { value: "pending", label: "Awaiting review" },
  { value: "approved", label: "Approved — listed publicly" },
  { value: "rejected", label: "Rejected — not listed" },
] as const;
export type Moderation = (typeof MODERATION_STATES)[number]["value"];

export const CLAIM_STATUSES = [
  { value: "new", label: "New" },
  { value: "verified", label: "Verified" },
  { value: "rejected", label: "Rejected" },
  { value: "handed-over", label: "Handed over" },
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number]["value"];

/** The claim lifecycle (the database enforces the same). Same → same is always allowed. */
export const CLAIM_TRANSITIONS: Record<ClaimStatus, readonly ClaimStatus[]> = {
  new: ["verified", "rejected"],
  verified: ["handed-over", "rejected"],
  rejected: ["new"],
  "handed-over": [],
};

export const LOST_FOUND_LIMITS = {
  title: 80,
  titleMin: 3,
  location: 120,
  locationMin: 2,
  description: 1000,
  descriptionMin: 10,
  publicDescription: 500,
  name: 100,
  email: 254,
  message: 1000,
  messageMin: 10,
  note: 1000,
  query: 80,
  /** A report may describe something up to a year ago (the festival itself is far shorter). */
  maxAgeDays: 365,
} as const;

const find = <T extends { value: string; label: string }>(list: readonly T[], value: unknown) =>
  list.find((c) => c.value === value);
export const isReportType = (v: unknown): v is ReportType => !!find(REPORT_TYPES, v);
export const isLostFoundCategory = (v: unknown): v is LostFoundCategory =>
  !!find(LOST_FOUND_CATEGORIES, v);
export const isItemStatus = (v: unknown): v is ItemStatus => !!find(ITEM_STATUSES, v);
export const isClaimStatus = (v: unknown): v is ClaimStatus => !!find(CLAIM_STATUSES, v);
export const isModeration = (v: unknown): v is Moderation => !!find(MODERATION_STATES, v);
export const reportTypeLabel = (v: string) => find(REPORT_TYPES, v)?.label ?? v;
export const lostFoundCategoryLabel = (v: string) => find(LOST_FOUND_CATEGORIES, v)?.label ?? v;
export const itemStatusLabel = (v: string) => find(ITEM_STATUSES, v)?.label ?? v;
export const claimStatusLabel = (v: string) => find(CLAIM_STATUSES, v)?.label ?? v;
export const moderationLabel = (v: string) => find(MODERATION_STATES, v)?.label ?? v;

/** Single-line text: NFC, no control characters, single spaces, trimmed. */
export const cleanLine = (value: unknown) =>
  typeof value === "string"
    ? value
        .normalize("NFC")
        .replace(/\p{Cc}/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
    : "";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isItemId = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);

/** Spam: public submissions may not contain links. */
const LINK = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|in|io|xyz|ru|info|biz|top|link)\b/i;
const EMAIL_IN_TEXT = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
/** E-mail addresses are not links (their domain would otherwise look like one). */
export const containsLink = (text: string) => LINK.test(text.replace(EMAIL_IN_TEXT, " "));

/**
 * Personal information an administrator must not publish: e-mail addresses and runs of 7 or more
 * digits (phone, roll, ID or card numbers — spaces and hyphens inside the run included).
 */
export function personalInfoIn(text: string): string | null {
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(text)) return "an e-mail address";
  if (/(?:\d[\s-]?){7,}/.test(text)) return "a phone, ID or card number";
  if (containsLink(text)) return "a link";
  return null;
}

/** yyyy-mm-dd, a real date, not after today (one day of slack for IST) and at most a year ago. */
export function checkItemDate(value: string, today: Date): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = match ? new Date(`${value}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    return "Enter the date (approximate is fine).";
  const day = 24 * 60 * 60 * 1000;
  if (date.getTime() > today.getTime() + day) return "The date cannot be in the future.";
  if (date.getTime() < today.getTime() - LOST_FOUND_LIMITS.maxAgeDays * day)
    return "The date must be within the last year.";
  return null;
}

function text(
  errors: FieldErrors,
  key: string,
  value: string,
  min: number,
  max: number,
  what: string,
): string {
  if (value.length < min)
    errors[key] = min <= 1 ? `Enter ${what}.` : `Enter ${what} (at least ${min} characters).`;
  else if (value.length > max) errors[key] = `At most ${max} characters.`;
  else if (containsLink(value)) errors[key] = "Please do not include links.";
  return value;
}

function contact(errors: FieldErrors, email: unknown, phone: unknown) {
  const emailText = cleanLine(email);
  const phoneText = cleanLine(phone);
  let contactEmail: string | null = null;
  let contactPhone: string | null = null;
  if (emailText) {
    if (emailText.length > LOST_FOUND_LIMITS.email || !EMAIL.test(emailText))
      errors.email = "Enter a valid e-mail address, for example name@example.com.";
    else contactEmail = emailText;
  }
  if (phoneText) {
    const checked = normalizePhone(phoneText);
    if (!checked.ok) errors.phone = checked.error;
    else contactPhone = checked.phone;
  }
  if (!emailText && !phoneText)
    errors.contact =
      "Enter an e-mail address or a phone number so that the organisers can reach you.";
  return { contact_email: contactEmail, contact_phone: contactPhone };
}

/* ---------- public report ---------- */

export interface ReportPayload {
  report_type: ReportType;
  category: LostFoundCategory;
  item_date: string;
  title: string;
  location: string;
  description: string;
  reporter_name: string;
  contact_email: string | null;
  contact_phone: string | null;
}

export function validateReport(
  values: Record<string, unknown>,
  today: Date = new Date(),
): Checked<ReportPayload> {
  const errors: FieldErrors = {};
  const L = LOST_FOUND_LIMITS;
  const type = cleanLine(values.reportType);
  if (!isReportType(type)) errors.reportType = "Choose whether you lost or found the item.";
  const category = cleanLine(values.category);
  if (!isLostFoundCategory(category)) errors.category = "Choose a category.";
  const date = cleanLine(values.itemDate);
  const dateError = checkItemDate(date, today);
  if (dateError) errors.itemDate = dateError;
  const title = text(
    errors,
    "title",
    cleanLine(values.title),
    L.titleMin,
    L.title,
    "what the item is",
  );
  const location = text(
    errors,
    "location",
    cleanLine(values.location),
    L.locationMin,
    L.location,
    "where it was lost or found",
  );
  const description = text(
    errors,
    "description",
    cleanMultiline(values.description),
    L.descriptionMin,
    L.description,
    "a description",
  );
  const name = text(errors, "name", cleanLine(values.name), 1, L.name, "your name");
  const reach = contact(errors, values.email, values.phone);
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    payload: {
      report_type: type as ReportType,
      category: category as LostFoundCategory,
      item_date: date,
      title,
      location,
      description,
      reporter_name: name,
      ...reach,
    },
  };
}

/* ---------- public claim ---------- */

export interface ClaimPayload {
  item_id: string;
  claimant_name: string;
  contact_email: string | null;
  contact_phone: string | null;
  message: string;
}

export function validateClaim(values: Record<string, unknown>): Checked<ClaimPayload> {
  const errors: FieldErrors = {};
  const L = LOST_FOUND_LIMITS;
  const itemId = cleanLine(values.itemId);
  if (!isItemId(itemId)) errors.itemId = "This item is not available.";
  const name = text(errors, "name", cleanLine(values.name), 1, L.name, "your name");
  const reach = contact(errors, values.email, values.phone);
  const message = text(
    errors,
    "message",
    cleanMultiline(values.message),
    L.messageMin,
    L.message,
    "the details",
  );
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, payload: { item_id: itemId, claimant_name: name, message, ...reach } };
}

/* ---------- admin ---------- */

export interface ApprovalPayload {
  public_title: string;
  public_location: string;
  public_description: string | null;
  category: LostFoundCategory;
  item_date: string;
}

/** The public listing text an administrator approves. Checked for personal information. */
export function validateApproval(
  values: Record<string, unknown>,
  today: Date = new Date(),
): Checked<ApprovalPayload> {
  const errors: FieldErrors = {};
  const L = LOST_FOUND_LIMITS;
  const pii = (key: string, value: string) => {
    const found = errors[key] ? null : personalInfoIn(value);
    if (found) errors[key] = `Remove ${found} — the listing is public.`;
    return value;
  };
  const title = pii(
    "publicTitle",
    text(
      errors,
      "publicTitle",
      cleanLine(values.publicTitle),
      L.titleMin,
      L.title,
      "a public title",
    ),
  );
  const location = pii(
    "publicLocation",
    text(
      errors,
      "publicLocation",
      cleanLine(values.publicLocation),
      L.locationMin,
      L.location,
      "an approximate location",
    ),
  );
  const descriptionText = cleanMultiline(values.publicDescription);
  if (descriptionText.length > L.publicDescription)
    errors.publicDescription = `At most ${L.publicDescription} characters.`;
  else pii("publicDescription", descriptionText);
  const category = cleanLine(values.category);
  if (!isLostFoundCategory(category)) errors.category = "Choose a category.";
  const date = cleanLine(values.itemDate);
  const dateError = checkItemDate(date, today);
  if (dateError) errors.itemDate = dateError;
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    payload: {
      public_title: title,
      public_location: location,
      public_description: descriptionText || null,
      category: category as LostFoundCategory,
      item_date: date,
    },
  };
}

export function validateNote(value: unknown): Checked<{ admin_note: string | null }> {
  const note = cleanMultiline(value);
  if (note.length > LOST_FOUND_LIMITS.note)
    return { ok: false, errors: { note: `At most ${LOST_FOUND_LIMITS.note} characters.` } };
  return { ok: true, payload: { admin_note: note || null } };
}

/* ---------- references ---------- */

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const ITEM_REFERENCE_PATTERN = /^LF-[0-9A-HJKMNP-TV-Z]{8}$/;
export const CLAIM_REFERENCE_PATTERN = /^LC-[0-9A-HJKMNP-TV-Z]{8}$/;

/** "LF-7K2M9QXA" (report) or "LC-…" (claim): 40 random bits; the database enforces uniqueness. */
export function newLostFoundReference(
  prefix: "LF" | "LC",
  random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b),
): string {
  const bytes = random(new Uint8Array(8));
  return `${prefix}-${Array.from(bytes, (b) => ALPHABET[b & 31]).join("")}`;
}

/* ---------- public listing ---------- */

/** One item as the public sees it — nothing else exists on the public side. */
export interface PublicLostFoundItem {
  id: string;
  type: ReportType;
  category: LostFoundCategory;
  title: string;
  location: string;
  description: string | null;
  date: string;
  status: ItemStatus;
}

export interface ListingFilters {
  q: string;
  type: ReportType | "";
  category: LostFoundCategory | "";
  status: ItemStatus | "";
}

const param = (value: unknown) =>
  typeof value === "string" ? value : Array.isArray(value) ? String(value[0] ?? "") : "";

/** Search parameters → filters. Unknown values are ignored; the query is bounded. */
export function parseListingFilters(params: Record<string, unknown>): ListingFilters {
  const type = cleanLine(param(params.type));
  const category = cleanLine(param(params.category));
  const status = cleanLine(param(params.status));
  return {
    q: cleanLine(param(params.q)).slice(0, LOST_FOUND_LIMITS.query),
    type: isReportType(type) ? type : "",
    category: isLostFoundCategory(category) ? category : "",
    status: isItemStatus(status) ? status : "",
  };
}

const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** Filters the PUBLIC items only (title, location, description, category label). */
export function filterListing(
  items: readonly PublicLostFoundItem[],
  filters: ListingFilters,
): PublicLostFoundItem[] {
  const words = fold(filters.q).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (filters.type && item.type !== filters.type) return false;
    if (filters.category && item.category !== filters.category) return false;
    if (filters.status && item.status !== filters.status) return false;
    if (!words.length) return true;
    const haystack = fold(
      [
        item.title,
        item.location,
        item.description ?? "",
        lostFoundCategoryLabel(item.category),
      ].join(" "),
    );
    return words.every((w) => haystack.includes(w));
  });
}

/** What a public submission returns: only the reference on success, never the submitted data. */
export type LostFoundOutcome =
  { ok: true; reference: string } | { ok: false; error: string; errors?: FieldErrors };
