import type { Metadata } from "next";
import Link from "next/link";
import { CmsUnavailable } from "@/components/admin/cms-notices";
import { HelpDeskManager } from "@/components/admin/help-desk-manager";
import { requireAdmin } from "@/lib/admin/auth";
import { listHelpDeskForAdmin, type AdminHelpDesk } from "@/lib/cms/help-desk";
import { REQUIREMENT_LABELS, toHelpRequestView } from "@/lib/cms/help-desk-view";
import { publicWritesStatus } from "@/lib/security/public-write";

export const metadata: Metadata = { title: "Help Desk" };

/**
 * Help Desk: the public form's switch and every request (personal data — this page only). The
 * form stays closed while any security prerequisite is unmet, whatever the switch says.
 */
export default async function AdminHelpDeskPage() {
  await requireAdmin();
  let data: AdminHelpDesk | null | undefined;
  try {
    data = await listHelpDeskForAdmin();
  } catch (error) {
    console.error(`[cms] loading the help desk failed: ${(error as Error).message}`);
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
      <h1 className="mt-2 type-h2 text-fg">Help Desk</h1>
      <p className="mt-2 type-body-sm text-fg-secondary">
        Requests sent from /help-desk. They contain personal data (names, e-mail addresses, phone
        numbers): use them only to answer the request, and never copy them anywhere public. Replies
        are sent from your own e-mail or phone — the website sends nothing itself.
      </p>
      {data === undefined && <CmsUnavailable />}
      {data === null && (
        <p
          role="alert"
          className="mt-6 rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          The Help Desk is not set up in the database yet. Apply the Help Desk migration, then
          reload. Until then the public form stays closed.
        </p>
      )}
      {data && (
        <HelpDeskManager
          settings={{ accepting: data.accepting, version: data.settingsVersion, missing }}
          requests={data.requests.map(toHelpRequestView)}
        />
      )}
    </div>
  );
}
