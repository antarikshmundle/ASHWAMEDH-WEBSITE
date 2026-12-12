import type {
  ContentSource,
  Coordinator,
  EventDetailsInput,
  EventIdentity,
  EventRecord,
} from "@/types/festival";
import { contactHref } from "@/lib/contact";
import { countdownWindow } from "@/lib/countdown";
import { pdfHref, registrationHref } from "@/lib/safe-url";

const SOURCE_KINDS: readonly ContentSource["kind"][] = [
  "official-pdf",
  "official-form",
  "owner-confirmed",
];

/** A trimmed value, or `null` when missing or blank. */
function text(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** Trimmed, non-blank items, or `null` when none remain. */
function list(values: readonly string[] | undefined): string[] | null {
  const items = (values ?? []).map((v) => v.trim()).filter(Boolean);
  return items.length ? items : null;
}

function coordinatorList(
  slug: string,
  values: readonly Coordinator[] | undefined,
): Coordinator[] | null {
  const items = (values ?? []).flatMap((c) => {
    const name = text(c.name);
    if (!name) return [];
    const phone = text(c.phone ?? undefined);
    const email = text(c.email ?? undefined);
    if (phone && !contactHref("phone", phone))
      throw new Error(`Event "${slug}": coordinator phone "${phone}" is not a valid phone number.`);
    if (email && !contactHref("email", email))
      throw new Error(
        `Event "${slug}": coordinator email "${email}" is not a valid email address.`,
      );
    return [{ name, designation: text(c.designation ?? undefined), phone, email }];
  });
  return items.length ? items : null;
}

/** Every details entry must say where its content came from ("never invent" guard). */
function assertSource(slug: string, source: ContentSource | undefined): void {
  const valid =
    !!source &&
    SOURCE_KINDS.includes(source.kind) &&
    !!text(source.reference) &&
    /^\d{4}-\d{2}-\d{2}$/.test(source.date);
  if (!valid) {
    throw new Error(
      `Event details for "${slug}" need a source: { kind, reference, date: "YYYY-MM-DD" }.`,
    );
  }
}

/**
 * A link that must be safe when given (D7-1, D7-8, D7-9): blank → `null`; a non-blank value
 * the policy rejects fails the build instead of shipping a broken or unsafe link (D7-2).
 */
function safeLink(
  slug: string,
  field: string,
  value: string | undefined,
  toHref: (value: string) => string | null,
  rule: string,
): string | null {
  const given = text(value);
  if (!given) return null;
  const href = toHref(given);
  if (!href) throw new Error(`Event "${slug}": ${field} "${given}" is not allowed — ${rule}.`);
  return href;
}

/**
 * Resolves one event: frozen identity + its official details (if any).
 * Pure — it never adds content. Omitted or blank values become `null`, and registration stays
 * "not-open" by default. Registration and PDF links are validated (Phase 7): an unsafe link, or
 * `status: "open"` without a valid registration link, fails the build (D7-2, D7-3).
 */
export function buildEvent(identity: EventIdentity, details?: EventDetailsInput): EventRecord {
  if (details) assertSource(identity.slug, details.source);
  const d: Partial<EventDetailsInput> = details ?? {};
  const { slug } = identity;

  const registrationLink = safeLink(
    slug,
    "registrationLink",
    d.registrationLink,
    registrationHref,
    "use an official Google Form (https://docs.google.com/forms/… or https://forms.gle/…)",
  );
  const pdf = safeLink(slug, "pdf", d.pdf, pdfHref, "use an https:// URL or a /docs/… path");
  const status = d.status ?? "not-open";
  if (status === "open" && !registrationLink) {
    throw new Error(`Event "${slug}": status "open" needs a valid registrationLink.`);
  }

  const image = text(d.image);
  const { startsAt, endsAt } = eventWindow(slug, d.startsAt, d.endsAt);
  return {
    slug: identity.slug,
    name: identity.name,
    category: identity.category,
    department: identity.department,
    description: list(d.description),
    image,
    imageAlt: image ? text(d.imageAlt) : null,
    rules: list(d.rules),
    eligibility: list(d.eligibility),
    participation: d.participation ?? null,
    teamSize: text(d.teamSize),
    registrationFee: text(d.registrationFee),
    date: text(d.date),
    time: text(d.time),
    venue: text(d.venue),
    coordinators: coordinatorList(slug, d.coordinators),
    pdf,
    registrationLink,
    registrationDeadline: text(d.registrationDeadline),
    status,
    startsAt,
    endsAt,
  };
}

/**
 * The event's countdown window as canonical ISO. The admin and the database already refuse bad
 * ranges, so an unusable value here means corrupted data: it is dropped with a warning (no
 * countdown) instead of failing the whole build — the free-text date and time still show.
 */
function eventWindow(
  slug: string,
  startsAt: string | undefined,
  endsAt: string | undefined,
): { startsAt: string | null; endsAt: string | null } {
  if (startsAt === undefined && endsAt === undefined) return { startsAt: null, endsAt: null };
  const window = countdownWindow(startsAt, endsAt);
  if (!window) {
    console.warn(`[events] "${slug}": ignoring an unusable start / end time (no countdown).`);
    return { startsAt: null, endsAt: null };
  }
  return {
    startsAt: new Date(window.start).toISOString(),
    endsAt: window.end === null ? null : new Date(window.end).toISOString(),
  };
}
