import type { Metadata } from "next";
import Link from "next/link";
import { CmsUnavailable, PublishingNotice } from "@/components/admin/cms-notices";
import { TeamManager } from "@/components/admin/team-manager";
import { requireAdmin } from "@/lib/admin/auth";
import { listTeamDirectoryForAdmin, type AdminTeamDirectory } from "@/lib/cms/team-directory";
import { FILE_RULES } from "@/lib/cms/upload-policy";

export const metadata: Metadata = { title: "Team" };

/**
 * Leadership & Team Directory: Higher Authorities and the Ashwamedh Team — profiles, authorized
 * photos, enable / disable, order and the directory's visibility.
 */
export default async function AdminTeamPage() {
  await requireAdmin();
  let directory: AdminTeamDirectory | null | undefined;
  try {
    directory = await listTeamDirectoryForAdmin();
  } catch (error) {
    console.error(`[cms] loading the team failed: ${(error as Error).message}`);
  }
  return (
    <div>
      <Link
        href="/admin"
        className="inline-flex min-h-11 items-center type-meta text-fg-secondary hover:text-fg"
      >
        ← Dashboard
      </Link>
      <h1 className="mt-2 type-h2 text-fg">Team</h1>
      <p className="mt-2 type-body-sm text-fg-secondary">
        The Leadership &amp; Team Directory: Higher Authorities and the Ashwamedh Team, as
        officially announced. A photo only with its recorded official authorization. No personal
        phone numbers or email addresses.
      </p>
      <PublishingNotice />
      {directory === undefined && <CmsUnavailable />}
      {directory === null && (
        <p
          role="alert"
          className="mt-6 rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          The team directory is not set up in the database yet. Apply the Phase 10.6 and team
          directory migrations, then reload.
        </p>
      )}
      {directory && (
        <TeamManager
          directory={{ visible: directory.visible, version: directory.visibilityVersion }}
          maxBytes={FILE_RULES["team-image"].maxBytes}
          types={[...FILE_RULES["team-image"].types]}
          members={directory.members.map((m) => ({
            id: m.id,
            version: m.updated_at,
            profileType: m.profile_type === "authority" ? "authority" : "team",
            authorityTier: m.authority_tier ?? "",
            name: m.name,
            role: m.role,
            groupLabel: m.group_label,
            description: m.description ?? "",
            status: m.status === "published" ? "published" : "draft",
            photoUrl: m.photoUrl,
            photoAlt: m.photoAlt ?? "",
            photoAuthorization: m.photo_authorization ?? "",
            sourceKind: m.source_kind,
            sourceReference: m.source_reference,
            sourceDate: m.source_date,
          }))}
        />
      )}
    </div>
  );
}
