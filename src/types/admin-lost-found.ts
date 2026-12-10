import type {
  ClaimStatus,
  ItemStatus,
  LostFoundCategory,
  Moderation,
  ReportType,
} from "@/lib/lost-found";

/** What /admin/lost-found shows (Feature 8). Admin only — contains personal data. */

export interface AdminLostFoundClaimView {
  id: string;
  version: string;
  reference: string;
  name: string;
  email: string | null;
  phone: string | null;
  telHref: string | null;
  message: string;
  status: ClaimStatus;
  note: string | null;
  receivedAt: string;
  handedOverAt: string | null;
}

export interface AdminLostFoundHistoryView {
  /** e.g. "Approved — listed publicly", "Status: Open → Claimed", "Claim LC-… received". */
  label: string;
  at: string;
}

export interface AdminLostFoundItemView {
  id: string;
  version: string;
  reference: string;
  type: ReportType;
  category: LostFoundCategory;
  itemDate: string;
  /** The reporter's own words (private). */
  title: string;
  location: string;
  description: string;
  reporterName: string;
  email: string | null;
  phone: string | null;
  telHref: string | null;
  /** The administrator's public listing text. */
  publicTitle: string | null;
  publicLocation: string | null;
  publicDescription: string | null;
  moderation: Moderation;
  status: ItemStatus;
  note: string | null;
  receivedAt: string;
  approvedAt: string | null;
  claims: AdminLostFoundClaimView[];
  history: AdminLostFoundHistoryView[];
}

export interface AdminLostFoundSettingsView {
  accepting: boolean;
  version: string | null;
  /** Unmet security prerequisites (labels only, never values). */
  missing: string[];
  /** SF-09: when reports become eligible for deletion, or why not yet. */
  retention: string;
}
