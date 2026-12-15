import type { Metadata } from "next";
import { Trophy } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { ComingSoonPanel } from "@/components/sections/coming-soon-panel";
import { PageHeader } from "@/components/sections/page-header";
import { DanceResults } from "@/components/sections/results/dance-results";
import { TrophyBoard } from "@/components/sections/results/trophy-board";
import { WinnerOnlyCard } from "@/components/sections/results/winner-only-card";
import { loadPublicLeaderboardResults, type PublicLeaderboardResults } from "@/lib/cms/results";
import { placeholders } from "@/lib/display";
import { EVENT_POINT_TROPHIES, WINNER_ONLY_TROPHIES } from "@/lib/trophies";

export const metadata: Metadata = {
  title: "Leaderboard",
  description: "Official ASHWAMEDH 2026 results and rankings.",
  alternates: { canonical: "/leaderboard" },
};

/** Whether anything at all has been published (otherwise the empty state is shown). */
function hasPublishedResults(data: PublicLeaderboardResults): boolean {
  const boards = EVENT_POINT_TROPHIES.some(
    (t) =>
      data.boards[t].outcome.kind !== "no-result" ||
      data.boards[t].standings.some((s) => s.points > 0),
  );
  const dance =
    data.dance.visible &&
    (data.dance.placings.length > 0 ||
      data.dance.outcome.kind !== "no-result" ||
      (data.dance.standings ?? []).some((s) => s.points > 0));
  const winnerOnly = WINNER_ONLY_TROPHIES.some((t) => data.winnerOnly[t] !== null);
  return boards || dance || winnerOnly;
}

/**
 * Leaderboard — the canonical public Results & Trophy page (R2-6; there is no /results). Data comes
 * only from loadPublicLeaderboardResults(): published, active, valid records, while the admin keeps
 * "Public leaderboard" ON. Board order follows TROPHIES (Technomedh, Cultural Events, Cultural
 * Dance, Sports), then the winner-only trophies. Dance appears only while Dance Results Visibility
 * is ON; its points table only while the Dance Points System is ON. Hidden / not set up → a notice;
 * nothing published → empty state; read error → an error notice (never stale or invented
 * results). Loading: loading.tsx.
 */
export default async function LeaderboardPage() {
  let data: PublicLeaderboardResults | null = null;
  let failed = false;
  try {
    data = await loadPublicLeaderboardResults();
  } catch (error) {
    // Next.js control-flow errors are rethrown; only a loader / database error shows the notice.
    unstable_rethrow(error);
    console.error(`[cms] reading the leaderboard failed: ${(error as Error).message}`);
    failed = true;
  }
  const icon = <Trophy aria-hidden strokeWidth={1.5} className="size-5 text-fg-muted" />;
  return (
    <>
      <PageHeader title="Leaderboard" />
      <div data-vertical="brand" className="container-site max-w-5xl pb-16 lg:pb-24">
        {failed ? (
          <p
            role="alert"
            className="rounded-xl border border-accent bg-surface-2 px-5 py-6 text-center type-body text-fg"
          >
            The leaderboard could not be loaded right now. Please try again later.
          </p>
        ) : !data ? (
          <ComingSoonPanel icon={icon}>{placeholders.leaderboard}</ComingSoonPanel>
        ) : !hasPublishedResults(data) ? (
          <ComingSoonPanel icon={icon}>{placeholders.leaderboardEmpty}</ComingSoonPanel>
        ) : (
          <div className="flex flex-col gap-12 lg:gap-16">
            <TrophyBoard trophy="technomedh" board={data.boards.technomedh} />
            <TrophyBoard trophy="cultural-events" board={data.boards["cultural-events"]} />
            <DanceResults dance={data.dance} />
            <TrophyBoard trophy="sports" board={data.boards.sports} />
            <div className="grid gap-4 sm:grid-cols-2">
              {WINNER_ONLY_TROPHIES.map((trophy) => (
                <WinnerOnlyCard
                  key={trophy}
                  trophy={trophy}
                  departmentId={data.winnerOnly[trophy]}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
