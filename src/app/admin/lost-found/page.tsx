import type { Metadata } from "next";
import Link from "next/link";
import { CmsUnavailable } from "@/components/admin/cms-notices";
import { LostFoundManager } from "@/components/admin/lost-found-manager";
import { requireAdmin } from "@/lib/admin/auth";
import { REQUIREMENT_LABELS } from "@/lib/cms/help-desk-view";
import { listLostFoundForAdmin, type AdminLostFound } from "@/lib/cms/lost-found";
import { retentionSummary, toLostFoundViews } from "@/lib/cms/lost-found-view";
import { loadFestivalSettings } from "@/lib/cms/settings";
import { publicWritesStatus } from "@/lib/security/public-write";

export const metadata: Metadata = { title: "Lost & Found" };

/**
 * Lost & Found (Feature 8): the switch, then every report with its private details, the public
 * listing text, claims and history. Contact details and notes are admin-only.
 */
export default async function AdminLostFoundPage() {
  await requireAdmin();
  let data: AdminLostFound | null | undefined;
  try {
    data = await listLostFoundForAdmin();
  } catch (error) {
    console.error(`[cms] loading Lost & Found failed: ${(error as Error).message}`);
  }
  const missing = publicWritesStatus().missing.map((m) => REQUIREMENT_LABELS[m]);
  const { festivalEndsAt } = await loadFestivalSettings();
  return (
    <div>
      <Link
        href="/admin"
        className="inline-flex min-h-11 items-center type-meta text-fg-secondary hover:text-fg"
      >
        ← Dashboard
      </Link>
      <h1 className="mt-2 type-h2 text-fg">Lost &amp; Found</h1>
      <p className="mt-2 type-body-sm text-fg-secondary">
        Reports and claims sent from /lost-found. Nothing a reporter or claimant typed is ever shown
        publicly: approving a report means writing a short public title, an approximate location and
        (optionally) a safe description. Leave out names, phone, roll or ID numbers and any detail
        only the owner would know — claimants should be able to describe it to prove the item is
        theirs.
      </p>
      {data === undefined && <CmsUnavailable />}
      {data === null && (
        <p
          role="alert"
          className="mt-6 rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          Lost &amp; Found is not set up in the database yet. Apply the Lost &amp; Found migration,
          then reload. Until then the public forms stay closed and nothing is listed.
        </p>
      )}
      {data && (
        <LostFoundManager
          settings={{
            accepting: data.accepting,
            version: data.settingsVersion,
            missing,
            retention: retentionSummary(festivalEndsAt),
          }}
          items={toLostFoundViews(data.items, data.claims, data.history)}
        />
      )}
    </div>
  );
}
