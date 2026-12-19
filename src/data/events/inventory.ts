import type { EventIdentity } from "@/types/festival";

/**
 * Frozen event inventory — the only source of events. Final list per the owner's inventory update
 * INV-03 (decisions-log, 2026-12-10), which supersedes master prompt §6, INV-01 and INV-02.
 * 14 Technomedh · 14 Cultural · 11 Sports. Technomedh and Cultural follow the order of the official
 * registration forms; Sports keep their original order. Order drives listing order.
 *
 * Slugs are explicit and permanent, frozen so a name change can never silently change a URL.
 * Unchanged events keep their slugs; events renamed in place keep theirs (INV-03d, INV-04,
 * INV-05, INV-06): `short-film-making` ("Departmental Short Film Making Competition"),
 * `breadboard-competition` ("Bread Board Competition"), `project-competition` ("TECH-AUCTION"),
 * `sketching` ("PENCIL PLUS"), `rocketry` ("Skyspark") and `ultimate-sociotechnocart`
 * ("Ultimate Sociotechnocrat", spelling corrected).
 * Removed events are simply absent: their CMS rows, revisions and media stay in the database
 * untouched, and their old URLs 404 (no redirects).
 * Only identity lives here. Official details (rules, fees, coordinators…) are added separately once
 * official PDFs/forms exist — never invented here.
 */
export const eventInventory = [
  {
    slug: "ultimate-sociotechnocart",
    name: "Ultimate Sociotechnocrat",
    category: "technomedh",
    department: "Mechanical Engineering",
  },
  {
    slug: "project-competition",
    name: "TECH-AUCTION",
    category: "technomedh",
    department: "Electrical Engineering",
  },
  {
    slug: "green-ovation",
    name: "Green-ovation",
    category: "technomedh",
    department: "Chemical Engineering",
  },
  {
    slug: "technical-ad-mad-show",
    name: "Technical AD-MAD Show",
    category: "technomedh",
    department: "Biotechnology",
  },
  {
    slug: "bridge-battle",
    name: "Bridge Battle",
    category: "technomedh",
    department: "Civil Engineering",
  },
  {
    slug: "mock-placement",
    name: "Mock Placement",
    category: "technomedh",
    department: "Computer Technology",
  },
  {
    slug: "blind-c",
    name: "Blind-C",
    category: "technomedh",
    department: "Computer Science Engineering",
  },
  {
    slug: "zero-code",
    name: "Zero Code",
    category: "technomedh",
    department: "Information Technology",
  },
  {
    slug: "technical-quiz",
    name: "Technical Quiz",
    category: "technomedh",
    department: "Electronics and Telecommunication",
  },
  {
    slug: "breadboard-competition",
    name: "Bread Board Competition",
    category: "technomedh",
    department: "Electronics and Communication",
  },
  {
    slug: "business-ideathon",
    name: "Business Ideathon",
    category: "technomedh",
    department: "Industrial IOT",
  },
  { slug: "robo-craft", name: "Robo-Craft", category: "technomedh", department: "Robotics and AI" },
  {
    slug: "short-film-making",
    name: "Departmental Short Film Making Competition",
    category: "technomedh",
    department: "AI & DS",
  },
  {
    slug: "rocketry",
    name: "Skyspark",
    category: "technomedh",
    department: "Aeronautical Engineering",
  },
  { slug: "extempore", name: "Extempore", category: "cultural", department: "AI & DS" },
  {
    slug: "tattoo-making",
    name: "Tattoo Making",
    category: "cultural",
    department: "Information Technology",
  },
  { slug: "mime", name: "Mime", category: "cultural", department: "Computer Science Engineering" },
  { slug: "mimicry", name: "Mimicry", category: "cultural", department: "Civil Engineering" },
  {
    slug: "on-spot-painting",
    name: "On Spot Painting",
    category: "cultural",
    department: "Mechanical Engineering",
  },
  {
    slug: "on-spot-poster-making",
    name: "On Spot Poster Making",
    category: "cultural",
    department: "Industrial IOT",
  },
  {
    slug: "instant-anecdotes",
    name: "Instant Anecdotes",
    category: "cultural",
    department: "Biotechnology",
  },
  { slug: "sand-art", name: "Sand Art", category: "cultural", department: "Chemical Engineering" },
  {
    slug: "skit-competition",
    name: "Skit Competition",
    category: "cultural",
    department: "Aeronautical Engineering",
  },
  {
    slug: "mono-acting",
    name: "Mono Acting",
    category: "cultural",
    department: "Electrical Engineering",
  },
  {
    slug: "on-spot-photography",
    name: "On Spot Photography",
    category: "cultural",
    department: "Robotics and AI",
  },
  {
    slug: "face-painting",
    name: "Face Painting",
    category: "cultural",
    department: "Electronics and Telecommunication",
  },
  {
    slug: "film-making",
    name: "Film Making",
    category: "cultural",
    department: "Computer Technology",
  },
  {
    slug: "sketching",
    name: "PENCIL PLUS",
    category: "cultural",
    department: "Electronics and Communication",
  },
  { slug: "cricket", name: "Cricket", category: "sports", department: null },
  { slug: "football", name: "Football", category: "sports", department: null },
  { slug: "basketball", name: "Basketball", category: "sports", department: null },
  { slug: "volleyball", name: "Volleyball", category: "sports", department: null },
  { slug: "badminton", name: "Badminton", category: "sports", department: null },
  { slug: "chess", name: "Chess", category: "sports", department: null },
  { slug: "table-tennis", name: "Table Tennis", category: "sports", department: null },
  { slug: "long-jump", name: "Long Jump", category: "sports", department: null },
  { slug: "100m-running", name: "100m Running", category: "sports", department: null },
  { slug: "carrom", name: "Carrom", category: "sports", department: null },
  { slug: "tug-of-war", name: "Tug of War", category: "sports", department: null },
] as const satisfies readonly EventIdentity[];

/** Every valid event slug, as a literal union. */
export type EventSlug = (typeof eventInventory)[number]["slug"];
