import { ExternalLink } from "lucide-react";
import Image from "next/image";
import { unstable_rethrow } from "next/navigation";
import { loadPublishedSponsors, type PublicSponsorCategory } from "@/lib/cms/sponsors";
import { sponsorLogoSrc } from "@/lib/media";
import type { DisplayStyle } from "@/lib/sponsors";

/**
 * Homepage Sponsors & Partners (owner decision 2026-12-09): after the Campus Map, before the
 * footer. Renders nothing unless at least one ON category has a published sponsor with a logo.
 * Everything shown comes from the CMS (admin-entered, with an official source) — no placeholder
 * sponsors, names or descriptions. The category's display style (not its name) sets how
 * prominent its logos are. External links open in a new tab with rel="noopener noreferrer sponsored".
 */

const REL = "noopener noreferrer sponsored";

/** Per display style: item width per breakpoint (gap 1rem), logo box height, image sizes. */
const STYLES: Record<
  DisplayStyle,
  { item: string; tile: string; sizes: string; details: boolean }
> = {
  featured: {
    item: "w-full max-w-md sm:w-[calc((100%_-_1rem)/2)]",
    tile: "h-36 sm:h-44",
    sizes: "(min-width: 640px) 448px, 100vw",
    details: true,
  },
  large: {
    item: "w-[calc((100%_-_1rem)/2)] max-w-xs lg:w-[calc((100%_-_2rem)/3)]",
    tile: "h-28 sm:h-32",
    sizes: "(min-width: 1024px) 320px, 50vw",
    details: true,
  },
  medium: {
    item: "w-[calc((100%_-_1rem)/2)] sm:w-[calc((100%_-_2rem)/3)] lg:w-[calc((100%_-_3rem)/4)]",
    tile: "h-24",
    sizes: "(min-width: 1024px) 240px, (min-width: 640px) 33vw, 50vw",
    details: false,
  },
  compact: {
    item: "w-[calc((100%_-_2rem)/3)] sm:w-[calc((100%_-_3rem)/4)] lg:w-[calc((100%_-_5rem)/6)]",
    tile: "h-16 sm:h-20",
    sizes: "(min-width: 1024px) 160px, (min-width: 640px) 25vw, 33vw",
    details: false,
  },
};

/**
 * Only exact Storage logo URLs are rendered (src/lib/media.ts); a sponsor without one is dropped,
 * and so is every category left empty.
 */
export function visibleSponsorCategories(
  categories: PublicSponsorCategory[],
): PublicSponsorCategory[] {
  return categories.flatMap((category) => {
    const sponsors = category.sponsors.flatMap((sponsor) => {
      const src = sponsorLogoSrc(sponsor.logo.src);
      return src ? [{ ...sponsor, logo: { ...sponsor.logo, src } }] : [];
    });
    return sponsors.length ? [{ ...category, sponsors }] : [];
  });
}

/** Presentational: the given categories (already filtered and ordered by the loader). */
export function SponsorShowcase({ categories }: { categories: PublicSponsorCategory[] }) {
  const shown = visibleSponsorCategories(categories);
  if (shown.length === 0) return null;

  return (
    <div className="flex flex-col gap-10 md:gap-12">
      {shown.map((category) => {
        const style = STYLES[category.style] ?? STYLES.medium;
        const headingId = `sponsors-${category.slug}`;
        return (
          <section
            key={category.id}
            aria-labelledby={headingId}
            data-sponsor-style={category.style}
          >
            <h3
              id={headingId}
              className={`text-center text-fg ${category.style === "featured" ? "type-title" : "type-label"}`}
            >
              {category.name}
            </h3>
            {category.description && (
              <p className="mx-auto mt-1 max-w-2xl text-center type-body-sm text-fg-muted">
                {category.description}
              </p>
            )}
            <ul className="mt-5 flex flex-wrap justify-center gap-4">
              {category.sponsors.map((sponsor) => {
                const tile = (
                  <span
                    data-light-plate={sponsor.lightPlate || undefined}
                    className={`relative block overflow-hidden rounded-lg border ${style.tile} ${
                      sponsor.lightPlate ? "border-transparent bg-plate" : "border-line bg-surface"
                    }`}
                  >
                    <span className="absolute inset-3 sm:inset-4">
                      <Image
                        src={sponsor.logo.src}
                        alt={sponsor.logo.alt}
                        fill
                        sizes={style.sizes}
                        className="object-contain"
                      />
                    </span>
                  </span>
                );
                return (
                  <li key={sponsor.id} className={style.item}>
                    {sponsor.website ? (
                      <a
                        href={sponsor.website}
                        target="_blank"
                        rel={REL}
                        className="block rounded-lg transition-colors hover:[&>span]:border-accent/55"
                      >
                        {tile}
                        <span className="sr-only">{sponsor.name} website (opens in new tab)</span>
                      </a>
                    ) : (
                      tile
                    )}
                    {style.details && (
                      <p className="mt-2 text-center type-body-sm text-fg">{sponsor.name}</p>
                    )}
                    {style.details && sponsor.description && (
                      <p className="mt-1 text-center type-meta text-fg-muted">
                        {sponsor.description}
                      </p>
                    )}
                    {sponsor.links.length > 0 && (
                      <ul
                        aria-label={`${sponsor.name} on social media`}
                        className="mt-2 flex flex-wrap justify-center gap-x-3 gap-y-1"
                      >
                        {sponsor.links.map((link) => (
                          <li key={link.kind}>
                            <a
                              href={link.href}
                              target="_blank"
                              rel={REL}
                              className="inline-flex min-h-11 items-center gap-1 type-meta text-fg-secondary underline-offset-4 hover:text-fg hover:underline"
                            >
                              {link.label}
                              <ExternalLink aria-hidden strokeWidth={1.5} className="size-3.5" />
                              <span className="sr-only">: {sponsor.name} (opens in new tab)</span>
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * The sponsors are optional on the homepage: if loading them fails (database error, schema not yet
 * reloaded after the migration …) the failure is logged on the server and the section is left out,
 * so the rest of the homepage still renders. Only the loader is guarded; Next.js control-flow errors
 * are rethrown, and nothing else on the page is caught here.
 */
async function loadSponsorsForHomepage(): Promise<PublicSponsorCategory[]> {
  try {
    return await loadPublishedSponsors();
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `[cms] homepage sponsors not shown: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    return [];
  }
}

export async function HomeSponsors() {
  const categories = visibleSponsorCategories(await loadSponsorsForHomepage());
  if (categories.length === 0) return null;
  return (
    <section
      data-vertical="brand"
      aria-labelledby="sponsors-title"
      className="pb-16 md:pb-20 lg:pb-28"
    >
      <div className="container-site">
        <div
          data-home-panel
          className="rounded-xl border border-line bg-surface/60 px-5 py-10 sm:px-8 md:py-12"
        >
          <h2 id="sponsors-title" className="text-center type-h2 text-fg">
            Sponsors &amp; Partners
          </h2>
          <div className="mt-8 md:mt-10">
            <SponsorShowcase categories={categories} />
          </div>
        </div>
      </div>
    </section>
  );
}
