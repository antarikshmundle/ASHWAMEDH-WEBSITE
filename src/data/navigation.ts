export interface NavItem {
  label: string;
  href: string;
  /** Route prefixes that mark this item active (docs/ux/navigation.md). */
  match?: readonly string[];
}

/** Primary navigation — exact reference order (OD-09, OD-10, OD-15). */
export const primaryNav: readonly NavItem[] = [
  { label: "Home", href: "/" },
  {
    label: "Events",
    href: "/events",
    match: ["/events", "/technomedh", "/cultural", "/sports"],
  },
  { label: "Cultural Night", href: "/cultural-night" },
  { label: "Schedule", href: "/schedule" },
  { label: "Gallery", href: "/gallery" },
  { label: "Team", href: "/team" },
  { label: "About", href: "/about" },
  { label: "Contact", href: "/contact" },
];

/** Footer "Quick Links" — reference order; Team and Venue not added (OD-09, OD-10). */
export const footerQuickLinks: readonly NavItem[] = [
  { label: "Home", href: "/" },
  { label: "Events", href: "/events" },
  { label: "Cultural Night", href: "/cultural-night" },
  { label: "Schedule", href: "/schedule" },
  { label: "Gallery", href: "/gallery" },
  { label: "About", href: "/about" },
  { label: "Contact", href: "/contact" },
];

/**
 * Small legal line in the footer (Phase 0, owner-approved Privacy link). Kept apart from the
 * Quick Links, which stay exactly as in the locked reference (OD-09).
 */
export const footerLegalLinks: readonly NavItem[] = [{ label: "Privacy", href: "/privacy" }];

/**
 * Emergency Contacts (/emergency): linked from the footer's Contact column (every page, so it is
 * one scroll away on mobile) and from the Contact page — not a Quick Link (OD-09 stays unchanged).
 */
export const emergencyLink: NavItem = { label: "Emergency Contacts", href: "/emergency" };

/**
 * Help Desk (/help-desk): ways to get help and, once every security prerequisite is met, the help
 * request form. Footer Contact column and the Contact page — not a Quick Link (OD-09 unchanged).
 */
export const helpDeskLink: NavItem = { label: "Help Desk", href: "/help-desk" };

/**
 * Feedback (/feedback): the feedback form (once every security prerequisite is met) and published
 * feedback. Footer Contact column (under Help Desk) and the Contact page — not a Quick Link (OD-09).
 */
export const feedbackLink: NavItem = { label: "Feedback", href: "/feedback" };
export const lostFoundLink: NavItem = { label: "Lost & Found", href: "/lost-found" };

/**
 * Certificate verification (/verify-certificate): listed in the footer's Events column only while
 * verification is available (prerequisites met and switched on) — like the Leaderboard link, never a
 * link to a page that cannot verify anything. Not a Quick Link (OD-09).
 */
export const verifyCertificateLink: NavItem = {
  label: "Verify a certificate",
  href: "/verify-certificate",
};

/**
 * Leaderboard (/leaderboard): listed in the footer's Events column only while the admin keeps the
 * leaderboard visible — never a dead link to an empty page; Quick Links stay unchanged (OD-09).
 */
export const leaderboardLink: NavItem = { label: "Leaderboard", href: "/leaderboard" };

/**
 * Call-to-action buttons (OD-12, owner 2026-12-16: the festival is live, so the pre-launch
 * "Coming Soon" status is replaced by active links). Navbar (desktop + mobile menu) and hero.
 */
export const headerCta: NavItem = leaderboardLink;
export const heroCta: NavItem = { label: "Explore Events", href: "/events" };

export function isActive(pathname: string, item: NavItem): boolean {
  if (item.href === "/") return pathname === "/";
  const prefixes = item.match ?? [item.href];
  // Segment-exact match, so "/cultural" never matches "/cultural-night".
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}
