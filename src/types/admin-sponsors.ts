import type { SourceFields } from "./admin-collections";

/**
 * Plain data for the admin Sponsors & Partners manager. Outside src/lib/cms so client components
 * can use the types.
 */

export interface AdminSponsorCategoryView {
  id: string;
  version: string;
  name: string;
  slug: string;
  description: string;
  displayStyle: string;
  enabled: boolean;
  /** Sponsors in this category, and how many of them are published. */
  sponsorCount: number;
  publishedCount: number;
}

export interface AdminSponsorView extends SourceFields {
  id: string;
  version: string;
  categoryId: string;
  name: string;
  websiteUrl: string;
  instagramUrl: string;
  facebookUrl: string;
  linkedinUrl: string;
  youtubeUrl: string;
  description: string;
  status: "draft" | "published" | "hidden";
  lightPlate: boolean;
  /** Public Storage URL of the logo (null: no logo, or an unexpected stored path). */
  logoUrl: string | null;
  logoAlt: string;
}
