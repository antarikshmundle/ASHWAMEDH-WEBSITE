import type { EntrantType } from "@/lib/leaderboard";
import type { SourceFields } from "./admin-collections";

/** Leaderboard as the admin manager sees it (serializable; no credentials). */
export interface AdminEntrantView {
  id: string;
  /** The row's updated_at: the version every change is checked against. */
  version: string;
  entrantType: EntrantType;
  name: string;
  affiliation: string;
  published: boolean;
  /** Number of results recorded for this entrant (any status). */
  resultCount: number;
}

export interface AdminResultView extends SourceFields {
  id: string;
  version: string;
  entrantId: string;
  eventSlug: string;
  points: number;
  note: string;
  published: boolean;
}

export interface AdminLeaderboardSettingsView {
  visible: boolean;
  /** The settings row's version; null if the row is missing (the switch is then unavailable). */
  version: string | null;
}

/** One row of the ranking preview shown to the admin before publishing. */
export interface AdminPreviewRow {
  rank: number;
  tied: boolean;
  name: string;
  affiliation: string | null;
  points: number;
  events: number;
  /** Rank and points on the public page right now (published only); null = not shown publicly. */
  publicRank: number | null;
  publicPoints: number | null;
}
