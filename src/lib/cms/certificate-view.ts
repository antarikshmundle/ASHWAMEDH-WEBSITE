import { eventInventory } from "@/data/events";
import type { AdminCertificateRow } from "@/lib/cms/certificates";
import { formatIst } from "@/lib/format-ist";
import type { AdminCertificateView } from "@/types/admin-certificates";

/** Certificates admin view helper (Feature 7): database rows → what the admin page shows. */

const EVENT_NAMES = new Map<string, string>(eventInventory.map((e) => [e.slug, e.name]));
const key = (r: AdminCertificateRow) =>
  [
    r.participant_name.toLowerCase().replace(/\s+/g, " "),
    r.certificate_type,
    r.event_slug ?? "",
  ].join("|");

export function toCertificateViews(rows: readonly AdminCertificateRow[]): AdminCertificateView[] {
  const counts = new Map<string, number>();
  for (const r of rows)
    if (r.status !== "revoked") counts.set(key(r), (counts.get(key(r)) ?? 0) + 1);
  return rows.map((r) => ({
    id: r.id,
    version: r.updated_at,
    code: r.certificate_code,
    participantName: r.participant_name,
    certificateType: r.certificate_type,
    eventSlug: r.event_slug ?? "",
    eventName: r.event_slug ? (EVENT_NAMES.get(r.event_slug) ?? r.event_slug) : null,
    issueDate: r.issue_date,
    status: r.status,
    issuedAt: r.issued_at ? formatIst(r.issued_at) : null,
    revokedAt: r.revoked_at ? formatIst(r.revoked_at) : null,
    note: r.admin_note,
    createdAt: formatIst(r.created_at),
    sourceKind: r.source_kind,
    sourceReference: r.source_reference,
    sourceDate: r.source_date,
    possibleDuplicate: r.status !== "revoked" && (counts.get(key(r)) ?? 0) > 1,
  }));
}
