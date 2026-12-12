import { ExternalLink, Phone, PhoneCall, ShieldAlert } from "lucide-react";
import { ComingSoonPanel } from "@/components/sections/coming-soon-panel";
import { CONTACT_TYPE_LABELS, type ContactType } from "@/lib/emergency";
import { placeholders } from "@/lib/display";
import type {
  PublicEmergency,
  PublicEmergencyContact,
  PublicEmergencyGroup,
} from "@/lib/cms/emergency";

/**
 * Emergency Contacts (/emergency): National Emergency Helplines first (accent frame, "National
 * helpline" badge), then Festival Emergency Contacts (neutral frame, "Festival" badge), so the two
 * are never confused. Every card has a large Call Now link built from the digits only. Only the
 * contacts given are shown — there are no placeholder people or numbers.
 */

const INTRO: Record<ContactType, string> = {
  national:
    "Government of India emergency helplines, verified against official sources. In a life-threatening emergency, call 112.",
  festival: "Official contacts of the ASHWAMEDH 2026 organisers for help during the festival.",
};

function ContactCard({
  contact,
  type,
  category,
}: {
  contact: PublicEmergencyContact;
  type: ContactType;
  category: string;
}) {
  const national = type === "national";
  return (
    <li
      className={`flex flex-col gap-3 rounded-xl border bg-surface p-5 ${national ? "border-accent/55" : "border-line"}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`rounded-full border px-2.5 py-0.5 type-micro ${national ? "border-accent/55 text-accent" : "border-line-control text-fg-secondary"}`}
        >
          {national ? "National helpline" : "Festival"}
        </span>
        <span className="type-micro text-fg-muted">{category}</span>
      </div>
      <div>
        <h4 className="type-title text-fg">{contact.name}</h4>
        {contact.designation && (
          <p className="type-body-sm text-fg-secondary">{contact.designation}</p>
        )}
      </div>
      <p className="flex items-center gap-2 type-h3 text-fg tabular-nums">
        <Phone aria-hidden strokeWidth={1.75} className="size-5 shrink-0 text-accent" />
        {contact.phone}
      </p>
      {contact.description && (
        <p className="type-body-sm text-fg-secondary">{contact.description}</p>
      )}
      <div className="mt-auto flex flex-col gap-2 pt-1">
        <a
          href={contact.telHref}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-md bg-accent-strong px-4 type-button text-on-accent transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <PhoneCall aria-hidden strokeWidth={1.75} className="size-4" />
          Call Now
          <span className="sr-only">
            : {contact.name}, {contact.phone}
          </span>
        </a>
        {contact.sourceUrl && (
          <a
            href={contact.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 w-fit items-center gap-1.5 type-meta text-fg-muted hover:text-fg hover:underline hover:underline-offset-4"
          >
            Official source
            <ExternalLink aria-hidden className="size-3.5" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
      </div>
    </li>
  );
}

function Groups({ type, groups }: { type: ContactType; groups: PublicEmergencyGroup[] }) {
  return (
    <div className="mt-6 flex flex-col gap-8">
      {groups.map((group) => (
        <div key={group.category}>
          <h3 className="type-label text-fg-secondary">{group.label}</h3>
          <ul className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {group.contacts.map((contact) => (
              <ContactCard key={contact.id} contact={contact} type={type} category={group.label} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function TypeSection({
  type,
  groups,
  empty,
}: {
  type: ContactType;
  groups: PublicEmergencyGroup[];
  empty: string;
}) {
  const id = `${type}-emergency-title`;
  return (
    <section aria-labelledby={id} className={type === "festival" ? "mt-14" : undefined}>
      <h2 id={id} className="flex items-center gap-2 type-h2 text-fg">
        {type === "national" && (
          <ShieldAlert aria-hidden strokeWidth={1.75} className="size-6 shrink-0 text-accent" />
        )}
        {CONTACT_TYPE_LABELS[type]}
      </h2>
      <p className="mt-2 max-w-3xl type-body text-fg-secondary">{INTRO[type]}</p>
      {groups.length > 0 ? (
        <Groups type={type} groups={groups} />
      ) : (
        <div className="mt-6">
          <ComingSoonPanel
            icon={<Phone aria-hidden strokeWidth={1.5} className="size-5 text-fg-muted" />}
          >
            {empty}
          </ComingSoonPanel>
        </div>
      )}
    </section>
  );
}

export function EmergencyContacts({ contacts }: { contacts: PublicEmergency }) {
  return (
    <>
      {contacts.national.length > 0 && (
        <TypeSection type="national" groups={contacts.national} empty="" />
      )}
      <TypeSection
        type="festival"
        groups={contacts.festival}
        empty={placeholders.festivalEmergency}
      />
    </>
  );
}
