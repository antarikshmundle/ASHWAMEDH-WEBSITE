/**
 * Sponsors & Partners — shared constants and link rules (owner decision 2026-12-09). Pure, no I/O:
 * used by the admin forms (client), the CMS services (server) and the homepage section. The
 * database (supabase/migrations/…_cms_sponsors.sql) repeats these limits and link shapes.
 */

export const SPONSOR_LIMITS = {
  categoryName: 80,
  categorySlug: 60,
  categoryDescription: 300,
  name: 120,
  description: 300,
  url: 300,
  alt: 300,
} as const;

/** Visual prominence of a category on the homepage (independent of its name). */
export const DISPLAY_STYLES = ["featured", "large", "medium", "compact"] as const;
export type DisplayStyle = (typeof DISPLAY_STYLES)[number];
export const isDisplayStyle = (value: unknown): value is DisplayStyle =>
  typeof value === "string" && (DISPLAY_STYLES as readonly string[]).includes(value);

export const DISPLAY_STYLE_LABELS: Record<DisplayStyle, string> = {
  featured: "Featured — largest logos, one or two per row",
  large: "Large — two or three per row",
  medium: "Medium — three or four per row",
  compact: "Compact — small logos, many per row",
};

export const SPONSOR_STATUSES = ["draft", "published", "hidden"] as const;
export type SponsorStatus = (typeof SPONSOR_STATUSES)[number];

/** The social links a sponsor may have, with the only hosts each accepts. */
export const SOCIAL_KINDS = ["instagram", "facebook", "linkedin", "youtube"] as const;
export type SocialKind = (typeof SOCIAL_KINDS)[number];
export const SOCIAL_LABELS: Record<SocialKind, string> = {
  instagram: "Instagram",
  facebook: "Facebook",
  linkedin: "LinkedIn",
  youtube: "YouTube",
};
const SOCIAL_HOSTS: Record<SocialKind, readonly string[]> = {
  instagram: ["instagram.com", "www.instagram.com"],
  facebook: ["facebook.com", "www.facebook.com", "m.facebook.com"],
  linkedin: ["linkedin.com", "www.linkedin.com"],
  youtube: ["youtube.com", "www.youtube.com", "m.youtube.com"],
};

const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** An absolute https URL without credentials, port or whitespace, ≤ 300 characters; else null. */
function httpsUrl(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!/^https:\/\//i.test(text) || /\s/.test(text) || text.length > SPONSOR_LIMITS.url)
    return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (!HOSTNAME.test(url.hostname) || url.href.length > SPONSOR_LIMITS.url) return null;
  return url;
}

/** A sponsor's website: any public https host. Returns the normalised URL or null. */
export function sponsorWebsiteHref(value: unknown): string | null {
  return httpsUrl(value)?.href ?? null;
}

/** A sponsor's social link: https, only that network's hosts, a non-empty path. Else null. */
export function sponsorSocialHref(kind: SocialKind, value: unknown): string | null {
  const url = httpsUrl(value);
  if (!url || !SOCIAL_HOSTS[kind].includes(url.hostname) || url.pathname.length < 2) return null;
  return url.href;
}

/** Category slug: lowercase words joined by single hyphens, ≤ 60. */
export const CATEGORY_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** A slug suggestion from a category name ("Media Partner" → "media-partner"). */
export function slugFromName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SPONSOR_LIMITS.categorySlug)
    .replace(/-+$/g, "");
}
