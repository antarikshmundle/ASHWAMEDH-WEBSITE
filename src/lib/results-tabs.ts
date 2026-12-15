/**
 * Tabs of the Results & Trophies admin screen (/admin/results). A plain shared module (no
 * "use client"): the server page validates `?tab=` with it and the client screen renders the tab
 * bar from it. Functions exported from a "use client" module become client references and cannot
 * be called by a Server Component, so this list must not live in the client component.
 */

export const RESULTS_TABS = [
  { id: "technomedh", label: "Technomedh" },
  { id: "cultural-events", label: "Cultural Events" },
  { id: "cultural-dance", label: "Cultural Dance" },
  { id: "sports", label: "Sports" },
  { id: "marchpast", label: "Marchpast" },
  { id: "best-ambience-decoration", label: "Best Ambience Decoration" },
  { id: "visibility", label: "Visibility" },
  { id: "history", label: "History" },
  { id: "removed-events", label: "Removed events" },
] as const;

export type ResultsTab = (typeof RESULTS_TABS)[number]["id"];

export const DEFAULT_RESULTS_TAB: ResultsTab = "technomedh";

export const isResultsTab = (value: unknown): value is ResultsTab =>
  RESULTS_TABS.some((t) => t.id === value);

/** The tab to show for a `?tab=` value: a known tab, else Technomedh. */
export const resolveResultsTab = (value: unknown): ResultsTab =>
  isResultsTab(value) ? value : DEFAULT_RESULTS_TAB;
