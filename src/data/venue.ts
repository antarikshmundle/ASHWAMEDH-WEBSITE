/**
 * Campus / venue access (OD-06 exception, approved 2026-10-10; embedded on owner request
 * 2026-12-09). The existing PCE Campus Navigator is embedded in the Campus Map section and linked
 * out — it is not rebuilt here. Event venues stay unmapped until official.
 */
export const venue = {
  /** Deployed PCE Campus Navigator (separate project). Embedded, and opened in a new tab. */
  campusNavigatorUrl: "https://pce-campus-navigator.vercel.app",
  campusNavigatorLabel: "Open Campus Navigator",
  /** Accessible name of the embedded map frame. */
  campusNavigatorTitle: "PCE Campus Navigator — interactive campus map",
} as const;
