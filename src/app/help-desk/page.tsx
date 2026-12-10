import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import {
  ArrowRight,
  CalendarClock,
  Mail,
  MapPin,
  MessageSquareOff,
  PhoneCall,
  Ticket,
} from "lucide-react";
import type { ReactNode } from "react";
import { ComingSoonPanel } from "@/components/sections/coming-soon-panel";
import { HelpDeskForm, type HelpDeskEventGroup } from "@/components/sections/help-desk-form";
import { PageHeader } from "@/components/sections/page-header";
import { eventInventory } from "@/data/events";
import { emergencyLink } from "@/data/navigation";
import { privacyNotice } from "@/data/privacy";
import { verticals } from "@/data/verticals";
import { helpDeskFormState } from "@/lib/cms/help-desk";
import { placeholders } from "@/lib/display";

export const metadata: Metadata = {
  title: "Help Desk",
  description: "Where to find help for ASHWAMEDH 2026, and how to send a help request.",
  alternates: { canonical: "/help-desk" },
};

/**
 * Help Desk (Feature 5): where to find help (links to the site's existing official pages only),
 * then the request form — shown only while every security prerequisite is met and the
 * administrator accepts requests; otherwise a notice. No request is ever shown publicly.
 * Rendered per request: the prerequisites are runtime settings.
 */
export default async function HelpDeskPage() {
  await connection();
  const form = await helpDeskFormState();
  const eventGroups: HelpDeskEventGroup[] = verticals
    .map((v) => ({
      label: v.shortName,
      events: eventInventory
        .filter((e) => e.category === v.id)
        .map((e) => ({ slug: e.slug, name: e.name })),
    }))
    .filter((g) => g.events.length > 0);

  return (
    <>
      <PageHeader title="Help Desk" />
      <div data-vertical="brand" className="container-site max-w-4xl pb-16 lg:pb-24">
        <section aria-labelledby="help-find">
          <h2 id="help-find" className="type-h3 text-fg">
            Find help
          </h2>
          <ul className="mt-5 grid gap-3 sm:grid-cols-2">
            <HelpCard
              href={emergencyLink.href}
              title={emergencyLink.label}
              icon={<PhoneCall aria-hidden strokeWidth={1.75} className="size-5 text-accent" />}
              urgent
            >
              In a life-threatening emergency, call 112. National helplines and festival emergency
              contacts.
            </HelpCard>
            <HelpCard
              href="/contact"
              title="Official contacts"
              icon={<Mail aria-hidden strokeWidth={1.75} className="size-5 text-accent" />}
            >
              The festival&apos;s official contact details.
            </HelpCard>
            <HelpCard
              href="/events"
              title="Events"
              icon={<Ticket aria-hidden strokeWidth={1.75} className="size-5 text-accent" />}
            >
              Each event page lists its official details as they are published.
            </HelpCard>
            <HelpCard
              href="/venue"
              title="Venue and campus"
              icon={<MapPin aria-hidden strokeWidth={1.75} className="size-5 text-accent" />}
            >
              Campus and venue information.
            </HelpCard>
            <HelpCard
              href="/schedule"
              title="Schedule"
              icon={<CalendarClock aria-hidden strokeWidth={1.75} className="size-5 text-accent" />}
            >
              Festival dates and timings, once released.
            </HelpCard>
          </ul>
        </section>

        <section aria-labelledby="help-request" className="mt-12 lg:mt-16">
          <h2 id="help-request" className="type-h3 text-fg">
            Send a help request
          </h2>
          <div className="mt-5">
            {form.open && privacyNotice ? (
              <div className="rounded-xl border border-line bg-surface p-5 sm:p-8">
                <HelpDeskForm noticeVersion={privacyNotice.version} eventGroups={eventGroups} />
              </div>
            ) : (
              <ComingSoonPanel
                icon={
                  <MessageSquareOff
                    aria-hidden
                    strokeWidth={1.5}
                    className="size-5 text-fg-muted"
                  />
                }
              >
                {placeholders.helpDeskClosed}
              </ComingSoonPanel>
            )}
          </div>
        </section>
      </div>
    </>
  );
}

function HelpCard({
  href,
  title,
  icon,
  urgent = false,
  children,
}: {
  href: string;
  title: string;
  icon: ReactNode;
  urgent?: boolean;
  children: ReactNode;
}) {
  return (
    <li>
      <Link
        href={href}
        className={`group flex h-full min-h-11 items-start gap-4 rounded-xl border bg-surface p-4 transition-colors hover:bg-surface-2 sm:p-5 ${urgent ? "border-accent" : "border-line hover:border-line-control"}`}
      >
        <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full border border-line-control">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 type-title text-fg">
            {title}
            <ArrowRight
              aria-hidden
              className="size-4 text-fg-muted transition-transform motion-safe:group-hover:translate-x-0.5"
            />
          </span>
          <span className="mt-1 block type-body-sm text-fg-muted">{children}</span>
        </span>
      </Link>
    </li>
  );
}
