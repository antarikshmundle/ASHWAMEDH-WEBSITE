"use client";

import { useEffect } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";

gsap.registerPlugin(ScrollTrigger, SplitText);

const MOTION = "(prefers-reduced-motion: no-preference)";
const POINTER = `${MOTION} and (hover: hover) and (pointer: fine)`;
/** Reveals play once, when the element's top passes 82 % of the viewport, and never re-hide. */
const ONCE = { start: "top 82%", toggleActions: "play none none none" } as const;
/** A mask would clip a heading's text-shadow glow, so glowing titles fade and rise instead. */
const glows = (el: Element) => getComputedStyle(el).textShadow !== "none";

/**
 * GSAP motion for the homepage sections below the hero (renders nothing; the hero has its own
 * HeroMotion). One system, inside gsap.matchMedia, reverted on unmount or media change:
 *
 * - Scroll reveals (motion allowed): the "Ashwamedh" heading letters rise from a mask while its
 *   arrows and eyebrow rule draw in; the four cards rise in sequence with a clip reveal; each
 *   preview panel rises and its title words lift; schedule rows follow one by one.
 * - Scroll depth (scrubbed): the Cultural Night and Venue artwork settle as their panels pass.
 * - Pointer (hover-capable fine pointers, motion allowed): card spotlight position (--px / --py)
 *   and a few pixels of art depth inside the hovered card.
 *
 * Nothing is hidden by CSS: without JavaScript, or under reduced motion, every section is simply
 * shown. Titles keep their accessible name (SplitText aria: auto); only homepage DOM is touched.
 */
export function HomeMotion() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>("[data-home]");
    if (!root) return;
    const q = gsap.utils.selector(root);
    let mm: gsap.MatchMedia | null = null;
    let cancelled = false;

    void document.fonts.ready.then(() => {
      if (cancelled) return;
      mm = gsap.matchMedia(root);

      mm.add(MOTION, () => {
        const splits: SplitText[] = [];

        // Verticals heading: letters rise from a mask, arrows and rule draw in.
        const head = q("[data-home-head]")[0];
        const title = q("#verticals-title")[0];
        if (head && title) {
          const masked = !glows(title);
          const letters = SplitText.create(title, {
            type: "chars",
            aria: "auto",
            ...(masked ? { mask: "chars" as const } : {}),
          });
          splits.push(letters);
          gsap
            .timeline({ scrollTrigger: { trigger: head, ...ONCE } })
            .from(q("[data-head-rule]"), { scaleX: 0, duration: 0.9, ease: "expo.out" })
            .from(
              letters.chars,
              masked
                ? { yPercent: 110, duration: 0.8, stagger: 0.045, ease: "power3.out" }
                : { autoAlpha: 0, yPercent: 40, duration: 0.7, stagger: 0.045, ease: "power3.out" },
              0.1,
            )
            .from(
              q("[data-head-arrow]"),
              {
                autoAlpha: 0,
                x: (i: number) => (i === 0 ? -28 : 28),
                duration: 0.9,
                ease: "power3.out",
              },
              0.25,
            );
        }

        // Cards: rise in sequence with a clip reveal; transforms cleared so hover lift owns them.
        const cards = q("[data-card-item]");
        if (cards.length)
          gsap.from(cards, {
            autoAlpha: 0,
            y: 56,
            clipPath: "inset(14% 0% 0% 0% round 12px)",
            duration: 1,
            ease: "power3.out",
            stagger: 0.1,
            clearProps: "transform,clipPath",
            scrollTrigger: { trigger: cards[0]!.parentElement, ...ONCE },
          });

        // Preview panels: rise; their title words lift from a mask; schedule rows follow.
        for (const panel of q("[data-home-panel]")) {
          const heading = panel.querySelector("h2");
          const tl = gsap.timeline({ scrollTrigger: { trigger: panel, ...ONCE } });
          tl.from(panel, {
            autoAlpha: 0,
            y: 48,
            duration: 1,
            ease: "power3.out",
            clearProps: "transform",
          });
          if (heading) {
            const masked = !glows(heading);
            const words = SplitText.create(heading, {
              type: "words",
              aria: "auto",
              ...(masked ? { mask: "words" as const } : {}),
            });
            splits.push(words);
            tl.from(
              words.words,
              masked
                ? { yPercent: 105, duration: 0.8, stagger: 0.08, ease: "power3.out" }
                : { autoAlpha: 0, yPercent: 30, duration: 0.7, stagger: 0.08, ease: "power3.out" },
              0.2,
            );
          }
          const rows = panel.querySelectorAll("ul > li");
          if (rows.length && panel.hasAttribute("data-home-rows"))
            tl.from(
              rows,
              { autoAlpha: 0, x: -20, duration: 0.6, stagger: 0.07, ease: "power2.out" },
              0.35,
            );
        }

        // Scroll depth: panel artwork settles as the panel passes (scrubbed, transform only).
        // Only the panel-wide artwork, never the small icons inside the panel.
        for (const panel of q("[data-home-depth]")) {
          const width = panel.getBoundingClientRect().width;
          const art = [...panel.querySelectorAll("svg[aria-hidden]")].find(
            (svg) => svg.getBoundingClientRect().width >= width * 0.8,
          );
          if (!art) continue;
          // Its own layer while it scrubs: the blurred artwork is not repainted every scroll frame.
          gsap.fromTo(
            art,
            { scale: 1.1, yPercent: -4, willChange: "transform" },
            {
              scale: 1,
              yPercent: 4,
              ease: "none",
              scrollTrigger: {
                trigger: panel,
                start: "top bottom",
                end: "bottom top",
                scrub: 0.6,
              },
            },
          );
        }

        return () => splits.forEach((s) => s.revert());
      });

      mm.add(POINTER, () => {
        const cleanups = (q("[data-spotlight]") as HTMLElement[]).map((card) => {
          const art = card.querySelector("[data-card-art]");
          const ax = art ? gsap.quickTo(art, "x", { duration: 0.7, ease: "power3" }) : null;
          const ay = art ? gsap.quickTo(art, "y", { duration: 0.7, ease: "power3" }) : null;
          const move = (e: PointerEvent) => {
            if (e.pointerType !== "mouse") return;
            const r = card.getBoundingClientRect();
            const x = e.clientX - r.left;
            const y = e.clientY - r.top;
            card.style.setProperty("--px", `${Math.round(x)}px`);
            card.style.setProperty("--py", `${Math.round(y)}px`);
            ax?.(-(x / r.width - 0.5) * 16);
            ay?.(-(y / r.height - 0.5) * 12);
          };
          const leave = () => {
            ax?.(0);
            ay?.(0);
          };
          card.addEventListener("pointermove", move, { passive: true });
          card.addEventListener("pointerleave", leave);
          return () => {
            card.removeEventListener("pointermove", move);
            card.removeEventListener("pointerleave", leave);
          };
        });
        return () => cleanups.forEach((c) => c());
      });

      // Measure after fonts and splits so every trigger starts at the right place.
      ScrollTrigger.refresh();
    });

    return () => {
      cancelled = true;
      mm?.revert();
    };
  }, []);

  return null;
}
