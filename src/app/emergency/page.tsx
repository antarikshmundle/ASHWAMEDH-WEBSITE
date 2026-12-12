import type { Metadata } from "next";
import { PhoneOff } from "lucide-react";
import { ComingSoonPanel } from "@/components/sections/coming-soon-panel";
import { EmergencyContacts } from "@/components/sections/emergency-contacts";
import { PageHeader } from "@/components/sections/page-header";
import {
  fallbackEmergency,
  loadEmergencyContacts,
  type PublicEmergency,
} from "@/lib/cms/emergency";
import { placeholders } from "@/lib/display";

export const metadata: Metadata = {
  title: "Emergency Contacts",
  description: "National emergency helplines and ASHWAMEDH 2026 festival emergency contacts.",
  alternates: { canonical: "/emergency" },
};

/**
 * Emergency Contacts: National Emergency Helplines first, then Festival Emergency Contacts —
 * enabled contacts only, while the admin keeps the section visible. If the contacts cannot be
 * read, the verified national helplines from the repository are shown with a notice, so the page
 * never goes blank. Loading: loading.tsx.
 */
export default async function EmergencyPage() {
  let contacts: PublicEmergency | null;
  let failed = false;
  try {
    contacts = await loadEmergencyContacts();
  } catch (error) {
    console.error(`[cms] reading the emergency contacts failed: ${(error as Error).message}`);
    contacts = fallbackEmergency();
    failed = true;
  }
  return (
    <>
      <PageHeader title="Emergency Contacts" />
      <div data-vertical="brand" className="container-site max-w-6xl pb-16 lg:pb-24">
        {failed && (
          <p
            role="alert"
            className="mb-8 rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
          >
            The festival emergency contacts could not be loaded right now. The national emergency
            helplines below always apply — in a life-threatening emergency, call 112.
          </p>
        )}
        {contacts ? (
          <EmergencyContacts contacts={contacts} />
        ) : (
          <ComingSoonPanel
            icon={<PhoneOff aria-hidden strokeWidth={1.5} className="size-5 text-fg-muted" />}
          >
            {placeholders.emergencyHidden}
          </ComingSoonPanel>
        )}
      </div>
    </>
  );
}
