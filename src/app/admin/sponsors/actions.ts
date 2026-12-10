"use server";

import { requireAdmin } from "@/lib/admin/auth";
import {
  finalizeSponsorLogoUpload,
  requestSponsorLogoUpload,
  type FinalizedSponsorLogo,
  type MediaResult,
  type UploadTicket,
} from "@/lib/cms/media-admin";
import {
  createSponsor,
  createSponsorCategory,
  deleteSponsor,
  deleteSponsorCategory,
  reorderSponsorCategories,
  reorderSponsors,
  saveSponsor,
  saveSponsorCategory,
  setSponsorCategoryEnabled,
  type SponsorOutcome,
} from "@/lib/cms/sponsors";

/**
 * Sponsors & Partners Server Actions. Each re-checks the admin session and passes only primitive
 * values on; the services validate everything again (status, links, category, logo). Logo uploads
 * use the 10.4 pipeline.
 */

export type { FinalizedSponsorLogo, MediaResult, SponsorOutcome, UploadTicket };

const text = (value: unknown) => (typeof value === "string" ? value : "");
const ids = (value: unknown) => (Array.isArray(value) ? value.map(text) : []);
const category = (input: Record<string, unknown> | undefined) => ({
  name: text(input?.name),
  slug: text(input?.slug),
  description: text(input?.description),
  displayStyle: text(input?.displayStyle),
});
const sponsor = (input: Record<string, unknown> | undefined) => ({
  categoryId: text(input?.categoryId),
  name: text(input?.name),
  websiteUrl: text(input?.websiteUrl),
  instagramUrl: text(input?.instagramUrl),
  facebookUrl: text(input?.facebookUrl),
  linkedinUrl: text(input?.linkedinUrl),
  youtubeUrl: text(input?.youtubeUrl),
  description: text(input?.description),
  status: text(input?.status),
  lightPlate: text(input?.lightPlate),
  sourceKind: text(input?.sourceKind),
  sourceReference: text(input?.sourceReference),
  sourceDate: text(input?.sourceDate),
});

/* categories */

export async function createSponsorCategoryAction(
  input: Record<string, unknown>,
): Promise<SponsorOutcome> {
  await requireAdmin();
  return createSponsorCategory(category(input));
}

export async function saveSponsorCategoryAction(
  id: string,
  version: string,
  input: Record<string, unknown>,
): Promise<SponsorOutcome> {
  await requireAdmin();
  return saveSponsorCategory(text(id), text(version), category(input));
}

export async function setSponsorCategoryEnabledAction(
  id: string,
  version: string,
  enabled: unknown,
): Promise<SponsorOutcome> {
  await requireAdmin();
  return setSponsorCategoryEnabled(text(id), text(version), enabled === true);
}

export async function deleteSponsorCategoryAction(
  id: string,
  version: string,
): Promise<SponsorOutcome> {
  await requireAdmin();
  return deleteSponsorCategory(text(id), text(version));
}

export async function reorderSponsorCategoriesAction(order: unknown): Promise<SponsorOutcome> {
  await requireAdmin();
  return reorderSponsorCategories(ids(order));
}

/* sponsors */

export async function createSponsorAction(input: Record<string, unknown>): Promise<SponsorOutcome> {
  await requireAdmin();
  return createSponsor(sponsor(input));
}

export async function saveSponsorAction(
  id: string,
  version: string,
  input: Record<string, unknown>,
): Promise<SponsorOutcome> {
  await requireAdmin();
  return saveSponsor(text(id), text(version), sponsor(input));
}

export async function deleteSponsorAction(id: string, version: string): Promise<SponsorOutcome> {
  await requireAdmin();
  return deleteSponsor(text(id), text(version));
}

export async function reorderSponsorsAction(
  categoryId: string,
  order: unknown,
): Promise<SponsorOutcome> {
  await requireAdmin();
  return reorderSponsors(text(categoryId), ids(order));
}

/* logo upload */

export async function requestSponsorLogoUploadAction(input: {
  sponsorId: unknown;
  version: unknown;
  filename: unknown;
  type: unknown;
  size: unknown;
}): Promise<MediaResult<UploadTicket>> {
  await requireAdmin();
  return requestSponsorLogoUpload({
    sponsorId: text(input?.sponsorId),
    version: text(input?.version),
    filename: text(input?.filename),
    type: text(input?.type),
    size: typeof input?.size === "number" ? input.size : Number.NaN,
  });
}

export async function finalizeSponsorLogoUploadAction(input: {
  sponsorId: unknown;
  version: unknown;
  ticketId: unknown;
  altText: unknown;
}): Promise<MediaResult<FinalizedSponsorLogo>> {
  await requireAdmin();
  return finalizeSponsorLogoUpload({
    sponsorId: text(input?.sponsorId),
    version: text(input?.version),
    ticketId: text(input?.ticketId),
    altText: text(input?.altText),
  });
}
