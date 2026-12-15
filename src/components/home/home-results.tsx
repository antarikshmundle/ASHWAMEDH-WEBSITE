import { unstable_rethrow } from "next/navigation";
import { CompactTrophyCard } from "@/components/sections/results/compact-trophy-card";
import { ArrowLink } from "@/components/ui/button";
import {
  loadHomepageResults,
  resultsLeaderboardVisible,
  type PublicHomepageResults,
  type PublicTrophyOutcome,
} from "@/lib/cms/results";
import { resultsCopy } from "@/lib/display";
import { TROPHIES, type TrophyId } from "@/lib/trophies";

/**
 * The trophies shown, in TROPHIES order. Cultural Dance is left out entirely while Dance Results
 * Visibility is OFF (U-19); a winner-only trophy is a single holder or "not announced".
 */
function homepageCards(
  data: PublicHomepageResults,
): { trophy: TrophyId; outcome: PublicTrophyOutcome }[] {
  return TROPHIES.flatMap((trophy): { trophy: TrophyId; outcome: PublicTrophyOutcome }[] => {
    switch (trophy) {
      case "technomedh":
      case "cultural-events":
      case "sports":
        return [{ trophy, outcome: data.winners[trophy] }];
      case "cultural-dance":
        return data.dance.visible ? [{ trophy, outcome: data.dance.outcome }] : [];
      case "marchpast":
      case "best-ambience-decoration": {
        const departmentId = data.winnerOnly[trophy];
        return [
          {
            trophy,
            outcome: departmentId
              ? ({ kind: "winner", departmentId } as const)
              : ({ kind: "no-result" } as const),
          },
        ];
      }
    }
  });
}

/**
 * The homepage is never broken by Results: a read failure is logged on the server and the section
 * is left out. Only the loaders are guarded; Next.js control-flow errors are rethrown.
 */
async function loadForHomepage(): Promise<{
  data: PublicHomepageResults | null;
  showLink: boolean;
}> {
  try {
    const [data, showLink] = await Promise.all([
      loadHomepageResults(),
      resultsLeaderboardVisible(),
    ]);
    return { data, showLink };
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `[cms] homepage results not shown: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    return { data: null, showLink: false };
  }
}

/**
 * Results & Trophy Winners (R2-6, U-9): immediately above the Campus Navigator (VenueMap), which is
 * unchanged. Renders nothing unless the admin's "Homepage section" switch is ON (the loader returns
 * null otherwise). Compact trophy cards only — no tables. "View Full Results" links to the canonical
 * /leaderboard and is shown only while that page is public (the same check as the footer link).
 */
export async function HomeResults() {
  const { data, showLink } = await loadForHomepage();
  if (!data) return null;
  const cards = homepageCards(data);
  return (
    <section
      data-vertical="brand"
      aria-labelledby="home-results-title"
      className="pb-16 md:pb-20 lg:pb-28"
    >
      <div className="container-site">
        <div
          data-home-panel
          className="rounded-xl border border-line bg-surface/60 px-5 py-10 sm:px-8 md:py-12"
        >
          <h2 id="home-results-title" className="text-center type-h2 text-fg">
            {resultsCopy.homeTitle}
          </h2>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((card) => (
              <CompactTrophyCard key={card.trophy} trophy={card.trophy} outcome={card.outcome} />
            ))}
          </ul>
          {showLink && (
            <div className="mt-6 flex justify-center">
              <ArrowLink href="/leaderboard">{resultsCopy.viewFullResults}</ArrowLink>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
