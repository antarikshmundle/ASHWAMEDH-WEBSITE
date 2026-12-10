import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { CalendarDays, MapPin, PackageSearch, Search } from "lucide-react";
import { ComingSoonPanel } from "@/components/sections/coming-soon-panel";
import { LostFoundClaimForm, LostFoundReportForm } from "@/components/sections/lost-found-forms";
import { PageHeader } from "@/components/sections/page-header";
import { privacyNotice } from "@/data/privacy";
import { loadLostFoundListing, lostFoundFormState } from "@/lib/cms/lost-found";
import { placeholders } from "@/lib/display";
import {
  ITEM_STATUSES,
  LOST_FOUND_CATEGORIES,
  LOST_FOUND_LIMITS,
  REPORT_TYPES,
  filterListing,
  isItemId,
  itemStatusLabel,
  lostFoundCategoryLabel,
  parseListingFilters,
  type PublicLostFoundItem,
} from "@/lib/lost-found";

export const metadata: Metadata = {
  title: "Lost & Found",
  description: "Items lost and found at ASHWAMEDH 2026, and how to report or claim one.",
  alternates: { canonical: "/lost-found" },
  // Listings change daily and are not useful in search engines.
  robots: { index: false, follow: true },
};

const DATE = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const formatDate = (iso: string) => DATE.format(new Date(`${iso}T00:00:00Z`));
const control =
  "mt-1.5 block h-11 w-full rounded-md border border-line-control bg-base px-3 type-body text-fg";

/**
 * Lost & Found (Feature 8): approved items (public fields only: title, category, approximate
 * location, date, safe description, status) in separate Lost and Found lists with search and
 * filters (a plain GET form), the claim form for one listed item (?claim=<id>) and the report form.
 * The forms appear only while every security prerequisite is met and the administrator accepts
 * submissions. Nothing a reporter or claimant typed is ever shown. Rendered per request.
 */
export default async function LostFoundPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const params = await searchParams;
  const form = await lostFoundFormState();
  let items: PublicLostFoundItem[] = [];
  let listingFailed = false;
  try {
    items = await loadLostFoundListing();
  } catch (error) {
    listingFailed = true;
    console.error(`[cms] ${(error as Error).message}`);
  }
  const filters = parseListingFilters(params);
  const shown = filterListing(items, filters);
  const filtering = !!(filters.q || filters.type || filters.category || filters.status);
  const open = form.open && !!privacyNotice;
  const claimId = typeof params.claim === "string" && isItemId(params.claim) ? params.claim : null;
  const claimItem = claimId ? items.find((i) => i.id === claimId) : undefined;

  return (
    <>
      <PageHeader title="Lost & Found" />
      <div data-vertical="brand" className="container-site max-w-5xl pb-16 lg:pb-24">
        <p className="max-w-3xl type-body text-fg-secondary">
          Items reported lost or found at ASHWAMEDH 2026, as listed by the organisers. Listings show
          only a general description and area — never names or contact details. To claim an item,
          describe details that are not listed; the organisers check them before handing anything
          over.
        </p>

        {claimId && (
          <section
            id="claim"
            aria-labelledby="lf-claim"
            className="mt-8 rounded-xl border border-accent bg-surface p-5 sm:p-8"
          >
            {claimItem && claimItem.status !== "returned" ? (
              <>
                <h2 id="lf-claim" className="type-h3 text-fg">
                  {claimItem.type === "found" ? "Claim" : "I found"}: {claimItem.title}
                </h2>
                <p className="mt-2 type-body-sm text-fg-muted">
                  {lostFoundCategoryLabel(claimItem.category)} · {claimItem.location} ·{" "}
                  {formatDate(claimItem.date)}
                </p>
                <div className="mt-5">
                  {open && privacyNotice ? (
                    <LostFoundClaimForm
                      noticeVersion={privacyNotice.version}
                      itemId={claimItem.id}
                      itemType={claimItem.type}
                    />
                  ) : (
                    <p className="type-body text-fg-secondary">{placeholders.lostFoundClosed}</p>
                  )}
                </div>
              </>
            ) : (
              <>
                <h2 id="lf-claim" className="type-h3 text-fg">
                  This item is not available
                </h2>
                <p className="mt-2 type-body text-fg-secondary">
                  It may have been returned or removed from the listing.{" "}
                  <Link
                    href="/lost-found"
                    className="text-fg underline underline-offset-4 hover:text-accent"
                  >
                    See all items
                  </Link>
                  .
                </p>
              </>
            )}
          </section>
        )}

        <section aria-labelledby="lf-search" className="mt-10">
          <h2 id="lf-search" className="sr-only">
            Search the listings
          </h2>
          <form
            role="search"
            method="get"
            action="/lost-found"
            className="grid gap-4 rounded-xl border border-line bg-surface p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-[2fr_1fr_1fr_1fr_auto] lg:items-end"
          >
            <div>
              <label htmlFor="lf-q" className="type-label text-fg-secondary">
                Search
              </label>
              <input
                id="lf-q"
                name="q"
                type="search"
                maxLength={LOST_FOUND_LIMITS.query}
                defaultValue={filters.q}
                placeholder="e.g. wallet, bottle"
                className={control}
              />
            </div>
            <FilterSelect
              id="lf-type"
              name="type"
              label="Type"
              value={filters.type}
              all="Lost and found"
              options={REPORT_TYPES}
            />
            <FilterSelect
              id="lf-category"
              name="category"
              label="Category"
              value={filters.category}
              all="All categories"
              options={LOST_FOUND_CATEGORIES}
            />
            <FilterSelect
              id="lf-status"
              name="status"
              label="Status"
              value={filters.status}
              all="All statuses"
              options={ITEM_STATUSES}
            />
            <div className="flex items-center gap-3">
              <button
                type="submit"
                className="inline-flex h-11 items-center gap-2 rounded-md bg-accent-strong px-5 type-button text-on-accent transition-colors hover:bg-accent"
              >
                <Search aria-hidden className="size-4" />
                Search
              </button>
              {filtering && (
                <Link
                  href="/lost-found"
                  className="inline-flex min-h-11 items-center type-meta text-fg-secondary hover:text-fg"
                >
                  Clear
                </Link>
              )}
            </div>
          </form>
          {!listingFailed && items.length > 0 && (
            <p role="status" className="mt-3 type-meta text-fg-muted">
              {filtering
                ? `${shown.length} of ${items.length} items match.`
                : `${items.length} items listed.`}
            </p>
          )}
        </section>

        {listingFailed || items.length === 0 ? (
          <div className="mt-8">
            <ComingSoonPanel
              icon={
                <PackageSearch aria-hidden strokeWidth={1.5} className="size-5 text-fg-muted" />
              }
            >
              {listingFailed
                ? "The listing is not available right now. Please try again later."
                : placeholders.lostFoundEmpty}
            </ComingSoonPanel>
          </div>
        ) : (
          REPORT_TYPES.filter((t) => !filters.type || filters.type === t.value).map((t) => {
            const list = shown.filter((i) => i.type === t.value);
            return (
              <section key={t.value} aria-labelledby={`lf-${t.value}`} className="mt-10">
                <h2 id={`lf-${t.value}`} className="type-h3 text-fg">
                  {t.value === "lost" ? "Lost items" : "Found items"}
                </h2>
                {list.length === 0 ? (
                  <p className="mt-3 type-body-sm text-fg-muted">
                    {filtering ? "No items match your search." : "None listed."}
                  </p>
                ) : (
                  <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {list.map((item) => (
                      <ItemCard key={item.id} item={item} canClaim={open} />
                    ))}
                  </ul>
                )}
              </section>
            );
          })
        )}

        <section aria-labelledby="lf-report" className="mt-12 lg:mt-16">
          <h2 id="lf-report" className="type-h3 text-fg">
            Report a lost or found item
          </h2>
          <div className="mt-5">
            {open && privacyNotice ? (
              <div className="rounded-xl border border-line bg-surface p-5 sm:p-8">
                <LostFoundReportForm noticeVersion={privacyNotice.version} />
              </div>
            ) : (
              <ComingSoonPanel
                icon={
                  <PackageSearch aria-hidden strokeWidth={1.5} className="size-5 text-fg-muted" />
                }
              >
                {placeholders.lostFoundClosed}
              </ComingSoonPanel>
            )}
          </div>
        </section>
      </div>
    </>
  );
}

function FilterSelect({
  id,
  name,
  label,
  value,
  all,
  options,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  all: string;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <div>
      <label htmlFor={id} className="type-label text-fg-secondary">
        {label}
      </label>
      <select id={id} name={name} defaultValue={value} className={control}>
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function ItemCard({ item, canClaim }: { item: PublicLostFoundItem; canClaim: boolean }) {
  const titleId = `lf-item-${item.id}`;
  return (
    <li
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <h3 id={titleId} className="type-title break-words text-fg">
          {item.title}
        </h3>
        <span
          className={`shrink-0 rounded-full border px-2.5 py-0.5 type-meta ${item.status === "open" ? "border-accent text-fg" : "border-line-control text-fg-muted"}`}
        >
          {itemStatusLabel(item.status)}
        </span>
      </div>
      <p className="type-meta text-fg-muted">{lostFoundCategoryLabel(item.category)}</p>
      <dl className="flex flex-col gap-1 type-body-sm text-fg-secondary">
        <div className="flex items-start gap-2">
          <dt>
            <MapPin aria-hidden className="mt-0.5 size-4 text-fg-muted" />
            <span className="sr-only">Approximate location</span>
          </dt>
          <dd className="break-words">{item.location}</dd>
        </div>
        <div className="flex items-start gap-2">
          <dt>
            <CalendarDays aria-hidden className="mt-0.5 size-4 text-fg-muted" />
            <span className="sr-only">{item.type === "lost" ? "Lost on" : "Found on"}</span>
          </dt>
          <dd>{formatDate(item.date)}</dd>
        </div>
      </dl>
      {item.description && (
        <p className="type-body-sm break-words whitespace-pre-wrap text-fg">{item.description}</p>
      )}
      {canClaim && item.status !== "returned" && (
        <Link
          href={`/lost-found?claim=${item.id}#claim`}
          className="mt-auto inline-flex min-h-11 w-fit items-center type-body-sm text-fg underline underline-offset-4 hover:text-accent"
        >
          {item.type === "found" ? "This is mine" : "I found this"}
          <span className="sr-only">: {item.title}</span>
        </Link>
      )}
    </li>
  );
}
