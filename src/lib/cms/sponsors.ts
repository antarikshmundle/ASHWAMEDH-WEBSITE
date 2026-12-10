import "server-only";
import { cache } from "react";
import { requireAdmin } from "@/lib/admin/auth";
import {
  SOCIAL_KINDS,
  SOCIAL_LABELS,
  isDisplayStyle,
  sponsorSocialHref,
  sponsorWebsiteHref,
  type DisplayStyle,
  type SocialKind,
} from "@/lib/sponsors";
import { publicFileUrl } from "./client";
import { contentSourceMode } from "./config";
import { expireSponsors } from "./revalidate";
import { BUCKETS, CMS_TABLES, SPONSORS_TAG } from "./schema";
import { cmsAdminClient, cmsPublicReadClient } from "./server";
import {
  validateSponsor,
  validateSponsorCategory,
  type CategoryValues,
  type SponsorValues,
} from "./sponsor-form";

/**
 * Sponsors & Partners (homepage section, owner decision 2026-12-09).
 *
 * Public: loadPublishedSponsors() returns only PUBLISHED sponsors with a valid logo, in ENABLED
 * categories, ordered, with empty categories dropped — the server query filters, and the pure
 * groupPublicSponsors() checks everything again (status, category, logo path, every link). Data
 * cache tag cms:sponsors. Repository mode, or before the migration (missing table): nothing — the
 * homepage section is not rendered.
 *
 * Admin: every function checks the session, validates on the server and uses the row's
 * updated_at as its version. Nothing the browser sends about status, visibility or logos is
 * trusted.
 */

const LOGO_PATH =
  /^logos\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const missingTable = (code?: string) => code === "PGRST205" || code === "42P01";

/* ---------- public ---------- */

export interface PublicSponsorLink {
  kind: SocialKind;
  label: string;
  href: string;
}
export interface PublicSponsor {
  id: string;
  name: string;
  logo: { src: string; alt: string };
  lightPlate: boolean;
  website: string | null;
  links: PublicSponsorLink[];
  description: string | null;
}
export interface PublicSponsorCategory {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  style: DisplayStyle;
  sponsors: PublicSponsor[];
}

type FileCols = { bucket: string; path: string; alt_text: string | null };
type SponsorCols = {
  id: string;
  category_id: string;
  name: string;
  website_url: string | null;
  instagram_url: string | null;
  facebook_url: string | null;
  linkedin_url: string | null;
  youtube_url: string | null;
  description: string | null;
  display_order: number;
  status: string;
  light_plate: boolean;
  created_at: string;
};
export type PublicSponsorRow = SponsorCols & { logo: FileCols | null };
export type PublicCategoryRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  is_enabled: boolean;
  display_order: number;
  display_style: string;
  created_at: string;
  sponsors: PublicSponsorRow[] | null;
};

const SPONSOR_PUBLIC_COLUMNS =
  "id, category_id, name, website_url, instagram_url, facebook_url, linkedin_url, youtube_url, description, display_order, status, light_plate, created_at, logo:cms_files!sponsors_logo_file_id_fkey(bucket, path, alt_text)";

const byOrder = (
  a: { display_order: number; created_at: string },
  b: { display_order: number; created_at: string },
) => a.display_order - b.display_order || a.created_at.localeCompare(b.created_at);

/** Public URL of a sponsor logo — only the exact images-bucket logos/<uuid>.<ext> path. */
export function sponsorLogoUrl(projectUrl: string, file: FileCols | null): string | null {
  if (!file || file.bucket !== BUCKETS.images || !LOGO_PATH.test(file.path)) return null;
  return publicFileUrl(projectUrl, file.bucket, file.path);
}

/**
 * Pure: the categories and sponsors the public may see. Drops disabled categories, sponsors that
 * are not published or have no valid logo, unsafe links (the sponsor stays, without that link),
 * and every category left empty. Keeps category and sponsor display order.
 */
export function groupPublicSponsors(
  categories: PublicCategoryRow[],
  projectUrl: string,
): PublicSponsorCategory[] {
  return [...categories]
    .filter((c) => c.is_enabled === true)
    .sort(byOrder)
    .flatMap((category) => {
      const sponsors = (category.sponsors ?? [])
        .filter((s) => s.status === "published" && s.category_id === category.id)
        .sort(byOrder)
        .flatMap((s): PublicSponsor[] => {
          const src = sponsorLogoUrl(projectUrl, s.logo);
          const name = s.name?.trim();
          if (!src || !name) return [];
          const links = SOCIAL_KINDS.flatMap((kind): PublicSponsorLink[] => {
            const href = sponsorSocialHref(kind, s[`${kind}_url`]);
            return href ? [{ kind, label: SOCIAL_LABELS[kind], href }] : [];
          });
          return [
            {
              id: s.id,
              name,
              logo: { src, alt: s.logo?.alt_text?.trim() || `${name} logo` },
              lightPlate: s.light_plate === true,
              website: s.website_url ? sponsorWebsiteHref(s.website_url) : null,
              links,
              description: s.description?.trim() || null,
            },
          ];
        });
      if (sponsors.length === 0) return [];
      return [
        {
          id: category.id,
          slug: category.slug,
          name: category.name,
          description: category.description?.trim() || null,
          style: isDisplayStyle(category.display_style) ? category.display_style : "medium",
          sponsors,
        },
      ];
    });
}

export const loadPublishedSponsors = cache(async (): Promise<PublicSponsorCategory[]> => {
  if (contentSourceMode() === "repository") return [];
  const { client, credentials } = cmsPublicReadClient([SPONSORS_TAG]);
  const { data, error } = await client
    .from(CMS_TABLES.sponsorCategories)
    .select(
      `id, slug, name, description, is_enabled, display_order, display_style, created_at, sponsors(${SPONSOR_PUBLIC_COLUMNS})`,
    )
    .eq("is_enabled", true)
    .eq("sponsors.status", "published")
    .order("display_order")
    .order("created_at");
  if (error) {
    if (missingTable(error.code)) return [];
    throw new Error(`Reading the sponsors failed: ${error.message}`);
  }
  return groupPublicSponsors(data as unknown as PublicCategoryRow[], credentials.url);
});

/* ---------- admin ---------- */

export interface AdminSponsorCategory {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  is_enabled: boolean;
  display_order: number;
  display_style: string;
  updated_at: string;
}
export type AdminSponsor = Omit<SponsorCols, "created_at"> & {
  source_kind: string;
  source_reference: string;
  source_date: string;
  updated_at: string;
  logo_file_id: string | null;
  logo: FileCols | null;
  logoUrl: string | null;
};

export type SponsorOutcome =
  | { ok: true }
  | {
      ok: false;
      reason: "invalid" | "conflict" | "failed";
      error: string;
      errors?: Record<string, string>;
    };

const CONFLICT = "This item was changed elsewhere. Reload the page and try again.";
const FAILED = "Something went wrong — nothing was changed. Please try again.";
const fail = (reason: "conflict" | "failed", error = reason === "conflict" ? CONFLICT : FAILED) =>
  ({ ok: false, reason, error }) as const;
const invalid = (errors: Record<string, string>, error = "Please fix the marked fields.") =>
  ({ ok: false, reason: "invalid", error, errors }) as const;

/** Both lists for the admin page, or null before the migration (missing tables). */
export async function listSponsorsForAdmin(): Promise<{
  categories: AdminSponsorCategory[];
  sponsors: AdminSponsor[];
} | null> {
  await requireAdmin();
  const { client, credentials } = cmsAdminClient();
  const categories = await client
    .from(CMS_TABLES.sponsorCategories)
    .select("*")
    .order("display_order")
    .order("created_at");
  if (categories.error) {
    if (missingTable(categories.error.code)) return null;
    throw new Error(`Loading the sponsor categories failed: ${categories.error.message}`);
  }
  const sponsors = await client
    .from(CMS_TABLES.sponsors)
    .select("*, logo:cms_files!sponsors_logo_file_id_fkey(bucket, path, alt_text)")
    .order("display_order")
    .order("created_at");
  if (sponsors.error) {
    if (missingTable(sponsors.error.code)) return null;
    throw new Error(`Loading the sponsors failed: ${sponsors.error.message}`);
  }
  return {
    categories: categories.data as AdminSponsorCategory[],
    sponsors: (sponsors.data as Omit<AdminSponsor, "logoUrl">[]).map((s) => ({
      ...s,
      logoUrl: sponsorLogoUrl(credentials.url, s.logo),
    })),
  };
}

/** The next display_order at the end of a list (categories, or one category's sponsors). */
async function nextOrder(table: string, categoryId?: string): Promise<number | null> {
  const { client } = cmsAdminClient();
  let query = client.from(table).select("display_order");
  if (categoryId) query = query.eq("category_id", categoryId);
  const last = await query.order("display_order", { ascending: false }).limit(1);
  if (last.error) return null;
  return ((last.data as { display_order: number }[])[0]?.display_order ?? -1) + 1;
}

const slugTaken = (error: { code?: string; message: string }) =>
  error.code === "23505" && /slug/.test(error.message);

/* categories */

/** A new category starts OFF (not shown) at the end of the order. */
export async function createSponsorCategory(values: CategoryValues): Promise<SponsorOutcome> {
  await requireAdmin();
  const checked = validateSponsorCategory(values);
  if (!checked.ok) return invalid(checked.errors);
  const display_order = await nextOrder(CMS_TABLES.sponsorCategories);
  if (display_order === null) return fail("failed");
  const { client } = cmsAdminClient();
  const { error } = await client
    .from(CMS_TABLES.sponsorCategories)
    .insert({ ...checked.payload, is_enabled: false, display_order });
  if (error)
    return slugTaken(error)
      ? invalid({ slug: "Another category already uses this slug." })
      : fail("failed");
  await expireSponsors();
  return { ok: true };
}

export async function saveSponsorCategory(
  id: string,
  version: string,
  values: CategoryValues,
): Promise<SponsorOutcome> {
  await requireAdmin();
  const checked = validateSponsorCategory(values);
  if (!checked.ok) return invalid(checked.errors);
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(CMS_TABLES.sponsorCategories)
    .update(checked.payload)
    .eq("id", id)
    .eq("updated_at", version)
    .select("id");
  if (error)
    return slugTaken(error)
      ? invalid({ slug: "Another category already uses this slug." })
      : fail("failed");
  if (!data?.length) return fail("conflict");
  await expireSponsors();
  return { ok: true };
}

/** Turns a category ON (its published sponsors appear) or OFF (none of them appear). */
export async function setSponsorCategoryEnabled(
  id: string,
  version: string,
  enabled: boolean,
): Promise<SponsorOutcome> {
  await requireAdmin();
  if (typeof enabled !== "boolean") return fail("failed");
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(CMS_TABLES.sponsorCategories)
    .update({ is_enabled: enabled })
    .eq("id", id)
    .eq("updated_at", version)
    .select("id");
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict");
  await expireSponsors();
  return { ok: true };
}

/** Only an empty category can be deleted; otherwise the admin must move or remove its sponsors. */
export async function deleteSponsorCategory(id: string, version: string): Promise<SponsorOutcome> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const { error } = await client.rpc("cms_delete_sponsor_category", {
    p_id: id,
    p_expected_updated_at: version,
  });
  if (error) {
    if (/cms_category_not_empty/.test(error.message) || error.code === "23503")
      return {
        ok: false,
        reason: "invalid",
        error:
          "This category still has sponsors. Move them to another category or delete them first.",
      };
    return fail(
      /cms_version_conflict|cms_unknown_item/.test(error.message) ? "conflict" : "failed",
    );
  }
  await expireSponsors();
  return { ok: true };
}

/* sponsors */

/** A new sponsor starts without a logo, so it can only be a Draft (or Hidden) until one is uploaded. */
export async function createSponsor(values: SponsorValues): Promise<SponsorOutcome> {
  await requireAdmin();
  const checked = validateSponsor(values, { hasLogo: false });
  if (!checked.ok) return invalid(checked.errors);
  const display_order = await nextOrder(CMS_TABLES.sponsors, checked.payload.category_id);
  if (display_order === null) return fail("failed");
  const { client } = cmsAdminClient();
  const { error } = await client
    .from(CMS_TABLES.sponsors)
    .insert({ ...checked.payload, display_order });
  if (error)
    return error.code === "23503"
      ? invalid({ categoryId: "This category no longer exists. Reload the page." })
      : fail("failed");
  await expireSponsors();
  return { ok: true };
}

/**
 * Saves every field of one sponsor (version-checked). Moving it to another category puts it at
 * the end of that category's order. Published needs the logo the DATABASE holds.
 */
export async function saveSponsor(
  id: string,
  version: string,
  values: SponsorValues,
): Promise<SponsorOutcome> {
  await requireAdmin();
  if (!UUID.test(id)) return fail("conflict");
  const { client } = cmsAdminClient();
  const current = await client
    .from(CMS_TABLES.sponsors)
    .select("category_id, logo_file_id")
    .eq("id", id)
    .eq("updated_at", version)
    .maybeSingle();
  if (current.error) return fail(current.error.code?.startsWith("22") ? "conflict" : "failed");
  const row = current.data as { category_id: string; logo_file_id: string | null } | null;
  if (!row) return fail("conflict");
  const checked = validateSponsor(values, { hasLogo: row.logo_file_id !== null });
  if (!checked.ok) return invalid(checked.errors);
  const payload: Record<string, unknown> = { ...checked.payload };
  if (checked.payload.category_id !== row.category_id) {
    const display_order = await nextOrder(CMS_TABLES.sponsors, checked.payload.category_id);
    if (display_order === null) return fail("failed");
    payload.display_order = display_order;
  }
  const { data, error } = await client
    .from(CMS_TABLES.sponsors)
    .update(payload)
    .eq("id", id)
    .eq("updated_at", version)
    .select("id");
  if (error) {
    if (/sponsors_published_needs_logo/.test(error.message))
      return invalid({ status: "Upload a logo before publishing this sponsor." });
    if (error.code === "23503")
      return invalid({ categoryId: "This category no longer exists. Reload the page." });
    return fail("failed");
  }
  if (!data?.length) return fail("conflict");
  await expireSponsors();
  return { ok: true };
}

/** Deletes a sponsor (version-checked); its logo is detached and removed by the cleanup later. */
export async function deleteSponsor(id: string, version: string): Promise<SponsorOutcome> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const { error } = await client.rpc("cms_delete_sponsor", {
    p_id: id,
    p_expected_updated_at: version,
  });
  if (error)
    return fail(
      /cms_version_conflict|cms_unknown_item/.test(error.message) ? "conflict" : "failed",
    );
  await expireSponsors();
  return { ok: true };
}

/** The whole order at once (every id exactly once); refused if the list changed meanwhile. */
export async function reorderSponsorCategories(ids: string[]): Promise<SponsorOutcome> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const { error } = await client.rpc("cms_reorder_sponsor_categories", { p_ids: ids });
  if (error) return fail(/cms_invalid_order/.test(error.message) ? "conflict" : "failed");
  await expireSponsors();
  return { ok: true };
}

/** The whole order of one category's sponsors (every id of that category exactly once). */
export async function reorderSponsors(categoryId: string, ids: string[]): Promise<SponsorOutcome> {
  await requireAdmin();
  if (!UUID.test(categoryId)) return fail("conflict");
  const { client } = cmsAdminClient();
  const { error } = await client.rpc("cms_reorder_sponsors", {
    p_category_id: categoryId,
    p_ids: ids,
  });
  if (error) return fail(/cms_invalid_order/.test(error.message) ? "conflict" : "failed");
  await expireSponsors();
  return { ok: true };
}
