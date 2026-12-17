import { pdfHref, registrationHref } from "@/lib/safe-url";
import type { EventRecord, Participation } from "@/types/festival";

/**
 * The only place placeholder wording lives (docs/ux/states-and-ctas.md).
 * TBA → short facts · Coming Soon → content blocks · Registration Opening Soon → registration CTA only.
 */
export const TBA = "TBA";
export const REGISTRATION_OPENING_SOON = "Registration Opening Soon";

/** Shown on event detail while registration is not publicly open (departmental shortlisting). */
export const REGISTRATION_PROCESS =
  "Registration process: participation is subject to departmental shortlisting. Shortlisted students complete the official registration form — contact your department or the event coordinator for details.";

/** Schedule status line; the second part is shown in the brand accent (reference panel 06). */
export const scheduleStatus = { lead: "Schedule", accent: "Releasing Soon" } as const;

/** Content-block placeholders, one sentence each (state table). */
export const placeholders = {
  /** Contact-president mode before the department's president is published (registration). */
  presidentContact: "The department president's contact details will be added soon.",
  description: "Details coming soon.",
  rules: "Rules will be published with the official event PDF.",
  eligibility: "Eligibility details coming soon.",
  venue: "Venue will be announced.",
  coordinator: "Coordinator details will be announced.",
  gallery: "Gallery coming soon.",
  team: "Organising committee will be announced.",
  festivalEmergency: "Festival emergency contacts will be announced.",
  emergencyHidden: "Emergency contacts will be published here.",
  leaderboard: "The leaderboard will be published once official results are announced.",
  leaderboardEmpty: "No results have been published yet.",
  certificatesUnavailable: "Certificate verification is not available yet.",
  feedbackClosed:
    "Online feedback is not open right now. For questions or problems, please use the Help Desk.",
  lostFoundClosed:
    "Online Lost & Found reports and claims are not open right now. Please use the official contacts on the Contact page.",
  lostFoundEmpty: "No items are listed right now.",
  helpDeskClosed:
    "Online help requests are not open yet. Please use the official contacts on the Contact page.",
  privacy:
    "The privacy notice is being finalised. No form on this website collects personal information until it is published.",
} as const;

/**
 * Public Results & Trophy wording (R2-6). Trophy names are NOT here: they come from TROPHY_LABELS
 * (working labels, U-12 open). Strings under `pendingOwnerWording` depend on owner decisions that are
 * still open; they are kept together so they can be confirmed or replaced in one place.
 */
export const resultsCopy = {
  notAnnounced: "Result not announced yet.",
  holder: "Trophy holder",
  winner: "Winner",
  nextPlaces: "Next places",
  standingsCaption: (trophy: string) => `${trophy} — department standings`,
  dancePointsCaption: "Cultural Dance points — department standings",
  placings: "Placings",
  noPlacings: "No placings announced yet.",
  noPoints: "No points yet",
  points: (n: number) => `${n} ${n === 1 ? "point" : "points"}`,
  eventWinners: "Winners",
  /** Homepage section (U-9) and its link to the canonical /leaderboard page. */
  homeTitle: "Results & Trophy Winners",
  viewFullResults: "View Full Results",
  pendingOwnerWording: {
    /**
     * Public text while first place is tied and undecided (U-5, U-15). Wording proposed in the R2 plan
     * §D; the admin page currently tells the admin the public sees “awaiting decision”.
     */
    awaitingConfirmation: "Result awaiting confirmation",
    tiedBetween: "First place is tied between",
    /** U-24 OPEN: public wording of a joint award recorded by the admin after a tie. */
    jointHolders: "Joint trophy holders",
  },
} as const;

/** A short factual value, or "TBA". */
export function fact(value: string | null | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : TBA;
}

/** A venue, or "Venue TBA" where the value stands alone without a label (schedule rows). */
export function venueFact(venue: string | null): string {
  const trimmed = venue?.trim();
  return trimmed ? trimmed : `Venue ${TBA}`;
}

/** "Date & Time" chip: one "TBA" when both are unknown. */
export function dateTime(date: string | null, time: string | null): string {
  const parts = [date?.trim(), time?.trim()].filter(Boolean);
  return parts.length ? parts.join(" · ") : TBA;
}

const participationLabels: Record<Participation, string> = {
  individual: "Individual",
  team: "Team",
  "individual-or-team": "Individual / Team",
};

/** Participation as stated by the official source — never derived from the team size. */
export function participationLabel(participation: Participation | null): string {
  return participation ? participationLabels[participation] : TBA;
}

export type RegistrationState =
  | { kind: "opening-soon"; label: string }
  | { kind: "open"; label: string; href: string }
  | { kind: "closed"; label: string };

/**
 * Primary CTA state (docs/ux/event-discovery.md §8). Open only when the status is "open" and
 * the link is a valid official Google Form (D7-3); anything else shows "Registration Opening Soon"
 * (defensive fallback, D7-2 — buildEvent already rejects such data).
 */
export function registrationState(
  event: Pick<EventRecord, "registrationLink" | "status">,
): RegistrationState {
  if (event.status === "closed") return { kind: "closed", label: "Registration Closed" };
  const href = registrationHref(event.registrationLink);
  if (event.status === "open" && href) {
    return { kind: "open", label: "Register Now", href };
  }
  return { kind: "opening-soon", label: REGISTRATION_OPENING_SOON };
}

export type PdfState = { kind: "available"; href: string } | { kind: "coming-soon"; label: string };

/** Guidelines PDF CTA: available only for a safe PDF link (D7-8); otherwise "Coming Soon". */
export function pdfState(pdf: string | null): PdfState {
  const href = pdfHref(pdf);
  return href
    ? { kind: "available", href }
    : { kind: "coming-soon", label: "Guidelines PDF Coming Soon" };
}
