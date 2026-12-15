/**
 * Serializable view models of the Results & Trophy admin screen (R2-5). Built on the server by
 * src/lib/cms/results-admin-view.ts from listResultsForAdmin(); the client components only display
 * them and call the Server Actions — no totals, ranks or trophy holders are computed in the browser.
 */

export type AdminResultState = "draft" | "published" | "voided";

/** One past change of a record, already described in plain language. */
export interface AdminHistoryEntryView {
  id: string;
  at: string;
  /** "Created as a draft", "Published", "Voided — Wrong sheet", … */
  summary: string;
  /** The shared admin account identifier (never a person's name), or null for system rows. */
  by: string | null;
}

/** Fields every result row shares. */
interface AdminResultBaseView {
  id: string;
  /** The record revision — sent back with every change (optimistic concurrency). */
  version: string;
  state: AdminResultState;
  departmentId: string;
  departmentName: string;
  adminNote: string;
  sourceKind: string;
  sourceReference: string;
  sourceDate: string;
  voidReason: string;
  voidedAt: string | null;
  publishedAt: string | null;
  updatedAt: string | null;
}

export interface AdminEventResultView extends AdminResultBaseView {
  eventSlug: string;
  position: number;
}
export interface AdminDancePlacingView extends AdminResultBaseView {
  position: number;
}
export interface AdminDancePointsView extends AdminResultBaseView {
  /** null when the stored value is not a valid 0–100 whole number (never counted). */
  points: number | null;
}
export interface AdminWinnerOnlyView extends AdminResultBaseView {
  trophy: string;
}

/** One department in a preview board. Ranks are standard competition ranks from the server. */
export interface AdminStandingView {
  departmentId: string;
  name: string;
  /** Published, active results only — what counts now. */
  rank: number;
  points: number;
  /** As if every draft were published (voided records never count). */
  draftRank: number;
  draftPoints: number;
}

/** The trophy outcome in display form (department names resolved on the server). */
export type AdminOutcomeView =
  | { kind: "no-result" }
  | { kind: "winner"; departmentIds: string[]; names: string[] }
  | { kind: "tie-pending"; tied: { id: string; name: string }[]; points: number }
  | {
      kind: "resolved-single" | "resolved-joint";
      departmentIds: string[];
      names: string[];
      tied: { id: string; name: string }[];
    };

export interface AdminTieDecisionView {
  id: string;
  /** updated_at — the version for publish / unpublish. */
  version: string;
  outcome: "single" | "joint";
  departmentNames: string[];
  tied: { name: string; points: number }[];
  reason: string;
  resolvedBy: string;
  resolvedAt: string;
  published: boolean;
  stale: boolean;
  supersededAt: string | null;
}

/** State of a points-based trophy (Technomedh, Cultural Events, Sports, Cultural Dance). */
export interface AdminResolvableTrophyView {
  /** Fingerprint of the current result set — sent back with a tie decision (never edited). */
  fingerprint: string;
  outcome: AdminOutcomeView;
  /** The current decision (valid or stale), if any. */
  current: AdminTieDecisionView | null;
  /** Earlier, superseded decisions, newest first. */
  superseded: AdminTieDecisionView[];
  /** Departments a decision may choose from (the tied first place), with their points. */
  tieChoices: { id: string; name: string; points: number }[];
}

export interface AdminEventGroupView {
  slug: string;
  name: string;
  results: AdminEventResultView[];
}

export interface AdminResultsSettingsView {
  publicLeaderboard: boolean;
  homepageSection: boolean;
  danceResults: boolean;
  dancePoints: boolean;
  /** updated_at of the settings row, or null when the row is missing. */
  version: string | null;
}

export interface AdminResultsView {
  settings: AdminResultsSettingsView;
  departments: { id: string; name: string }[];
  eventTrophies: Record<
    "technomedh" | "cultural-events" | "sports",
    AdminResolvableTrophyView & { events: AdminEventGroupView[]; standings: AdminStandingView[] }
  >;
  /** Results stored for events that are no longer in the inventory (unpublish / void only). */
  removedEventResults: AdminEventResultView[];
  dance: AdminResolvableTrophyView & {
    placings: AdminDancePlacingView[];
    points: AdminDancePointsView[];
    standings: AdminStandingView[];
  };
  winnerOnly: Record<
    "marchpast" | "best-ambience-decoration",
    { winnerName: string | null; results: AdminWinnerOnlyView[] }
  >;
  /**
   * The History tab's (server-filtered) changes. null = not loaded for this tab; "unavailable" =
   * the read failed.
   */
  history: AdminHistoryView | "unavailable" | null;
}

export interface AdminHistoryView {
  filter: { area: string | null; event: string | null };
  /** A read hit its row limit, so older changes are not listed. */
  truncated: boolean;
  entries: (AdminHistoryEntryView & { area: string; subject: string })[];
}
