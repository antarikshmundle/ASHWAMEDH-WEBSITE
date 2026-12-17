import {
  isAuthorityTier,
  isProfileType,
  type AuthorityTier,
  type ProfileType,
} from "@/lib/team-directory";
import { galleryDefaultCaption } from "@/data/festival";
import { isPastOrToday, type FieldErrors } from "./event-form";

/**
 * Gallery items and team members (Phase 10.6): validation and payloads. Pure — no I/O. Every
 * item needs its official source; the database repeats these rules. Nothing is invented: empty
 * required fields are errors, never defaults — except the gallery caption, whose owner-approved
 * default is `galleryDefaultCaption`.
 */

export const COLLECTION_LIMITS = {
  caption: 200,
  alt: 300,
  name: 120,
  role: 120,
  group: 80,
  description: 300,
  reference: 200,
  photoAuthorization: 200,
} as const;
export const STATUSES = ["draft", "published"] as const;
export type ItemStatus = (typeof STATUSES)[number];
const SOURCE_KINDS = ["official-pdf", "official-form", "owner-confirmed"] as const;

export interface SourceValues {
  sourceKind: string;
  sourceReference: string;
  sourceDate: string;
}
export interface SourcePayload {
  source_kind: (typeof SOURCE_KINDS)[number];
  source_reference: string;
  source_date: string;
}

export const clean = (value: unknown) =>
  typeof value === "string" ? value.normalize("NFC").replace(/\s+/g, " ").trim() : "";

export function required(
  errors: FieldErrors,
  key: string,
  value: unknown,
  max: number,
  label: string,
) {
  const v = clean(value);
  if (!v) errors[key] = `Enter the ${label}.`;
  else if (v.length > max) errors[key] = `At most ${max} characters.`;
  return v;
}

/** The official source of an item (shared with the sponsors form). */
export function source(errors: FieldErrors, values: SourceValues, today: Date): SourcePayload {
  const kind = clean(values.sourceKind);
  if (!(SOURCE_KINDS as readonly string[]).includes(kind))
    errors.sourceKind = "Choose where the official information came from.";
  const reference = required(
    errors,
    "sourceReference",
    values.sourceReference,
    COLLECTION_LIMITS.reference,
    "source (file name, form title, or who confirmed it)",
  );
  const date = clean(values.sourceDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)))
    errors.sourceDate = "Enter the date the information was received.";
  else if (!isPastOrToday(date, today)) errors.sourceDate = "The date cannot be in the future.";
  return {
    source_kind: kind as SourcePayload["source_kind"],
    source_reference: reference,
    source_date: date,
  };
}

const status = (errors: FieldErrors, value: unknown): ItemStatus => {
  const v = clean(value) || "draft";
  if (!(STATUSES as readonly string[]).includes(v)) errors.status = "Choose Draft or Published.";
  return v as ItemStatus;
};

export type Result<T> = { ok: true; payload: T } | { ok: false; errors: FieldErrors };
export const result = <T>(errors: FieldErrors, payload: T): Result<T> =>
  Object.keys(errors).length ? { ok: false, errors } : { ok: true, payload };

/** Alt text: optional (empty = decorative, the caption describes the image), ≤ 300. */
function alt(errors: FieldErrors, value: unknown): string | null {
  const v = clean(value);
  if (v.length > COLLECTION_LIMITS.alt)
    errors.altText = `At most ${COLLECTION_LIMITS.alt} characters.`;
  return v || null;
}

export interface GalleryValues extends SourceValues {
  caption: string;
  altText: string;
  status?: string;
}
export type GalleryPayload = SourcePayload & {
  caption: string;
  status: ItemStatus;
  alt_text: string | null;
};

/**
 * A gallery item. The caption is optional: empty = `galleryDefaultCaption` (owner decision
 * 2026-12-17). A typed caption states what and when — for a previous edition, the edition / year
 * (OD 10.6-3); that is checked by the admin against the official source, not guessed here.
 */
export function validateGalleryItem(
  values: GalleryValues,
  today = new Date(),
): Result<GalleryPayload> {
  const errors: FieldErrors = {};
  const caption = clean(values.caption) || galleryDefaultCaption;
  if (caption.length > COLLECTION_LIMITS.caption)
    errors.caption = `At most ${COLLECTION_LIMITS.caption} characters.`;
  return result(errors, {
    caption,
    alt_text: alt(errors, values.altText),
    status: status(errors, values.status),
    ...source(errors, values, today),
  });
}

export interface TeamValues extends SourceValues {
  /** "authority" (Higher Authorities) or "team" (Ashwamedh Team). Required. */
  profileType: string;
  /** Authorities only: their place in the hierarchy. Ignored for team profiles. */
  authorityTier?: string;
  name: string;
  /** Designation (authorities) or designation / responsibility (team). */
  role: string;
  /** Department / institution (authorities) or team / department category (team). */
  groupLabel: string;
  description?: string;
  /** Draft = disabled (never shown); Published = enabled. */
  status?: string;
}
export type TeamPayload = SourcePayload & {
  profile_type: ProfileType;
  authority_tier: AuthorityTier | null;
  name: string;
  role: string;
  group_label: string;
  description: string | null;
  status: ItemStatus;
};

/**
 * One directory profile. The photo is not part of it: it is uploaded and authorized separately
 * (src/lib/cms/media-admin.ts). Nothing is defaulted: an empty required field is an error.
 */
export function validateTeamMember(values: TeamValues, today = new Date()): Result<TeamPayload> {
  const errors: FieldErrors = {};
  const type = clean(values.profileType);
  if (!isProfileType(type)) errors.profileType = "Choose Higher Authority or Ashwamedh Team.";
  const tier = clean(values.authorityTier);
  let authority_tier: AuthorityTier | null = null;
  if (type === "authority") {
    if (isAuthorityTier(tier)) authority_tier = tier;
    else errors.authorityTier = "Choose the authority's position in the hierarchy.";
  }
  const description = clean(values.description);
  if (description.length > COLLECTION_LIMITS.description)
    errors.description = `At most ${COLLECTION_LIMITS.description} characters.`;
  return result(errors, {
    profile_type: type as ProfileType,
    authority_tier,
    name: required(errors, "name", values.name, COLLECTION_LIMITS.name, "name"),
    role: required(errors, "role", values.role, COLLECTION_LIMITS.role, "designation"),
    group_label: required(
      errors,
      "groupLabel",
      values.groupLabel,
      COLLECTION_LIMITS.group,
      type === "authority" ? "department or institution" : "team or department category",
    ),
    description: description || null,
    status: status(errors, values.status),
    ...source(errors, values, today),
  });
}

/**
 * The official authorization for a profile photo (who approved its publication, and where that is
 * recorded). Required for every photo; trimmed, single-spaced, ≤ 200 characters.
 */
export function photoAuthorization(value: unknown): Result<string> {
  const v = clean(value);
  if (!v)
    return {
      ok: false,
      errors: { photoAuthorization: "Enter who officially authorized publishing this photo." },
    };
  if (v.length > COLLECTION_LIMITS.photoAuthorization)
    return {
      ok: false,
      errors: { photoAuthorization: `At most ${COLLECTION_LIMITS.photoAuthorization} characters.` },
    };
  return { ok: true, payload: v };
}

/** Form fields as strings (FormData → values). */
export const formValues = (data: FormData, names: readonly string[]) =>
  Object.fromEntries(
    names.map((n) => [n, typeof data.get(n) === "string" ? (data.get(n) as string) : ""]),
  );
