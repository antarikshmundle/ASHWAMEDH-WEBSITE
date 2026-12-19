import { describe, expect, it } from "vitest";
import { eventInventory, events, getEventBySlug } from "@/data/events";
import { toSlug } from "@/lib/slug";

/**
 * Frozen identity snapshot (Phase 6.1). Written out independently of the inventory on purpose:
 * any change to a slug, name, vertical, department or the order fails here and must be a
 * deliberate, owner-approved edit to both lists.
 */
const FROZEN: [slug: string, name: string, category: string, department: string | null][] = [
  // INV-03 (owner, 2026-12-10): Technomedh and Cultural in the official registration-form order.
  ["ultimate-sociotechnocart", "Ultimate Sociotechnocrat", "technomedh", "Mechanical Engineering"],
  ["project-competition", "TECH-AUCTION", "technomedh", "Electrical Engineering"], // INV-04
  ["green-ovation", "Green-ovation", "technomedh", "Chemical Engineering"],
  ["technical-ad-mad-show", "Technical AD-MAD Show", "technomedh", "Biotechnology"],
  ["bridge-battle", "Bridge Battle", "technomedh", "Civil Engineering"],
  ["mock-placement", "Mock Placement", "technomedh", "Computer Technology"],
  ["blind-c", "Blind-C", "technomedh", "Computer Science Engineering"],
  ["zero-code", "Zero Code", "technomedh", "Information Technology"],
  ["technical-quiz", "Technical Quiz", "technomedh", "Electronics and Telecommunication"],
  [
    "breadboard-competition",
    "Bread Board Competition",
    "technomedh",
    "Electronics and Communication",
  ],
  ["business-ideathon", "Business Ideathon", "technomedh", "Industrial IOT"],
  ["robo-craft", "Robo-Craft", "technomedh", "Robotics and AI"],
  ["short-film-making", "Departmental Short Film Making Competition", "technomedh", "AI & DS"],
  ["rocketry", "Skyspark", "technomedh", "Aeronautical Engineering"],
  ["extempore", "Extempore", "cultural", "AI & DS"],
  ["tattoo-making", "Tattoo Making", "cultural", "Information Technology"],
  ["mime", "Mime", "cultural", "Computer Science Engineering"],
  ["mimicry", "Mimicry", "cultural", "Civil Engineering"],
  ["on-spot-painting", "On Spot Painting", "cultural", "Mechanical Engineering"],
  ["on-spot-poster-making", "On Spot Poster Making", "cultural", "Industrial IOT"],
  ["instant-anecdotes", "Instant Anecdotes", "cultural", "Biotechnology"],
  ["sand-art", "Sand Art", "cultural", "Chemical Engineering"],
  ["skit-competition", "Skit Competition", "cultural", "Aeronautical Engineering"],
  ["mono-acting", "Mono Acting", "cultural", "Electrical Engineering"],
  ["on-spot-photography", "On Spot Photography", "cultural", "Robotics and AI"],
  ["face-painting", "Face Painting", "cultural", "Electronics and Telecommunication"],
  ["film-making", "Film Making", "cultural", "Computer Technology"],
  ["sketching", "PENCIL PLUS", "cultural", "Electronics and Communication"], // INV-05
  ["cricket", "Cricket", "sports", null],
  ["football", "Football", "sports", null],
  ["basketball", "Basketball", "sports", null],
  ["volleyball", "Volleyball", "sports", null],
  ["badminton", "Badminton", "sports", null],
  ["chess", "Chess", "sports", null],
  ["table-tennis", "Table Tennis", "sports", null],
  ["long-jump", "Long Jump", "sports", null],
  ["100m-running", "100m Running", "sports", null],
  ["carrom", "Carrom", "sports", null],
  ["tug-of-war", "Tug of War", "sports", null], // added by owner correction (Phase 7.6)
];

/**
 * INV-03: events renamed in place keep their existing, permanent slug (same event, same URL, same
 * CMS row), so the slug no longer equals the slug rule applied to the new name. Only these.
 */
const KEPT_SLUGS: Record<string, string> = {
  "short-film-making": "Departmental Short Film Making Competition",
  "breadboard-competition": "Bread Board Competition",
  "project-competition": "TECH-AUCTION", // INV-04
  sketching: "PENCIL PLUS", // INV-05
  rocketry: "Skyspark", // INV-06
  "ultimate-sociotechnocart": "Ultimate Sociotechnocrat", // INV-06 (spelling corrected)
};

/** INV-03: removed from the live inventory (their database rows are kept, never deleted). */
const REMOVED = [
  "paper-presentation",
  "sdgineer",
  "bridge-modelling",
  "hackathon",
  "brand-manthan",
  "crafted-cuts",
  "on-spot-prop-story",
  "mehendi",
  "debate",
];

describe("frozen event identity (Phase 6.1)", () => {
  it("matches the frozen snapshot exactly — slugs, names, verticals, departments and order", () => {
    expect(eventInventory.map((e) => [e.slug, e.name, e.category, e.department])).toEqual(FROZEN);
  });

  it("keeps every explicit slug equal to the slug rule applied to the official name", () => {
    for (const e of eventInventory) {
      if (e.slug in KEPT_SLUGS) expect(e.name).toBe(KEPT_SLUGS[e.slug]);
      else expect(e.slug, e.name).toBe(toSlug(e.name));
    }
  });

  it("has unique, URL-safe slugs", () => {
    const slugs = eventInventory.map((e) => e.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it("feeds the UI events unchanged: same identity, order and lookup", () => {
    expect(events.map((e) => [e.slug, e.name, e.category, e.department])).toEqual(FROZEN);
    for (const [slug, name] of FROZEN) expect(getEventBySlug(slug)?.name).toBe(name);
  });

  it("no longer lists the removed events (INV-03), and gives none of them a redirect", () => {
    const live = new Set<string>(eventInventory.map((e) => e.slug));
    for (const slug of REMOVED) {
      expect(live.has(slug), slug).toBe(false);
      expect(getEventBySlug(slug), slug).toBeUndefined();
    }
  });
});
