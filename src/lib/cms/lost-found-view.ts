import type {
  AdminLostFoundClaimRow,
  AdminLostFoundHistoryRow,
  AdminLostFoundItemRow,
} from "@/lib/cms/lost-found";
import { emergencyTelHref } from "@/lib/emergency";
import { formatIst } from "@/lib/format-ist";
import {
  claimStatusLabel,
  itemStatusLabel,
  moderationLabel,
  reportTypeLabel,
} from "@/lib/lost-found";
import type { AdminLostFoundItemView } from "@/types/admin-lost-found";

/** Lost & Found admin view helpers (Feature 8): database rows → what the admin page shows. */

const DAY_MS = 24 * 60 * 60 * 1000;

function historyLabel(h: AdminLostFoundHistoryRow, claimRefs: Map<string, string>): string {
  const claim = h.claim_id ? (claimRefs.get(h.claim_id) ?? "a claim") : "a claim";
  switch (h.change) {
    case "reported":
      return `Report received (${reportTypeLabel(h.to_value ?? "")})`;
    case "moderation":
      return moderationLabel(h.to_value ?? "");
    case "status":
      return `Status: ${itemStatusLabel(h.from_value ?? "")} → ${itemStatusLabel(h.to_value ?? "")}`;
    case "claim-received":
      return `Claim ${claim} received`;
    case "claim-status":
      return `Claim ${claim}: ${claimStatusLabel(h.from_value ?? "")} → ${claimStatusLabel(h.to_value ?? "")}`;
    case "claim-deleted":
      return `A claim (${claimStatusLabel(h.from_value ?? "")}) was deleted`;
    default:
      return h.change;
  }
}

export function toLostFoundViews(
  items: readonly AdminLostFoundItemRow[],
  claims: readonly AdminLostFoundClaimRow[],
  history: readonly AdminLostFoundHistoryRow[],
): AdminLostFoundItemView[] {
  const claimRefs = new Map(claims.map((c) => [c.id, c.reference]));
  return items.map((row) => ({
    id: row.id,
    version: row.updated_at,
    reference: row.reference,
    type: row.report_type,
    category: row.category,
    itemDate: row.item_date,
    title: row.title,
    location: row.location,
    description: row.description,
    reporterName: row.reporter_name,
    email: row.contact_email,
    phone: row.contact_phone,
    telHref: emergencyTelHref(row.contact_phone),
    publicTitle: row.public_title,
    publicLocation: row.public_location,
    publicDescription: row.public_description,
    moderation: row.moderation,
    status: row.status,
    note: row.admin_note,
    receivedAt: formatIst(row.created_at),
    approvedAt: row.approved_at ? formatIst(row.approved_at) : null,
    claims: claims
      .filter((c) => c.item_id === row.id)
      .map((c) => ({
        id: c.id,
        version: c.updated_at,
        reference: c.reference,
        name: c.claimant_name,
        email: c.contact_email,
        phone: c.contact_phone,
        telHref: emergencyTelHref(c.contact_phone),
        message: c.message,
        status: c.status,
        note: c.admin_note,
        receivedAt: formatIst(c.created_at),
        handedOverAt: c.handed_over_at ? formatIst(c.handed_over_at) : null,
      })),
    history: history
      .filter((h) => h.item_id === row.id)
      .map((h) => ({ label: historyLabel(h, claimRefs), at: formatIst(h.changed_at) })),
  }));
}

/** SF-09 in words: eligible 30 days after the festival ends; nothing while the end is not set. */
export function retentionSummary(festivalEndsAt: string | null | undefined): string {
  const ends = festivalEndsAt ? new Date(festivalEndsAt) : null;
  if (!ends || Number.isNaN(ends.getTime()))
    return "Reports and claims become eligible for deletion 30 days after the festival ends. The festival end time is not set yet, so nothing is eligible.";
  return `Reports and claims become eligible for deletion on ${formatIst(new Date(ends.getTime() + 30 * DAY_MS).toISOString())} (30 days after the festival ends). Deletion is manual, in Data retention.`;
}
