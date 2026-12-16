import Link from "next/link";
import { ArrowDown, ArrowRight } from "lucide-react";
import { HeroBackdrop } from "@/components/art/hero-backdrop";
import { HeroMotion } from "@/components/home/hero-motion";
import { Countdown } from "@/components/ui/countdown";
import { AshwamedhLogoNative } from "@/components/ui/logos";
import { heroCta } from "@/data/navigation";
import { site } from "@/data/site";
import { verticals } from "@/data/verticals";
import { loadFestivalSettings } from "@/lib/cms/settings";
import { HERO_LOGO_ID } from "@/lib/constants";

/**
 * Homepage H1 — cinematic hero (reference panel 01, docs/ux/homepage.md).
 * - Composition: college kicker → official mark → "2026" → fest line → status. The h1's accessible
 *   name is "ASHWAMEDH 2026" (logo alt + visible year). The mark is the native 406 px file sized
 *   per screen resolution to the DS-06 limit (rendered width × DPR ≤ 406 px: ≈ 338 CSS px at 1×,
 *   203 at 2×; globals.css .hero-logo-img) inside the unchanged reserved slot (HERO_LOGO_ID), so the
 *   official high-res file drops in later without layout change.
 * - Left: the four verticals as links (md+; the cards in H2 remain the primary entry). Right: the
 *   OD-07 copy area, mirrored row for row until official copy exists.
 * - Motion: HeroMotion (GSAP) — entrance, ambient, scroll parallax and desktop pointer drift. The
 *   `data-*` attributes below are its hooks; split text keeps an sr-only copy for assistive tech.
 * - "Explore Events →" links to /events (OD-12, festival live 2026-12-16). "Scroll to explore" works.
 * - Festival countdown (Feature 3) under the tagline rule, only once the admin has set the official
 *   festival start (Festival Settings, IST). Not animated and not a `data-intro` hook, so the hero
 *   motion never hides it. Without a start nothing is rendered.
 */
export async function HomeHero() {
  const { festivalStartsAt, festivalEndsAt } = await loadFestivalSettings();
  return (
    <section
      data-vertical="brand"
      data-hero
      aria-labelledby="hero-title"
      className="relative isolate flex min-h-[max(560px,100svh)] flex-col overflow-hidden lg:min-h-[max(720px,100svh)]"
    >
      <HeroBackdrop />
      <HeroMotion />

      <div
        data-hero-content
        className="relative container-site flex flex-1 flex-col items-center justify-center pt-24 pb-8 lg:pt-28"
      >
        {/* Left: the four verticals as links (hidden < md, DS-08) */}
        <nav
          aria-label="Festival verticals"
          className="absolute top-1/2 left-4 hidden -translate-y-1/2 md:block xl:left-10"
        >
          <ul data-pointer-depth="0.4" className="flex flex-col gap-1">
            {verticals.map((v) => (
              <li key={v.id} data-vertical={v.id} data-intro="index">
                <Link
                  href={v.href}
                  className="group flex min-h-11 items-center gap-3 rounded-sm px-2"
                >
                  <span
                    aria-hidden
                    className="h-px w-7 origin-left bg-accent/70 shadow-[0_0_8px_var(--accent)] transition-[scale,background-color] duration-200 ease-[var(--ease-out)] group-hover:bg-accent group-focus-visible:bg-accent motion-safe:group-hover:scale-x-[1.35] motion-safe:group-focus-visible:scale-x-[1.35]"
                  />
                  <span className="font-[family-name:var(--font-display)] text-[0.95rem] font-semibold tracking-[0.26em] text-fg-muted uppercase transition-colors duration-200 group-hover:text-fg group-focus-visible:text-fg lg:text-[1.05rem]">
                    {v.shortName}
                  </span>
                  <ArrowRight
                    aria-hidden
                    className="size-3.5 text-accent opacity-0 transition-[opacity,translate] duration-200 ease-[var(--ease-out)] group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:-translate-x-1 motion-safe:group-hover:translate-x-0 motion-safe:group-focus-visible:translate-x-0"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {/* Right: OD-07 copy area (reference word stack), mirrored row for row; hidden < md */}
        <div
          aria-hidden
          className="pointer-events-none absolute top-1/2 right-6 hidden -translate-y-1/2 md:block xl:right-12"
        >
          <ul data-pointer-depth="0.4" className="flex flex-col items-end gap-4">
            {[96, 72, 120, 84].map((w) => (
              <li key={w} data-intro="aside" className="flex h-6 items-center gap-3">
                <span
                  className="h-px bg-gradient-to-l from-fg-muted/60 to-transparent"
                  style={{ width: w }}
                />
                <span className="h-px w-7 bg-accent/70" />
              </li>
            ))}
          </ul>
        </div>

        <p
          data-intro="kicker"
          className="mb-4 max-w-[22rem] text-center type-micro tracking-[0.22em] text-fg-secondary sm:mb-1 sm:max-w-none sm:tracking-[0.34em]"
        >
          <span className="sr-only">
            {site.college}, {site.city}
          </span>
          <span aria-hidden data-split="chars">
            {site.college} · {site.city}
          </span>
        </p>

        <h1 id="hero-title" className="relative flex flex-col items-center">
          {/* Reserved final logo space (reference ≈ 45 % of hero width, max 640 px) */}
          <span
            id={HERO_LOGO_ID}
            className="relative flex aspect-[406/197] w-[min(78vw,640px)] items-center justify-center"
          >
            <span data-intro="logo" className="relative">
              <AshwamedhLogoNative alt={site.shortName} className="hero-logo-img" />
            </span>
          </span>
          {/* Official year, set as type: completes the heading's name "ASHWAMEDH 2026" */}
          <span data-intro="year" className="flex items-center gap-4 sm:gap-6">
            <span
              aria-hidden
              data-year-rule
              className="h-px w-10 origin-right bg-gradient-to-r from-transparent to-fg-muted/70 sm:w-16"
            />
            <span className="hero-year">
              <span className="sr-only">2026</span>
              <span aria-hidden data-split="chars">
                2026
              </span>
            </span>
            <span
              aria-hidden
              data-year-rule
              className="h-px w-10 origin-left bg-gradient-to-l from-transparent to-fg-muted/70 sm:w-16"
            />
          </span>
        </h1>

        <p
          data-intro="tagline"
          className="mt-4 type-label-lg text-[clamp(0.85rem,0.72rem+0.5vw,1.2rem)] text-fg [text-shadow:0_2px_14px_rgb(3_6_11/0.9)]"
        >
          <span className="sr-only">{site.festLine}</span>
          <span aria-hidden data-split="chars">
            {site.festLine}
          </span>
        </p>

        {/* OD-07: tagline copy area kept (reference text not used), drawn as a light rule */}
        <span
          aria-hidden
          data-intro="rule"
          className="hero-rule mt-5 block h-px w-[min(60vw,340px)]"
        />

        {festivalStartsAt && (
          <div className="mt-7 flex w-full justify-center">
            <Countdown
              variant="hero"
              subject={site.name}
              startsAt={festivalStartsAt}
              endsAt={festivalEndsAt}
            />
          </div>
        )}

        {/* OD-12 (live, 2026-12-16): active CTA; one light sweep after the entrance */}
        <Link
          href={heroCta.href}
          data-intro="cta"
          className="hero-status relative mt-8 inline-flex h-14 w-full max-w-80 items-center justify-center gap-3 rounded-md type-button-hero text-fg"
        >
          <span aria-hidden data-sheen className="hero-status-sheen" />
          {heroCta.label}
          <ArrowRight aria-hidden className="size-5" />
        </Link>
      </div>

      <div data-intro="cue" className="relative flex justify-center pb-8">
        <a
          href="#explore"
          className="group flex min-h-11 flex-col items-center gap-2 rounded-md px-3 py-1 type-micro text-fg-secondary transition-colors hover:text-fg"
        >
          <span className="flex size-10 items-center justify-center rounded-full border border-accent/60 bg-base/40 transition-[border-color,box-shadow] duration-150 group-hover:border-accent group-hover:shadow-[0_0_14px_color-mix(in_oklab,var(--accent)_45%,transparent)]">
            <ArrowDown data-cue-arrow aria-hidden className="size-4 text-accent" />
          </span>
          Scroll to explore
        </a>
      </div>
    </section>
  );
}
