import { PageHeader } from "@/components/sections/page-header";

/**
 * Loading state of the Leaderboard: the title and neutral outlines. No names, ranks or points —
 * nothing that could be mistaken for a result.
 */
export default function LeaderboardLoading() {
  return (
    <>
      <PageHeader title="Leaderboard" />
      <div className="container-site max-w-5xl pb-16 lg:pb-24">
        <p role="status" className="sr-only">
          Loading the leaderboard…
        </p>
        <div aria-hidden className="flex flex-col gap-3">
          <span className="h-24 w-full rounded-xl border border-line bg-surface" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <span key={i} className="h-28 rounded-xl border border-line bg-surface" />
            ))}
          </div>
          <span className="h-64 w-full animate-pulse rounded-xl border border-line bg-surface motion-reduce:animate-none" />
        </div>
      </div>
    </>
  );
}
