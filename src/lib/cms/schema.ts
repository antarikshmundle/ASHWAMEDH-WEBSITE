/**
 * CMS row shapes and constants (Phase 10.2) — mirror of supabase/migrations/*.sql.
 * Event identity is not here: it stays in src/data/events/inventory.ts.
 */
import type { ContentSource, Participation, RegistrationStatus } from "@/types/festival";

export const CMS_TABLES = {
  events: "events_content",
  coordinators: "event_coordinators",
  files: "cms_files",
  tickets: "cms_upload_tickets",
  settings: "festival_settings",
  gallery: "gallery_items",
  team: "team_members",
  teamDirectory: "team_directory_settings",
  emergencyContacts: "emergency_contacts",
  emergencySettings: "emergency_settings",
  leaderboardSettings: "leaderboard_settings",
  leaderboardEntrants: "leaderboard_entrants",
  leaderboardResults: "leaderboard_results",
  helpDeskSettings: "help_desk_settings",
  helpRequests: "help_requests",
  feedbackSettings: "feedback_settings",
  feedbackEntries: "feedback_entries",
  certificateSettings: "certificate_settings",
  certificates: "certificates",
  lostFoundSettings: "lost_found_settings",
  lostFoundItems: "lost_found_items",
  lostFoundClaims: "lost_found_claims",
  lostFoundHistory: "lost_found_history",
  sponsorCategories: "sponsor_categories",
  sponsors: "sponsors",
  settingsRevisions: "festival_settings_revisions",
  /** Phase 0: fixed-window rate-limit counters (only through the cms_*rate_limit* functions). */
  rateLimits: "cms_rate_limits",
  /** Results & Trophy (R2): see supabase/migrations/20261218120000_cms_results_trophies.sql. */
  resultsSettings: "results_settings",
  eventResults: "event_results",
  dancePlacings: "dance_placings",
  dancePoints: "dance_points",
  winnerOnlyResults: "winner_only_results",
  /** Written ONLY through public.cms_record_tie_resolution (plus is_published / stale_at updates). */
  tieResolutions: "trophy_tie_resolutions",
  /** Read-only for the application: written exclusively by the database audit triggers. */
  resultsHistory: "results_history",
  /** Registration modes and the Department President directory (20261219120000_cms_registration.sql). */
  registrationSettings: "registration_settings",
  eventRegistrationModes: "event_registration_modes",
  departmentPresidents: "department_presidents",
} as const;

export const BUCKETS = {
  documents: "ashwamedh-documents",
  images: "ashwamedh-images",
} as const;
export type Bucket = (typeof BUCKETS)[keyof typeof BUCKETS];

/** Private bucket for signed direct uploads awaiting validation (Phase 10.4); never in cms_files. */
export const STAGING_BUCKET = "ashwamedh-staging";

export type FileCategory = "document" | "event-image" | "gallery-image" | "team-image" | "logo";

/** events_content — editable content for one frozen event slug. NULL = not officially known. */
export interface EventContentRow {
  event_slug: string;
  description: string[] | null;
  rules: string[] | null;
  eligibility: string[] | null;
  participation: Participation | null;
  team_size: string | null;
  registration_fee: string | null;
  event_date: string | null;
  event_time: string | null;
  venue: string | null;
  image_file_id: string | null;
  image_path: string | null;
  guidelines_file_id: string | null;
  guidelines_url: string | null;
  registration_status: RegistrationStatus;
  registration_url: string | null;
  registration_deadline: string | null;
  /**
   * Structured start / end (Phase 0, timestamptz). Absent (undefined) before the timestamp
   * migration and in revisions saved before it — cms_restore_event then keeps the current value.
   * The public site shows the free-text event_date / event_time as the official wording; these
   * only drive the event countdown (Feature 3).
   */
  starts_at?: string | null;
  ends_at?: string | null;
  source_kind: ContentSource["kind"] | null;
  source_reference: string | null;
  source_date: string | null;
}

/** event_coordinators — several per event, ordered by sort_order. */
export interface CoordinatorRow {
  event_slug: string;
  name: string;
  designation: string | null;
  phone: string | null;
  email: string | null;
  sort_order: number;
}

/** cms_files — metadata; the bytes live in Supabase Storage. */
export interface FileRow {
  id: string;
  bucket: Bucket;
  path: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  category: FileCategory;
  alt_text: string | null;
  /** Images only (Phase 10.4, D6); NULL for documents. */
  width?: number | null;
  height?: number | null;
}

export type TicketStatus = "issued" | "processing" | "finalized" | "failed";

/** cms_upload_tickets — one signed direct upload (Phase 10.4, D1). */
export interface UploadTicketRow {
  id: string;
  /** NULL for gallery tickets (Phase 10.6), sponsor logos and team photos. */
  event_slug: string | null;
  kind: "image" | "guidelines" | "gallery" | "sponsor-logo" | "team-photo";
  object_path: string;
  original_name: string;
  declared_type: string;
  declared_size: number;
  status: TicketStatus;
  issued_at: string;
  expires_at: string;
  processing_at: string | null;
  finished_at: string | null;
  file_id: string | null;
  failure: string | null;
}

/** The columns of a file that the public site needs. */
export type FileRef = Pick<FileRow, "bucket" | "path"> & { alt_text?: string | null };

/** Content row with its coordinators and linked files, as the public reader selects it. */
export interface EventContentRecord extends EventContentRow {
  event_coordinators: Omit<CoordinatorRow, "event_slug">[] | null;
  guidelines_file: FileRef | null;
  image_file: FileRef | null;
}

/** PostgREST select for EventContentRecord (embedded coordinators and files). */
export const EVENT_CONTENT_SELECT = [
  "*",
  "event_coordinators(name,designation,phone,email,sort_order)",
  "guidelines_file:cms_files!events_content_guidelines_file_id_fkey(bucket,path)",
  "image_file:cms_files!events_content_image_file_id_fkey(bucket,path,alt_text)",
].join(",");

/** Cache tags for public reads (src/lib/cms/events.ts) and their invalidation (revalidate.ts). */
export const EVENTS_TAG = "cms:events";
export const eventTag = (slug: string) => `cms:event:${slug}`;
/** Festival settings (Phase 10.5): contact, social links, Cultural Night dates, schedule, taglines. */
export const SETTINGS_TAG = "cms:settings";
/** Gallery and Team (Phase 10.6). The team tag also covers the directory's visibility and photos. */
export const GALLERY_TAG = "cms:gallery";
export const TEAM_TAG = "cms:team";
/** Sponsors & Partners (homepage section): categories, sponsors and their logos. */
export const SPONSORS_TAG = "cms:sponsors";
/** Emergency Contacts (/emergency): contacts and the section's visibility. */
export const EMERGENCY_TAG = "cms:emergency";
/** Leaderboard (/leaderboard and its footer link): entrants, results and the page's visibility. */
export const LEADERBOARD_TAG = "cms:leaderboard";

/** Help Desk (/help-desk): ONLY the "accepting requests" switch. Requests themselves are never cached. */
export const HELP_DESK_TAG = "cms:help-desk";

/** Feedback (/feedback): the "accepting feedback" switch and PUBLISHED entries only. */
export const FEEDBACK_TAG = "cms:feedback";

/** Certificates: ONLY the verification switch (footer link, page state). Records are never cached. */
export const CERTIFICATES_TAG = "cms:certificates";

/**
 * Lost & Found (/lost-found): the "accepting submissions" switch and the APPROVED items' public
 * columns only. Reports, contact details and claims are never cached.
 */
export const LOST_FOUND_TAG = "cms:lost-found";

/**
 * Results & Trophy (R2) — result DATA: the PUBLIC projection of published, active results and
 * current published tie decisions (leaderboard, homepage section, event-detail winners). Admin data
 * (notes, evidence, reasons, changed_by, history) is never read through this tag.
 */
export const RESULTS_TAG = "cms:results";

/**
 * Results & Trophy (R2) — the four visibility SWITCHES only (results_settings). Kept apart from
 * RESULTS_TAG because the footer (root layout, every page) reads the "Public leaderboard" switch:
 * a result write must not expire every page of the site. A switch change expires both tags
 * (expireResultsSettings).
 */
export const RESULTS_SETTINGS_TAG = "cms:results-settings";

/**
 * Registration (event pages): the global mode, per-event modes and the PUBLISHED department
 * presidents only. Unpublished entries are never read through this tag.
 */
export const REGISTRATION_TAG = "cms:registration";
