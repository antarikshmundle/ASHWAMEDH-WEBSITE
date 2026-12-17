import "server-only";
import { updateTag } from "next/cache";
import { eventInventory } from "@/data/events";
import { requireAdmin } from "@/lib/admin/auth";
import {
  EMERGENCY_TAG,
  EVENTS_TAG,
  GALLERY_TAG,
  LEADERBOARD_TAG,
  HELP_DESK_TAG,
  FEEDBACK_TAG,
  CERTIFICATES_TAG,
  LOST_FOUND_TAG,
  REGISTRATION_TAG,
  RESULTS_SETTINGS_TAG,
  RESULTS_TAG,
  SETTINGS_TAG,
  SPONSORS_TAG,
  TEAM_TAG,
  eventTag,
} from "./schema";

/**
 * Targeted refresh after an admin saves event content (Phase 10.2). Call it from the Server
 * Action that performed the save. It expires only:
 *   - that event's page data (eventTag(slug)), and
 *   - the shared list used by the listing pages (EVENTS_TAG).
 * Other event pages keep their cache. The next visit renders fresh content (read-your-writes).
 */
export async function expireEventContent(slug: string): Promise<void> {
  await requireAdmin();
  if (!eventInventory.some((identity) => identity.slug === slug)) {
    throw new Error(`Unknown event slug "${slug}".`);
  }
  updateTag(eventTag(slug));
  updateTag(EVENTS_TAG);
}

/**
 * Refresh after the festival settings are saved (Phase 10.5). The footer shows contact details and
 * social links on every page, so every page that read the settings is regenerated on its next visit.
 */
export async function expireFestivalSettings(): Promise<void> {
  await requireAdmin();
  updateTag(SETTINGS_TAG);
}

/** Refresh after a Gallery or Team change (Phase 10.6): only that page's data. */
export async function expireCollection(collection: "gallery" | "team"): Promise<void> {
  await requireAdmin();
  updateTag(collection === "gallery" ? GALLERY_TAG : TEAM_TAG);
}

/** Refresh after any sponsor or sponsor-category change: the homepage Sponsors section. */
export async function expireSponsors(): Promise<void> {
  await requireAdmin();
  updateTag(SPONSORS_TAG);
}

/** Refresh after any emergency contact or visibility change: the /emergency page. */
export async function expireEmergency(): Promise<void> {
  await requireAdmin();
  updateTag(EMERGENCY_TAG);
}

/** Refresh after any leaderboard change: /leaderboard and the footer link. */
export async function expireLeaderboard(): Promise<void> {
  await requireAdmin();
  updateTag(LEADERBOARD_TAG);
}

/** Refresh after the Help Desk switch changes: /help-desk shows or hides its form. */
export async function expireHelpDesk(): Promise<void> {
  await requireAdmin();
  updateTag(HELP_DESK_TAG);
}

/** Refresh after the Feedback switch or any publication change: /feedback. */
export async function expireFeedback(): Promise<void> {
  await requireAdmin();
  updateTag(FEEDBACK_TAG);
}

/** Refresh after the certificate verification switch changes: /verify-certificate and the footer link. */
export async function expireCertificates(): Promise<void> {
  await requireAdmin();
  updateTag(CERTIFICATES_TAG);
}

/** Refresh after any Lost & Found change (switch, moderation, public text, status): /lost-found. */
export async function expireLostFound(): Promise<void> {
  await requireAdmin();
  updateTag(LOST_FOUND_TAG);
}

/**
 * Refresh after a Results & Trophy DATA change (result create / edit / publish / unpublish / void,
 * tie decision): the result data read by the leaderboard, the homepage section and the event-detail
 * winners blocks. The switches (and so the footer link in the root layout) are not expired.
 */
export async function expireResults(): Promise<void> {
  await requireAdmin();
  updateTag(RESULTS_TAG);
}

/**
 * Refresh after a Results & Trophy SWITCH change: the switches (footer link, which surfaces load)
 * and — because the same write may mark tie decisions stale and the switches change the public
 * model (Dance visibility / points) — the result data as well. Never weaker than expireResults().
 */
export async function expireResultsSettings(): Promise<void> {
  await requireAdmin();
  updateTag(RESULTS_SETTINGS_TAG);
  updateTag(RESULTS_TAG);
}

/** Refresh after a registration mode or Department President change: every event page. */
export async function expireRegistration(): Promise<void> {
  await requireAdmin();
  updateTag(REGISTRATION_TAG);
}
