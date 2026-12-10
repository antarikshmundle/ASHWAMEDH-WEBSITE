import type { Metadata } from "next";
import { UsersRound } from "lucide-react";
import { ComingSoonPanel } from "@/components/sections/coming-soon-panel";
import { PageHeader } from "@/components/sections/page-header";
import { TeamDirectory } from "@/components/sections/team-directory";
import { loadTeamDirectory } from "@/lib/cms/team-directory";
import { placeholders } from "@/lib/display";

export const metadata: Metadata = {
  title: "Team",
  alternates: { canonical: "/team" },
};

/**
 * Leadership & Team Directory (OD-09 Team page): Higher Authorities, then the Ashwamedh Team —
 * published (enabled) profiles only. Coming Soon while the admin has hidden the directory or
 * nothing is published. No placeholder people. Loading: loading.tsx; errors: app/error.tsx.
 */
export default async function TeamPage() {
  const directory = await loadTeamDirectory();
  const hasProfiles =
    directory !== null && (directory.authorities.length > 0 || directory.teamGroups.length > 0);
  return (
    <>
      <PageHeader title="Team" />
      <div className="container-site max-w-5xl pb-16 lg:pb-24">
        {hasProfiles ? (
          <TeamDirectory directory={directory} />
        ) : (
          <ComingSoonPanel
            icon={<UsersRound aria-hidden strokeWidth={1.5} className="size-5 text-fg-muted" />}
          >
            {placeholders.team}
          </ComingSoonPanel>
        )}
      </div>
    </>
  );
}
