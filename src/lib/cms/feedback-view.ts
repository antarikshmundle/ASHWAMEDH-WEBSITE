import { eventInventory } from "@/data/events";
import type { AdminFeedbackRow } from "@/lib/cms/feedback";
import { formatIst } from "@/lib/format-ist";
import type { AdminFeedbackView } from "@/types/admin-feedback";

/** Feedback admin view helper (Feature 6): database rows → what the admin page shows. */

const EVENT_NAMES = new Map<string, string>(eventInventory.map((e) => [e.slug, e.name]));

export function toFeedbackView(row: AdminFeedbackRow): AdminFeedbackView {
  return {
    id: row.id,
    version: row.updated_at,
    rating: row.rating,
    eventName: row.event_slug ? (EVENT_NAMES.get(row.event_slug) ?? row.event_slug) : null,
    comment: row.comment,
    publishConsent: row.publish_consent,
    status: row.status,
    published: row.is_published,
    publishedAt: row.published_at ? formatIst(row.published_at) : null,
    note: row.admin_note,
    receivedAt: formatIst(row.created_at),
  };
}
