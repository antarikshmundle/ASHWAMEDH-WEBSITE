/** Event verticals that have event listings. Cultural Night is a showcase, not a listing (OD-14). */
export type EventVertical = "technomedh" | "cultural" | "sports";

/** All four festival verticals (used for theming and the overview cards). */
export type Vertical = EventVertical | "cultural-night";

export type Department =
  | "Mechanical Engineering"
  | "Aeronautical Engineering"
  | "Chemical Engineering"
  | "Biotechnology"
  | "Electrical Engineering"
  /** Former label (pre-INV-03); kept for compatibility, no live event uses it. */
  | "Electrical Engineering / E&P"
  | "Civil Engineering"
  | "Computer Technology"
  | "Computer Science Engineering"
  | "Information Technology"
  | "Electronics and Telecommunication"
  | "Electronics and Communication"
  | "Industrial IOT"
  | "Robotics and AI"
  | "First Year"
  | "AI & DS";

/**
 * Frozen official identity of an event (master prompt §6; names per OD-01/OD-02).
 * The slug is explicit — never derived at runtime — so a public URL cannot change by accident.
 */
export interface EventIdentity {
  /** Permanent URL slug (docs/ux/sitemap-and-routes.md §3). */
  slug: string;
  name: string;
  category: EventVertical;
  /** `null` for Sports (not department events). */
  department: Department | null;
  /**
   * Former slugs of this event after an official rename; each permanently redirects to `slug`
   * (docs/ux/sitemap-and-routes.md §3). Only real former URLs belong here.
   */
  legacySlugs?: readonly string[];
}

/**
 * Registration lifecycle. Exact values may be refined in Phase 6;
 * until official forms exist every event is "not-open".
 */
export type RegistrationStatus = "not-open" | "open" | "closed";

export interface Coordinator {
  name: string;
  /** Official role, e.g. "Faculty Coordinator" — only as supplied. */
  designation?: string | null;
  /** Validated like festival contacts (src/lib/contact.ts); anything else fails the build. */
  phone: string | null;
  email: string | null;
}

/** How an event is entered: one person, a team, or either (stated by the official source). */
export type Participation = "individual" | "team" | "individual-or-team";

/** Where official event details came from. Required for every details entry — never invent. */
export interface ContentSource {
  kind: "official-pdf" | "official-form" | "owner-confirmed";
  /** PDF file name, form title, or who confirmed it. */
  reference: string;
  /** Date the content was entered, as YYYY-MM-DD. */
  date: string;
}

/**
 * Official details for one event, exactly as its official source states them.
 * Anything the source does not state is omitted (→ `null`), never guessed.
 */
export interface EventDetailsInput {
  source: ContentSource;
  /** About tab, one string per paragraph. */
  description?: readonly string[];
  /** Path under /images/events/, or an uploaded image's Storage URL (src/lib/media.ts). */
  image?: string;
  /** Official alt text for that image (admin-entered); omitted = decorative (alt=""). */
  imageAlt?: string;
  rules?: readonly string[];
  /** Eligibility tab, one string per paragraph. */
  eligibility?: readonly string[];
  participation?: Participation;
  /** Official wording for the "Team Size" chip, e.g. "2–4 members". */
  teamSize?: string;
  registrationFee?: string;
  date?: string;
  time?: string;
  venue?: string;
  coordinators?: readonly Coordinator[];
  /** Official event PDF: an https:// URL or a /docs/… path (D7-8; anything else fails the build). */
  pdf?: string;
  /** Official Google Form — https://docs.google.com/forms/… or https://forms.gle/… (D7-1). */
  registrationLink?: string;
  /** Official wording, shown only while registration is open (D7-5). */
  registrationDeadline?: string;
  /** Defaults to "not-open"; "open" requires a valid registrationLink (D7-3). */
  status?: RegistrationStatus;
  /**
   * Structured start / end (zoned timestamps, entered in IST by the admin) for the event countdown
   * (Feature 3). The free-text `date` / `time` above stay the official wording.
   */
  startsAt?: string;
  endsAt?: string;
}

/**
 * Event data model (master prompt §11, Phase 6): frozen identity + official details.
 * Every unknown is `null` — never a placeholder string. Display wording for nulls lives in
 * src/lib/display.ts.
 */
export interface EventRecord extends Omit<EventIdentity, "legacySlugs"> {
  description: string[] | null;
  image: string | null;
  /** Alt text of the image; `null` when there is none (the image is decorative). */
  imageAlt: string | null;
  rules: string[] | null;
  eligibility: string[] | null;
  participation: Participation | null;
  teamSize: string | null;
  registrationFee: string | null;
  date: string | null;
  time: string | null;
  venue: string | null;
  coordinators: Coordinator[] | null;
  pdf: string | null;
  registrationLink: string | null;
  registrationDeadline: string | null;
  status: RegistrationStatus;
  /** Canonical UTC ISO, or `null` (no countdown). An end is kept only with a valid, earlier start. */
  startsAt: string | null;
  endsAt: string | null;
}
