import {
  CATEGORY_SLUG,
  SOCIAL_KINDS,
  SOCIAL_LABELS,
  SPONSOR_LIMITS,
  SPONSOR_STATUSES,
  isDisplayStyle,
  sponsorSocialHref,
  sponsorWebsiteHref,
  type DisplayStyle,
  type SocialKind,
  type SponsorStatus,
} from "@/lib/sponsors";
import {
  clean,
  required,
  result,
  source,
  type Result,
  type SourcePayload,
  type SourceValues,
} from "./collection-form";
import type { FieldErrors } from "./event-form";

/**
 * Sponsors & Partners: validation and payloads for categories and sponsors. Pure — no I/O. The
 * database repeats these rules. Nothing is invented: required fields are errors, never defaults.
 * Status, links and the logo are always decided here on the server, never trusted from the form.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function optional(errors: FieldErrors, key: string, value: unknown, max: number): string | null {
  const v = clean(value);
  if (v.length > max) errors[key] = `At most ${max} characters.`;
  return v || null;
}

/* ---------- categories ---------- */

export interface CategoryValues {
  name: string;
  slug: string;
  description: string;
  displayStyle: string;
}
export interface CategoryPayload {
  name: string;
  slug: string;
  description: string | null;
  display_style: DisplayStyle;
}

export function validateSponsorCategory(values: CategoryValues): Result<CategoryPayload> {
  const errors: FieldErrors = {};
  const name = required(errors, "name", values.name, SPONSOR_LIMITS.categoryName, "category name");
  const slug = clean(values.slug).toLowerCase();
  if (!slug) errors.slug = "Enter a slug (lowercase letters, numbers and hyphens).";
  else if (slug.length > SPONSOR_LIMITS.categorySlug)
    errors.slug = `At most ${SPONSOR_LIMITS.categorySlug} characters.`;
  else if (!CATEGORY_SLUG.test(slug))
    errors.slug = "Use lowercase letters and numbers, separated by single hyphens.";
  const style = clean(values.displayStyle);
  if (!isDisplayStyle(style)) errors.displayStyle = "Choose a display style.";
  return result(errors, {
    name,
    slug,
    description: optional(
      errors,
      "description",
      values.description,
      SPONSOR_LIMITS.categoryDescription,
    ),
    display_style: style as DisplayStyle,
  });
}

/* ---------- sponsors ---------- */

export interface SponsorValues extends SourceValues {
  categoryId: string;
  name: string;
  websiteUrl: string;
  instagramUrl: string;
  facebookUrl: string;
  linkedinUrl: string;
  youtubeUrl: string;
  description: string;
  status: string;
  /** Checkbox: "on" / "true" when checked. */
  lightPlate: string;
}
export type SponsorPayload = SourcePayload & {
  category_id: string;
  name: string;
  website_url: string | null;
  instagram_url: string | null;
  facebook_url: string | null;
  linkedin_url: string | null;
  youtube_url: string | null;
  description: string | null;
  status: SponsorStatus;
  light_plate: boolean;
};

const SOCIAL_FIELDS: Record<SocialKind, `${SocialKind}Url`> = {
  instagram: "instagramUrl",
  facebook: "facebookUrl",
  linkedin: "linkedinUrl",
  youtube: "youtubeUrl",
};

/**
 * One sponsor. `hasLogo` is what the database holds (never the form): Published needs a logo —
 * the database checks that too (sponsors_published_needs_logo).
 */
export function validateSponsor(
  values: SponsorValues,
  { hasLogo }: { hasLogo: boolean },
  today = new Date(),
): Result<SponsorPayload> {
  const errors: FieldErrors = {};
  const categoryId = clean(values.categoryId);
  if (!UUID.test(categoryId)) errors.categoryId = "Choose a category.";
  const name = required(errors, "name", values.name, SPONSOR_LIMITS.name, "sponsor name");

  const website = clean(values.websiteUrl);
  const websiteUrl = website ? sponsorWebsiteHref(website) : null;
  if (website && !websiteUrl)
    errors.websiteUrl = "Enter a full https:// address (no spaces, no user name or port).";

  const socials = {} as Record<SocialKind, string | null>;
  for (const kind of SOCIAL_KINDS) {
    const field = SOCIAL_FIELDS[kind];
    const raw = clean(values[field]);
    socials[kind] = raw ? sponsorSocialHref(kind, raw) : null;
    if (raw && !socials[kind])
      errors[field] = `Enter the sponsor's ${SOCIAL_LABELS[kind]} page (https://…${kind}.com/…).`;
  }

  const status = (clean(values.status) || "draft") as SponsorStatus;
  if (!(SPONSOR_STATUSES as readonly string[]).includes(status))
    errors.status = "Choose Draft, Published or Hidden.";
  else if (status === "published" && !hasLogo)
    errors.status = "Upload a logo before publishing this sponsor.";

  const plate = clean(values.lightPlate);
  return result(errors, {
    category_id: categoryId,
    name,
    website_url: websiteUrl,
    instagram_url: socials.instagram,
    facebook_url: socials.facebook,
    linkedin_url: socials.linkedin,
    youtube_url: socials.youtube,
    description: optional(errors, "description", values.description, SPONSOR_LIMITS.description),
    status,
    light_plate: plate === "on" || plate === "true",
    ...source(errors, values, today),
  });
}

export const SPONSOR_FIELDS = [
  "categoryId",
  "name",
  "websiteUrl",
  "instagramUrl",
  "facebookUrl",
  "linkedinUrl",
  "youtubeUrl",
  "description",
  "status",
  "lightPlate",
  "sourceKind",
  "sourceReference",
  "sourceDate",
] as const;
export const CATEGORY_FIELDS = ["name", "slug", "description", "displayStyle"] as const;
