import type { Metadata } from "next";
import Link from "next/link";
import { CmsUnavailable, PublishingNotice } from "@/components/admin/cms-notices";
import { SponsorsManager } from "@/components/admin/sponsors-manager";
import { requireAdmin } from "@/lib/admin/auth";
import { listSponsorsForAdmin } from "@/lib/cms/sponsors";
import { FILE_RULES } from "@/lib/cms/upload-policy";

export const metadata: Metadata = { title: "Sponsors & Partners" };

type Lists = Awaited<ReturnType<typeof listSponsorsForAdmin>>;

/**
 * Sponsors & Partners: admin-defined categories (ON / OFF, order, display style) and the official
 * sponsors in them (logo, links, light plate, draft / published / hidden, order). Shown on the
 * homepage after the Campus Map, only when something is published in an ON category.
 */
export default async function AdminSponsorsPage() {
  await requireAdmin();
  let lists: Lists | undefined;
  try {
    lists = await listSponsorsForAdmin();
  } catch (error) {
    console.error(`[cms] loading the sponsors failed: ${(error as Error).message}`);
  }
  return (
    <div>
      <Link
        href="/admin"
        className="inline-flex min-h-11 items-center type-meta text-fg-secondary hover:text-fg"
      >
        ← Dashboard
      </Link>
      <h1 className="mt-2 type-h2 text-fg">Sponsors &amp; Partners</h1>
      <p className="mt-2 type-body-sm text-fg-secondary">
        Official sponsors only — never placeholder or invented ones. Each sponsor needs its official
        source. Nothing appears on the homepage until a sponsor is published in a category that is
        turned on.
      </p>
      <PublishingNotice />
      {lists === undefined && <CmsUnavailable />}
      {lists === null && (
        <p
          role="alert"
          className="mt-6 rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          Sponsors are not set up in the database yet. Apply the sponsors migration
          (20261209120000_cms_sponsors.sql), then reload.
        </p>
      )}
      {lists && (
        <SponsorsManager
          maxBytes={FILE_RULES.logo.maxBytes}
          types={[...FILE_RULES.logo.types]}
          categories={lists.categories.map((c) => {
            const inCategory = lists.sponsors.filter((s) => s.category_id === c.id);
            return {
              id: c.id,
              version: c.updated_at,
              name: c.name,
              slug: c.slug,
              description: c.description ?? "",
              displayStyle: c.display_style,
              enabled: c.is_enabled,
              sponsorCount: inCategory.length,
              publishedCount: inCategory.filter((s) => s.status === "published").length,
            };
          })}
          sponsors={lists.sponsors.map((s) => ({
            id: s.id,
            version: s.updated_at,
            categoryId: s.category_id,
            name: s.name,
            websiteUrl: s.website_url ?? "",
            instagramUrl: s.instagram_url ?? "",
            facebookUrl: s.facebook_url ?? "",
            linkedinUrl: s.linkedin_url ?? "",
            youtubeUrl: s.youtube_url ?? "",
            description: s.description ?? "",
            status:
              s.status === "published" ? "published" : s.status === "hidden" ? "hidden" : "draft",
            lightPlate: s.light_plate,
            logoUrl: s.logoUrl,
            logoAlt: s.logo?.alt_text ?? "",
            sourceKind: s.source_kind,
            sourceReference: s.source_reference,
            sourceDate: s.source_date,
          }))}
        />
      )}
    </div>
  );
}
