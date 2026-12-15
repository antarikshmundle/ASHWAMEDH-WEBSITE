import type { Metadata } from "next";
import Link from "next/link";
import { CmsUnavailable, PublishingNotice } from "@/components/admin/cms-notices";
import { ResultsManager } from "@/components/admin/results-manager";
import { requireAdmin } from "@/lib/admin/auth";
import {
  listResultsForAdmin,
  listResultsHistoryForAdmin,
  type AdminResults,
} from "@/lib/cms/results";
import {
  buildResultsAdminView,
  historyTablesFor,
  parseHistoryFilter,
  type HistoryFilter,
  type HistoryInput,
} from "@/lib/cms/results-admin-view";
import { resolveResultsTab } from "@/lib/results-tabs";

export const metadata: Metadata = { title: "Results & Trophies" };

/** Rows read per history table for the History tab (each row's own history loads on demand). */
const HISTORY_LIMIT = 500;

/** The History tab's rows: one read per needed table, newest first, filtered on the server. */
async function readHistory(filter: HistoryFilter): Promise<HistoryInput | "unavailable"> {
  try {
    const tables = historyTablesFor(filter);
    const reads = await Promise.all(
      (tables ?? [undefined]).map((tableName) =>
        listResultsHistoryForAdmin({ tableName, limit: HISTORY_LIMIT }),
      ),
    );
    if (reads.some((r) => r === null)) return "unavailable";
    const rows = reads
      .flatMap((r) => r!)
      .sort((a, b) => Number(b.id) - Number(a.id))
      .slice(0, HISTORY_LIMIT);
    return { rows, filter, truncated: reads.some((r) => r!.length >= HISTORY_LIMIT) };
  } catch (error) {
    console.error(`[cms] loading the results history failed: ${(error as Error).message}`);
    return "unavailable";
  }
}

/**
 * Results & Trophies (R2-5): six separate trophy dashboards, the four visibility switches and the
 * read-only history. Data comes from the R2-3 services; every change goes through the Server
 * Actions in ./actions.ts. The legacy /admin/leaderboard stays untouched (U-7).
 */
export default async function AdminResultsPage({ searchParams }: PageProps<"/admin/results">) {
  await requireAdmin();
  const { tab: requested, area, event } = await searchParams;
  const tab = resolveResultsTab(requested);

  let data: AdminResults | null | undefined;
  try {
    data = await listResultsForAdmin();
  } catch (error) {
    console.error(`[cms] loading the results failed: ${(error as Error).message}`);
  }
  const history =
    data && tab === "history" ? await readHistory(parseHistoryFilter(area, event)) : undefined;

  return (
    <div>
      <Link
        href="/admin"
        className="inline-flex min-h-11 items-center type-meta text-fg-secondary hover:text-fg"
      >
        ← Dashboard
      </Link>
      <h1 className="mt-2 type-h2 text-fg">Results &amp; Trophies</h1>
      <p className="mt-2 type-body-sm text-fg-secondary">
        Official department results for the six trophies, each kept separate. Totals, ranks and
        trophy holders are calculated from the published results — they are never typed in. Every
        result starts as a draft and is published on its own. Results are never deleted: unpublish
        hides one, void retires it for good.
      </p>
      <p className="mt-2 type-meta text-fg-muted">
        Trophy names are working labels until the official names are confirmed.
      </p>
      <PublishingNotice />
      {data === undefined && <CmsUnavailable />}
      {data === null && (
        <p
          role="alert"
          className="mt-6 rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          Results are not set up in the database yet. The Results migration has to be applied
          (separate approval) before results can be entered. Nothing is shown publicly until then.
        </p>
      )}
      {data && <ResultsManager view={buildResultsAdminView(data, history)} tab={tab} />}
    </div>
  );
}
