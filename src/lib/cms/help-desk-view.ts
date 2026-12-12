import { eventInventory } from "@/data/events";
import type { AdminHelpRequestRow } from "@/lib/cms/help-desk";
import { emergencyTelHref } from "@/lib/emergency";
import { formatIst } from "@/lib/format-ist";
import type { PublicWriteRequirement } from "@/lib/security/public-write";
import type { AdminHelpRequestView } from "@/types/admin-help-desk";

/** Help Desk admin view helpers (Feature 5): database rows → what the admin page shows. */

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const EVENT_NAMES = new Map<string, string>(eventInventory.map((e) => [e.slug, e.name]));

/** What each unmet prerequisite means (names of settings only — never their values). */
export const REQUIREMENT_LABELS: Record<PublicWriteRequirement, string> = {
  PUBLIC_WRITES_ENABLED: "Public forms are not switched on (PUBLIC_WRITES_ENABLED).",
  NEXT_PUBLIC_TURNSTILE_SITE_KEY:
    "Spam protection site key is not set at build time (NEXT_PUBLIC_TURNSTILE_SITE_KEY).",
  TURNSTILE_SECRET_KEY: "Spam protection secret is not set (TURNSTILE_SECRET_KEY).",
  TURNSTILE_ALLOWED_HOSTNAMES:
    "Allowed hostnames for spam protection are missing or invalid (TURNSTILE_ALLOWED_HOSTNAMES).",
  RATE_LIMIT_HASH_SECRET: "Rate-limit secret is not set (RATE_LIMIT_HASH_SECRET).",
  CMS_DATABASE: "The CMS database is not in use (CMS_CONTENT_SOURCE / Supabase settings).",
  APPROVED_PRIVACY_NOTICE:
    "The privacy notice has not been approved and published (src/data/privacy.ts).",
};

export function toHelpRequestView(row: AdminHelpRequestRow): AdminHelpRequestView {
  const closed = row.closed_at ? new Date(row.closed_at.replace(" ", "T")) : null;
  const eligible =
    closed && !Number.isNaN(closed.getTime())
      ? new Date(closed.getTime() + RETENTION_MS).toISOString()
      : null;
  return {
    id: row.id,
    version: row.updated_at,
    reference: row.reference,
    category: row.category,
    name: row.name,
    email: row.contact_email,
    phone: row.contact_phone,
    telHref: emergencyTelHref(row.contact_phone),
    eventName: row.event_slug ? (EVENT_NAMES.get(row.event_slug) ?? row.event_slug) : null,
    message: row.message,
    status: row.status,
    response: row.response,
    receivedAt: formatIst(row.created_at),
    closedAt: row.closed_at ? formatIst(row.closed_at) : null,
    eligibleFrom: eligible ? formatIst(eligible) : null,
  };
}
