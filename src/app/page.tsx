import { HomeMotion } from "@/components/home/home-motion";
import { HomeResults } from "@/components/home/home-results";
import { HomeSponsors } from "@/components/home/home-sponsors";
import { HomeTeaser } from "@/components/home/home-teaser";
import { HomeVerticals } from "@/components/home/home-verticals";
import { ArrowLink } from "@/components/ui/button";
import { CulturalNightBand } from "@/components/sections/cultural-night-band";
import { HomeHero } from "@/components/sections/home-hero";
import { SchedulePanel } from "@/components/sections/schedule-panel";
import { VenueMap } from "@/components/sections/venue-map";

/**
 * Homepage — locked order (docs/ux/homepage.md, OD-11):
 * Hero → Four verticals → Schedule preview → Cultural Night preview → Venue preview → (Footer).
 * Owner addition (2026-12-08): the admin-managed teaser video sits between Hero and the verticals
 * and renders nothing until a valid YouTube link is saved. Owner addition (2026-12-09): the
 * admin-managed Sponsors & Partners section sits after the Venue preview, before the footer, and
 * renders nothing until a sponsor is published in an enabled category. No "Featured Events" section. Homepage-only treatment: the previews reuse the shared panels
 * unchanged and add their glow and motion hooks through the wrappers here, so /events, /schedule,
 * /cultural-night and /venue keep their own appearance. HomeMotion (GSAP) drives the scroll reveals,
 * scroll depth and card pointer effects below the hero; nothing is hidden without it.
 * Owner addition (R2-6, U-9): the admin-managed Results & Trophy Winners section sits immediately
 * above the Venue preview (Campus Navigator, unchanged) and renders nothing while its switch is OFF.
 */
export default function HomePage() {
  return (
    <div data-home>
      <HomeMotion />
      <HomeHero />

      <HomeTeaser />

      <HomeVerticals id="explore" />

      <section
        data-vertical="brand"
        aria-labelledby="schedule-title"
        className="section-y pt-0 lg:pt-0"
      >
        <div className="container-site max-w-5xl">
          <div
            data-home-panel
            data-home-rows
            className="rounded-xl shadow-[0_0_0_1px_color-mix(in_oklab,var(--accent)_18%,transparent),0_24px_60px_rgb(0_0_0/0.5),0_0_48px_color-mix(in_oklab,var(--accent)_10%,transparent)]"
          >
            <SchedulePanel />
          </div>
          <div className="mt-6 flex justify-center">
            <ArrowLink href="/schedule">View Schedule</ArrowLink>
          </div>
        </div>
      </section>

      <section aria-labelledby="cultural-night-title" className="pb-16 md:pb-20 lg:pb-28">
        <div className="container-site">
          <div
            data-vertical="cultural-night"
            data-home-panel
            data-home-depth
            className="rounded-xl shadow-[0_0_56px_color-mix(in_oklab,var(--accent)_26%,transparent)]"
          >
            <CulturalNightBand showLink />
          </div>
        </div>
      </section>

      <HomeResults />

      <section aria-labelledby="venue-title" className="relative pb-16 md:pb-20 lg:pb-28">
        <div className="container-site">
          <div
            data-home-panel
            data-home-depth
            className="rounded-xl shadow-[0_24px_60px_rgb(0_0_0/0.5)]"
          >
            <VenueMap showLink />
          </div>
        </div>
        {/* Warm horizon handing over to the footer (homepage only; the footer itself is shared) */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-[radial-gradient(50%_100%_at_50%_100%,color-mix(in_oklab,var(--brand-ember)_10%,transparent),transparent)]"
        />
      </section>

      <HomeSponsors />
    </div>
  );
}
