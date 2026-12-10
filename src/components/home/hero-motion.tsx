"use client";

import { useEffect } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";

gsap.registerPlugin(ScrollTrigger, SplitText);

const MOTION = "(prefers-reduced-motion: no-preference)";
const POINTER = `${MOTION} and (hover: hover) and (pointer: fine)`;

/** Pointer drift per backdrop layer, in px at the hero's edge (far layers move least). */
const LAYER_DRIFT: Record<string, number> = {
  grid: 4,
  stars: 6,
  clouds: 10,
  far: 14,
  lines: 16,
  mid: 22,
  near: 34,
};
/** Scroll parallax per backdrop layer: px the layer lags behind while the hero scrolls away. */
const LAYER_SCROLL: Record<string, number> = {
  grid: 230,
  lines: 150,
  stars: 220,
  clouds: 200,
  far: 170,
  mid: 110,
  near: 40,
};

/** Entrance: how far below its resting place each layer starts (px); sky layers fade in instead. */
const LAYER_INTRO: Record<string, number> = { far: 50, lines: 60, mid: 90, near: 150 };
const depthOf = (el: Element) => el.closest("[data-depth]")?.getAttribute("data-depth") ?? "";
/** Rendered elements only: copies inside a hidden SVG (desktop vs portrait skyline) or hidden
 *  particles are never animated. */
const shown = (els: Element[]) => els.filter((el) => el.getClientRects().length > 0);

/**
 * GSAP motion for the homepage hero (renders nothing). Everything runs inside gsap.matchMedia, so
 * reduced motion gets the static hero and every tween, ScrollTrigger and SplitText is reverted on
 * unmount or when a media condition changes.
 *
 * - Entrance (once): curtain lifts, depth layers settle back-to-front while the drafting lines draw
 *   in, kicker letters, logo clip-reveal, "2026" letters rise from a mask, fest line, rule, status
 *   + one sheen, vertical links and OD-07 rows slide in, scroll cue.
 * - Ambient (slow, paused while the hero is off-screen): stars and a few windows twinkle, particles,
 *   clouds and fog drift, the cue arrow breathes. The vertical links only respond to hover / focus
 *   (CSS), so nothing competes with the mark and the CTA.
 * - Scroll: layers lag at different rates (parallax); the content lifts and dims.
 * - Pointer (hover-capable fine pointers only): layers and side content drift by depth via quickTo.
 *   The logo never moves with the pointer: a sub-pixel translate or 3D tilt makes the browser
 *   resample the bitmap and visibly softens it (measured ~40 % loss of edge contrast).
 *
 * Elements marked `data-intro` are pre-hidden by CSS only while this can run (globals.css), with a
 * CSS fail-safe that reveals them if the script never arrives.
 */
export function HeroMotion() {
  useEffect(() => {
    const hero = document.querySelector<HTMLElement>("[data-hero]");
    if (!hero) return;
    const q = gsap.utils.selector(hero);
    let mm: gsap.MatchMedia | null = null;
    let cancelled = false;

    // Split text only after the fonts are in, so letters are measured with the real faces.
    void document.fonts.ready.then(() => {
      if (cancelled) return;
      mm = gsap.matchMedia(hero);

      mm.add(MOTION, () => {
        const split = (selector: string, vars: SplitText.Vars) =>
          SplitText.create(q(`${selector} [data-split]`), { aria: "none", ...vars });
        const kicker = split('[data-intro="kicker"]', { type: "words,chars" });
        const year = split('[data-intro="year"]', {
          type: "chars",
          mask: "chars",
          // Transformed letters are their own layers, so each carries the gradient (globals.css).
          charsClass: "hero-year-char",
        });
        const tagline = split('[data-intro="tagline"]', { type: "words,chars" });

        // ---- Entrance ----
        gsap.set(q('[data-intro="kicker"], [data-intro="year"], [data-intro="tagline"]'), {
          autoAlpha: 1,
        });
        const draw = q("[data-draw]");
        gsap.set(draw, { strokeDasharray: 1, strokeDashoffset: 1 });
        const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
        tl.to(q("[data-curtain]"), { autoAlpha: 0, duration: 1.4, ease: "power2.inOut" }, 0)
          .from(
            q("[data-layer-intro]"),
            {
              y: (_: number, el: Element) => LAYER_INTRO[depthOf(el)] ?? 0,
              autoAlpha: (_: number, el: Element) => (depthOf(el) in LAYER_INTRO ? 1 : 0),
              duration: 2.2,
              ease: "expo.out",
              stagger: 0.08,
            },
            0.1,
          )
          .to(
            draw,
            { strokeDashoffset: 0, duration: 1.8, stagger: 0.06, ease: "power2.inOut" },
            0.5,
          )
          .from(
            kicker.chars,
            { autoAlpha: 0, y: 10, duration: 0.6, stagger: { each: 0.012, from: "center" } },
            0.5,
          )
          .from(
            q('[data-intro="logo"]'),
            {
              autoAlpha: 0,
              y: 28,
              scale: 1.06,
              clipPath: "inset(50% 0% 50% 0%)",
              duration: 1.4,
              ease: "expo.out",
              clearProps: "clipPath,scale",
            },
            0.7,
          )
          .from(q("[data-year-rule]"), { scaleX: 0, duration: 1.1, ease: "expo.out" }, 1.15)
          .from(year.chars, { yPercent: 110, duration: 0.9, stagger: 0.07 }, 1.15)
          .from(
            tagline.chars,
            { autoAlpha: 0, y: 12, duration: 0.6, stagger: { each: 0.014, from: "start" } },
            1.35,
          )
          .from(q('[data-intro="rule"]'), { autoAlpha: 0, scaleX: 0, duration: 1 }, 1.6)
          .from(q('[data-intro="cta"]'), { autoAlpha: 0, y: 18, duration: 0.9 }, 1.7)
          .from(
            q('[data-intro="index"]'),
            { autoAlpha: 0, x: -24, duration: 0.9, stagger: 0.08 },
            1.5,
          )
          .from(
            q('[data-intro="aside"]'),
            { autoAlpha: 0, x: 24, duration: 0.9, stagger: 0.08 },
            1.5,
          )
          .from(q('[data-intro="cue"]'), { autoAlpha: 0, y: 10, duration: 0.8 }, 2.1)
          .fromTo(
            q("[data-sheen]"),
            { xPercent: -120, opacity: 1 },
            { xPercent: 120, duration: 1.3, ease: "power2.inOut" },
            2.3,
          );

        // ---- Ambient (paused off-screen) ----
        // Performance (Phase 11.1): only rendered elements, and a capped number of twinkles — each
        // animated SVG child restyles and repaints its whole skyline every frame.
        const ambient: gsap.core.Animation[] = [
          gsap.to(shown(q("[data-particle]")), {
            x: () => gsap.utils.random(-28, 28),
            y: () => gsap.utils.random(-46, -14),
            duration: () => gsap.utils.random(7, 13),
            repeat: -1,
            yoyo: true,
            ease: "sine.inOut",
            stagger: { each: 0.5, from: "random" },
          }),
          gsap.to(
            shown(q("[data-star]")).filter((_, i) => i % 2 === 0),
            {
              opacity: 0.25,
              duration: () => gsap.utils.random(1.6, 3.2),
              repeat: -1,
              yoyo: true,
              ease: "sine.inOut",
              stagger: { each: 0.3, from: "random" },
            },
          ),
          gsap.to(shown(q("[data-twinkle]")).slice(0, 12), {
            opacity: 0.15,
            duration: () => gsap.utils.random(0.8, 1.6),
            repeat: -1,
            yoyo: true,
            repeatDelay: 3.5,
            ease: "sine.inOut",
            stagger: { each: 0.4, from: "random" },
          }),
          gsap.to(q("[data-clouds]"), {
            xPercent: 6,
            duration: 40,
            repeat: -1,
            yoyo: true,
            ease: "sine.inOut",
          }),
          gsap.to(q("[data-fog]"), {
            xPercent: -4,
            duration: 28,
            repeat: -1,
            yoyo: true,
            ease: "sine.inOut",
          }),
          gsap.to(q("[data-cue-arrow]"), {
            y: 5,
            duration: 1.1,
            repeat: -1,
            yoyo: true,
            ease: "sine.inOut",
            delay: 2.9,
          }),
        ];
        // The moving depth boxes get their own compositor layers only while the hero is on screen,
        // so pointer drift and scroll parallax move layers instead of repainting the skyline.
        const depthBoxes = q("[data-layer-pointer]");
        ScrollTrigger.create({
          trigger: hero,
          start: "top bottom",
          end: "bottom top",
          onToggle: (self) => {
            ambient.forEach((a) => (self.isActive ? a.resume() : a.pause()));
            gsap.set(depthBoxes, { willChange: self.isActive ? "transform" : "auto" });
          },
        });

        // ---- Scroll parallax ----
        const scrub = { trigger: hero, start: "top top", end: "bottom top", scrub: 0.6 };
        q("[data-depth]").forEach((layer) => {
          const lag = LAYER_SCROLL[layer.getAttribute("data-depth") ?? ""] ?? 0;
          gsap.to(layer, { y: lag, ease: "none", scrollTrigger: scrub });
        });
        // Content gets a layer only while it is scrolling away; at rest the type and logo stay crisp.
        const content = q("[data-hero-content]");
        gsap.to(content, {
          y: -70,
          opacity: 0.2,
          ease: "none",
          scrollTrigger: {
            ...scrub,
            onToggle: (self) =>
              gsap.set(content, { willChange: self.isActive ? "transform, opacity" : "auto" }),
          },
        });

        return () => [kicker, year, tagline].forEach((s) => s.revert());
      });

      mm.add(POINTER, () => {
        const movers = [
          ...q("[data-depth]").map((layer) => {
            const box = layer.querySelector("[data-layer-pointer]");
            return { el: box, amp: LAYER_DRIFT[layer.getAttribute("data-depth") ?? ""] ?? 0 };
          }),
          ...q("[data-pointer-depth]").map((el) => ({
            el,
            amp: 12 * Number(el.getAttribute("data-pointer-depth")),
          })),
        ]
          .filter((m): m is { el: Element; amp: number } => m.el !== null)
          .map(({ el, amp }) => ({
            amp,
            x: gsap.quickTo(el, "x", { duration: 0.9, ease: "power3" }),
            y: gsap.quickTo(el, "y", { duration: 0.9, ease: "power3" }),
          }));

        const move = (nx: number, ny: number) =>
          movers.forEach((m) => {
            m.x(-nx * m.amp);
            m.y(-ny * m.amp * 0.5);
          });
        // The hero's box is read once and again only after a scroll or resize, never on every
        // move: reading layout right after GSAP writes transforms forced a style recalc per event.
        let rect: DOMRect | null = null;
        const stale = () => (rect = null);
        const onMove = (e: PointerEvent) => {
          if (e.pointerType !== "mouse") return;
          const r = (rect ??= hero.getBoundingClientRect());
          move(
            ((e.clientX - r.left) / r.width - 0.5) * 2,
            ((e.clientY - r.top) / r.height - 0.5) * 2,
          );
        };
        const onLeave = () => move(0, 0);
        hero.addEventListener("pointermove", onMove, { passive: true });
        hero.addEventListener("pointerleave", onLeave);
        window.addEventListener("scroll", stale, { passive: true });
        window.addEventListener("resize", stale);
        return () => {
          hero.removeEventListener("pointermove", onMove);
          hero.removeEventListener("pointerleave", onLeave);
          window.removeEventListener("scroll", stale);
          window.removeEventListener("resize", stale);
        };
      });
    });

    return () => {
      cancelled = true;
      mm?.revert();
    };
  }, []);

  return null;
}
