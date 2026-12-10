import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { VerticalArt } from "@/components/art/vertical-art";
import { CopyPlaceholder } from "@/components/ui/copy-placeholder";
import { VerticalIcon } from "@/components/ui/vertical-icon";
import { verticals, type VerticalInfo } from "@/data/verticals";
import { loadFestivalSettings } from "@/lib/cms/settings";

/**
 * Homepage H2 — four verticals (reference panel 03), homepage-only treatment. /events keeps the
 * shared VerticalsOverview / VerticalCard. Taglines come from the CMS settings (OD-07 placeholder
 * until official). Motion (scroll reveal, card pointer depth) lives in HomeMotion; the `data-*`
 * attributes are its hooks, and every element is visible without it.
 */
export async function HomeVerticals({ id }: { id?: string }) {
  const { taglines } = await loadFestivalSettings();
  return (
    <section
      id={id}
      data-vertical="brand"
      aria-labelledby="verticals-title"
      className="relative section-y"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(50%_100%_at_50%_0%,color-mix(in_oklab,var(--brand-ember)_14%,transparent),transparent)]"
      />
      <div className="relative container-site">
        <div data-home-head className="flex flex-col items-center text-center">
          {/* OD-07: eyebrow copy area kept; reference text not used */}
          <span data-head-rule className="mb-5 block w-48">
            <CopyPlaceholder lines={1} align="center" className="w-full" />
          </span>
          <div className="flex items-center gap-4 sm:gap-6">
            <HeadingArrow direction="right" />
            <h2
              id="verticals-title"
              className="type-display text-accent [text-shadow:0_0_24px_color-mix(in_oklab,var(--accent)_45%,transparent)]"
            >
              Ashwamedh
            </h2>
            <HeadingArrow direction="left" />
          </div>
        </div>

        <ul className="mt-12 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:mt-16 lg:grid-cols-4 lg:gap-6">
          {verticals.map((vertical) => (
            <li key={vertical.id} data-card-item>
              <HomeVerticalCard vertical={{ ...vertical, tagline: taglines[vertical.id] }} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** Thin line ending in an arrowhead toward the title (reference panel 03). Decorative. */
function HeadingArrow({ direction }: { direction: "left" | "right" }) {
  return (
    <svg
      aria-hidden
      data-head-arrow
      viewBox="0 0 64 12"
      className={`hidden h-3 w-12 text-accent sm:block md:w-16 ${direction === "left" ? "-scale-x-100" : ""}`}
    >
      <path d="M0 6 H60" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1" />
      <path d="M54 1 L62 6 L54 11" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/**
 * Homepage vertical card: whole card is one link. Accent border with glow, artwork on top,
 * accent title, tagline area, link label + icon. Hover / focus: glow tier up, spotlight, art zoom,
 * label underline drawn, icon turn and lift (motion-safe only); pointer depth of the art and the
 * spotlight position come from HomeMotion. Touch: a short press response.
 */
function HomeVerticalCard({ vertical }: { vertical: VerticalInfo }) {
  return (
    <Link
      href={vertical.href}
      data-vertical={vertical.id}
      data-spotlight
      className="spotlight group relative isolate flex aspect-[4/3.6] flex-col overflow-hidden rounded-xl border border-accent/70 bg-surface shadow-[0_0_0_1px_color-mix(in_oklab,var(--accent)_20%,transparent),0_0_22px_color-mix(in_oklab,var(--accent)_22%,transparent)] transition-[box-shadow,translate,border-color] duration-200 ease-[var(--ease-standard)] hover:border-accent hover:shadow-[0_0_0_1px_var(--accent),0_0_38px_color-mix(in_oklab,var(--accent)_38%,transparent)] focus-visible:border-accent focus-visible:shadow-[0_0_0_1px_var(--accent),0_0_38px_color-mix(in_oklab,var(--accent)_38%,transparent)] motion-safe:hover:-translate-y-1.5 motion-safe:active:scale-[0.99] sm:aspect-[3/4.4]"
    >
      <div className="relative h-[64%] overflow-hidden">
        {/* Pointer depth moves this box (HomeMotion); it bleeds past the edges so no gap shows. */}
        <div data-card-art className="absolute -inset-3">
          <VerticalArt
            vertical={vertical.id}
            className="transition-transform duration-500 ease-[var(--ease-out)] motion-safe:group-hover:scale-[1.06]"
          />
        </div>
        <div className="absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-surface via-surface/60 to-transparent" />
      </div>

      <div className="relative flex flex-1 flex-col px-5 pb-5 lg:px-6">
        <h3 className="type-h3 text-accent [text-shadow:0_0_16px_color-mix(in_oklab,var(--accent)_45%,transparent)] lg:text-[1.75rem]">
          {vertical.shortName}
        </h3>
        {/* OD-07: tagline area kept; reference text not used */}
        {vertical.tagline ? (
          <p className="mt-2 type-label text-fg-muted">{vertical.tagline}</p>
        ) : (
          <CopyPlaceholder lines={1} className="mt-3 w-3/4" />
        )}
        <div className="mt-auto flex items-end justify-between pt-4">
          <span className="relative inline-flex min-h-6 items-center gap-2 type-meta text-accent">
            {vertical.linkLabel}
            <span
              aria-hidden
              className="absolute inset-x-0 bottom-0 h-px origin-left bg-current opacity-0 transition-[opacity,scale] duration-300 ease-[var(--ease-out)] group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:scale-x-0 motion-safe:group-hover:scale-x-100 motion-safe:group-focus-visible:scale-x-100"
            />
            <ArrowRight
              aria-hidden
              className="size-4 transition-transform duration-150 motion-safe:group-hover:translate-x-1"
            />
          </span>
          <VerticalIcon
            name={vertical.icon}
            className="size-8 text-accent drop-shadow-[0_0_8px_color-mix(in_oklab,var(--accent)_70%,transparent)] transition-[rotate,scale] duration-300 ease-[var(--ease-out)] motion-safe:group-hover:scale-110 motion-safe:group-hover:-rotate-12 motion-safe:group-focus-visible:-rotate-12"
          />
        </div>
      </div>
    </Link>
  );
}
