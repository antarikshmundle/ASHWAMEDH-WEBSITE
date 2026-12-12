import type { Metadata } from "next";
import Link from "next/link";
import { CmsUnavailable, PublishingNotice } from "@/components/admin/cms-notices";
import { LeaderboardManager } from "@/components/admin/leaderboard-manager";
import { eventInventory } from "@/data/events";
import { requireAdmin } from "@/lib/admin/auth";
import {
  buildPublicLeaderboard,
  listLeaderboardForAdmin,
  verticalOfEvent,
  type AdminLeaderboard,
} from "@/lib/cms/leaderboard";
import {
  ENTRANT_TYPES,
  isEntrantType,
  isTied,
  rankEntrants,
  type EntrantType,
  type LeaderboardEntrant,
} from "@/lib/leaderboard";
import type { AdminPreviewRow } from "@/types/admin-leaderboard";

export const metadata: Metadata = { title: "Leaderboard" };

/**
 * Leaderboard: participants / teams, event results with points, publication, the page's
 * visibility, and a ranking preview (everything vs. what the public sees now) before publishing.
 */
export default async function AdminLeaderboardPage() {
  await requireAdmin();
  let data: AdminLeaderboard | null | undefined;
  try {
    data = await listLeaderboardForAdmin();
  } catch (error) {
    console.error(`[cms] loading the leaderboard failed: ${(error as Error).message}`);
  }
  return (
    <div>
      <Link
        href="/admin"
        className="inline-flex min-h-11 items-center type-meta text-fg-secondary hover:text-fg"
      >
        ← Dashboard
      </Link>
      <h1 className="mt-2 type-h2 text-fg">Leaderboard</h1>
      <p className="mt-2 type-body-sm text-fg-secondary">
        Official results only, each with its source. Rankings are calculated from the points — they
        are never typed in. Participants, teams and results stay hidden until you publish them, and
        the whole page stays hidden until you show it. No phone numbers or e-mail addresses.
      </p>
      <PublishingNotice />
      {data === undefined && <CmsUnavailable />}
      {data === null && (
        <p
          role="alert"
          className="mt-6 rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          The leaderboard is not set up in the database yet. Apply the leaderboard migration, then
          reload. Until then the public page stays hidden.
        </p>
      )}
      {data && <Manager data={data} />}
    </div>
  );
}

function Manager({ data }: { data: AdminLeaderboard }) {
  const resultCount = new Map<string, number>();
  for (const r of data.results)
    resultCount.set(r.entrant_id, (resultCount.get(r.entrant_id) ?? 0) + 1);

  const all: LeaderboardEntrant[] = data.entrants
    .filter((e) => isEntrantType(e.entrant_type))
    .map((e) => ({
      id: e.id,
      type: e.entrant_type as EntrantType,
      name: e.name,
      affiliation: e.affiliation,
    }));
  const allResults = data.results.map((r) => ({
    entrantId: r.entrant_id,
    eventSlug: r.event_slug,
    points: r.points,
  }));
  const publicData = data.visible
    ? buildPublicLeaderboard(data.entrants, data.results)
    : { entrants: [], results: [] };

  const preview = Object.fromEntries(
    ENTRANT_TYPES.map((type) => {
      const rows = rankEntrants(all, allResults, type, { kind: "overall" }, verticalOfEvent);
      const live = new Map(
        rankEntrants(
          publicData.entrants,
          publicData.results,
          type,
          { kind: "overall" },
          verticalOfEvent,
        ).map((r) => [r.entrant.id, r]),
      );
      return [
        type,
        rows.map((r): AdminPreviewRow => ({
          rank: r.rank,
          tied: isTied(rows, r),
          name: r.entrant.name,
          affiliation: r.entrant.affiliation,
          points: r.points,
          events: r.events,
          publicRank: live.get(r.entrant.id)?.rank ?? null,
          publicPoints: live.get(r.entrant.id)?.points ?? null,
        })),
      ];
    }),
  ) as Record<EntrantType, AdminPreviewRow[]>;

  return (
    <LeaderboardManager
      settings={{ visible: data.visible, version: data.visibilityVersion }}
      entrants={data.entrants
        .filter((e) => isEntrantType(e.entrant_type))
        .map((e) => ({
          id: e.id,
          version: e.updated_at,
          entrantType: e.entrant_type as EntrantType,
          name: e.name,
          affiliation: e.affiliation ?? "",
          published: e.is_published,
          resultCount: resultCount.get(e.id) ?? 0,
        }))}
      results={data.results.map((r) => ({
        id: r.id,
        version: r.updated_at,
        entrantId: r.entrant_id,
        eventSlug: r.event_slug,
        points: r.points,
        note: r.note ?? "",
        published: r.is_published,
        sourceKind: r.source_kind,
        sourceReference: r.source_reference,
        sourceDate: r.source_date,
      }))}
      events={eventInventory.map((e) => ({ slug: e.slug, name: e.name, vertical: e.category }))}
      preview={preview}
    />
  );
}
