import type { Metadata } from "next";
import Link from "next/link";
import { CmsUnavailable } from "@/components/admin/cms-notices";
import { FeedbackManager } from "@/components/admin/feedback-manager";
import { requireAdmin } from "@/lib/admin/auth";
import { listFeedbackForAdmin, type AdminFeedback } from "@/lib/cms/feedback";
import { toFeedbackView } from "@/lib/cms/feedback-view";
import { REQUIREMENT_LABELS } from "@/lib/cms/help-desk-view";
import { publicWritesStatus } from "@/lib/security/public-write";

export const metadata: Metadata = { title: "Feedback" };

/**
 * Feedback: the public form's switch and every entry. Private by default — an entry is shown on
 * /feedback only after its author allowed it and an administrator reviewed and published it.
 */
export default async function AdminFeedbackPage() {
  await requireAdmin();
  let data: AdminFeedback | null | undefined;
  try {
    data = await listFeedbackForAdmin();
  } catch (error) {
    console.error(`[cms] loading the feedback failed: ${(error as Error).message}`);
  }
  const missing = publicWritesStatus().missing.map((m) => REQUIREMENT_LABELS[m]);
  return (
    <div>
      <Link
        href="/admin"
        className="inline-flex min-h-11 items-center type-meta text-fg-secondary hover:text-fg"
      >
        ← Dashboard
      </Link>
      <h1 className="mt-2 type-h2 text-fg">Feedback</h1>
      <p className="mt-2 type-body-sm text-fg-secondary">
        Ratings and optional comments sent from /feedback. No names or contact details are
        collected. Feedback is private: publish a comment only if its author allowed it, after
        checking it contains no personal information. Comments cannot be edited — publish them as
        written or not at all.
      </p>
      {data === undefined && <CmsUnavailable />}
      {data === null && (
        <p
          role="alert"
          className="mt-6 rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          Feedback is not set up in the database yet. Apply the Feedback migration, then reload.
          Until then the public form stays closed and nothing is published.
        </p>
      )}
      {data && (
        <FeedbackManager
          settings={{ accepting: data.accepting, version: data.settingsVersion, missing }}
          entries={data.entries.map(toFeedbackView)}
        />
      )}
    </div>
  );
}
