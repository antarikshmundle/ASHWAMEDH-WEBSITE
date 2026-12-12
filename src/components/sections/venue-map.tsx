import { ArrowRight } from "lucide-react";
import { MapArt } from "@/components/art/map-art";
import { PrimaryLink, SecondaryLink } from "@/components/ui/button";
import { CopyPlaceholder } from "@/components/ui/copy-placeholder";
import { sectionTitles } from "@/data/festival";
import { venue } from "@/data/venue";

/**
 * Venue / campus map container (reference panel 08). The map area embeds the existing PCE Campus
 * Navigator (separate app, owner request 2026-12-09) — nothing is rebuilt or added here, and event
 * venues stay unmapped until official (OD-06). The abstract artwork stays behind the frame as the
 * loading backdrop. The iframe loads lazily and is never sandboxed away from what the Navigator
 * needs: "my location" (geolocation), copying a link, fullscreen, and opening Google Maps in a new
 * tab. "Open Campus Navigator" (new tab) is the primary action on every page — the full app, and
 * the way in should the frame ever be blocked.
 */
export function VenueMap({
  headingAs = "h2",
  showLink = false,
}: {
  headingAs?: "h1" | "h2";
  /** Homepage preview: also link to the full Venue page ("View Campus Map"). Off on /venue. */
  showLink?: boolean;
}) {
  const Heading = headingAs;
  return (
    <div data-vertical="brand" className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex flex-col items-center px-5 pt-8 text-center sm:pt-9">
        <Heading id="venue-title" className="type-display text-fg">
          {sectionTitles.venue}
        </Heading>
        {/* OD-07: sub-line area kept; reference text not used */}
        <CopyPlaceholder lines={1} align="center" className="mt-5 w-52" />
      </div>
      <div className="relative mt-4 aspect-[3/4] border-y border-line-subtle sm:aspect-[16/9] lg:aspect-[21/9]">
        <MapArt className="[mask-image:linear-gradient(to_bottom,transparent,black_22%)]" />
        <iframe
          src={venue.campusNavigatorUrl}
          title={venue.campusNavigatorTitle}
          loading="lazy"
          allow="geolocation; clipboard-write; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          className="absolute inset-0 size-full border-0"
        />
      </div>
      {/* Actions: the full Navigator (new tab) on every page; the homepage adds the Venue page. */}
      <div className="px-5 py-6 sm:py-7">
        <div className="mx-auto flex w-full max-w-sm flex-col gap-3 sm:max-w-none sm:flex-row sm:justify-center sm:gap-4">
          <PrimaryLink href={venue.campusNavigatorUrl} external>
            {venue.campusNavigatorLabel}
          </PrimaryLink>
          {showLink && (
            <SecondaryLink href="/venue" icon={<ArrowRight aria-hidden className="size-[18px]" />}>
              View Campus Map
            </SecondaryLink>
          )}
        </div>
      </div>
    </div>
  );
}
