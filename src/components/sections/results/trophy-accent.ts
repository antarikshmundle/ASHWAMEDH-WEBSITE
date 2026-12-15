import type { TrophyId } from "@/lib/trophies";

/**
 * The design-system accent context (`data-vertical`) of each trophy's public block, so components use
 * the context accent tokens (`accent.*`) and never hard-coded vertical colours. Trophies without a
 * vertical of their own use the brand accent.
 */
export const TROPHY_ACCENT: Record<TrophyId, "technomedh" | "cultural" | "sports" | "brand"> = {
  technomedh: "technomedh",
  "cultural-events": "cultural",
  "cultural-dance": "cultural",
  sports: "sports",
  marchpast: "brand",
  "best-ambience-decoration": "brand",
};
