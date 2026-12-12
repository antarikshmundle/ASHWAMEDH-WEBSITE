import type { Metadata } from "next";
import { Trophy } from "lucide-react";
import { ComingSoonPanel } from "@/components/sections/coming-soon-panel";
import { LeaderboardBoard } from "@/components/sections/leaderboard-board";
import { PageHeader } from "@/components/sections/page-header";
import { loadLeaderboard, type PublicLeaderboard } from "@/lib/cms/leaderboard";
import { formatIstInstant, parseInstant } from "@/lib/countdown";
import { placeholders } from "@/lib/display";

export const metadata: Metadata = {
  title: "Leaderboard",
  description: "Official ASHWAMEDH 2026 results and rankings.",
  alternates: { canonical: "/leaderboard" },
};

/**
 * Leaderboard (Feature 4): published results only, while the admin keeps the page visible. Ranks
 * are calculated from the points. Hidden / not set up → a notice; nothing published → empty state;
 * read error → an error notice (never stale or invented results). Loading: loading.tsx.
 */
export default async function LeaderboardPage() {
  let data: PublicLeaderboard | null = null;
  let failed = false;
  try {
    data = await loadLeaderboard();
  } catch (error) {
    console.error(`[cms] reading the leaderboard failed: ${(error as Error).message}`);
    failed = true;
  }
  const updated = data?.lastUpdated ? parseInstant(data.lastUpdated) : null;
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
        ) : data.results.length === 0 ? (
          <ComingSoonPanel icon={icon}>{placeholders.leaderboardEmpty}</ComingSoonPanel>
        ) : (
          <>
            {updated !== null && (
              <p className="mb-6 text-center type-meta text-fg-muted">
                Results last updated {formatIstInstant(updated)}
              </p>
            )}
            <LeaderboardBoard
              entrants={data.entrants}
              results={data.results}
              events={data.events}
            />
          </>
        )}
      </div>
    </>
  );
}
