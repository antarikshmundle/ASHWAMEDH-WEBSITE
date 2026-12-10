import type { SourceFields } from "@/types/admin-collections";

/** Admin view of certificates (Feature 7). Admin pages only. */

export interface AdminCertificateView extends SourceFields {
  id: string;
  /** updated_at — the optimistic-concurrency version. */
  version: string;
  code: string;
  participantName: string;
  certificateType: string;
  eventSlug: string;
  eventName: string | null;
  /** YYYY-MM-DD (as stored). */
  issueDate: string;
  status: string;
  /** IST, formatted on the server. */
  issuedAt: string | null;
  revokedAt: string | null;
  note: string | null;
  createdAt: string;
  /** Another record with the same name, type and event exists (not revoked) — a warning only. */
  possibleDuplicate: boolean;
}

export interface AdminCertificateSettingsView {
  enabled: boolean;
  version: string | null;
  /** Human-readable prerequisites that are not met (verification stays off). */
  missing: string[];
}
