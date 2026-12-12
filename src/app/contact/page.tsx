import type { Metadata } from "next";
import { ArrowLink } from "@/components/ui/button";
import { emergencyLink, feedbackLink, helpDeskLink, lostFoundLink } from "@/data/navigation";
import { ContactList } from "@/components/ui/contact-list";
import { loadFestivalSettings } from "@/lib/cms/settings";
import { PageHeader } from "@/components/sections/page-header";

export const metadata: Metadata = {
  title: "Contact",
  alternates: { canonical: "/contact" },
};

/** Contact (docs/ux/page-structures.md): all details TBA. Help requests go through /help-desk. */
export default async function ContactPage() {
  const { contact } = await loadFestivalSettings();
  return (
    <>
      <PageHeader title="Contact" />
      <div data-vertical="brand" className="container-site max-w-3xl pb-16 lg:pb-24">
        <ContactList variant="cards" contact={contact} />
        <div className="mt-8 flex flex-wrap justify-center gap-x-8 gap-y-2">
          <ArrowLink href={emergencyLink.href}>{emergencyLink.label}</ArrowLink>
          <ArrowLink href={helpDeskLink.href}>{helpDeskLink.label}</ArrowLink>
          <ArrowLink href={feedbackLink.href}>{feedbackLink.label}</ArrowLink>
          <ArrowLink href={lostFoundLink.href}>{lostFoundLink.label}</ArrowLink>
          <ArrowLink href="/venue">Campus and venue information</ArrowLink>
        </div>
      </div>
    </>
  );
}
