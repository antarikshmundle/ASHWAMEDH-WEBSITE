import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { notFound } from "next/navigation";
import { departments } from "@/data/departments";
import { placeholders, resultsCopy } from "@/lib/display";
import { TROPHY_LABELS } from "@/lib/trophies";
import {
  owner,
  resetResultsDb,
  serverMock,
  startResultsDb,
  state,
  stopResultsDb,
} from "../helpers/results-db";

/**
 * R2-6 Phase 2: the public Results surfaces end to end on the server — the REAL migrations (PGlite),
 * the real R2-3 services and the real pages/components rendered to HTML: /leaderboard, the footer
 * link, the homepage Results & Trophy Winners section and the event-detail winners block. No
 * Supabase, no network.
 *
 * LIMITATIONS (what these tests do NOT prove):
 *   - Event-page tests mock `loadEvent` (event content) with the repository event, because the
 *     PGlite test adapter does not support the `select("*")` that loader uses. The winners still come
 *     from the real `loadPublicEventWinners()` reading the PGlite database.
 *   - The adapter is PostgREST-like, not real PostgREST / Supabase roles; Next.js fetch caching and
 *     tag invalidation are not exercised (tag usage is asserted in cms-results.test.ts).
 *   - Nothing here is production verification.
 *
 * TEST FIXTURES ONLY: which department "wins" what is arbitrary, not real results.
 */

const [A, B, C, Dd] = departments.map((d) => d.id) as string[];
const NAME = Object.fromEntries(departments.map((d) => [d.id, d.name])) as Record<string, string>;

vi.mock("@/lib/admin/auth", () => ({ requireAdmin: async () => ({ sub: "admin" }) }));
vi.mock("next/cache", () => ({ updateTag: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/cms/server", () => serverMock);
// Event identity/content is out of scope here (and select("*") is not supported by the test
// adapter): the event itself comes from the repository; the winners come from the database.
vi.mock("@/lib/cms/events", async () => {
  const { getEventBySlug } = await import("@/data/events");
  return { loadEvent: async (slug: string) => getEventBySlug(slug) };
});

const svc = await import("@/lib/cms/results");
const LeaderboardPage = (await import("@/app/leaderboard/page")).default;
const { metadata } = await import("@/app/leaderboard/page");
const { HomeResults } = await import("@/components/home/home-results");
const HomePage = (await import("@/app/page")).default;
const { SiteFooter } = await import("@/components/layout/site-footer");
const EventPage = (await import("@/app/events/[slug]/page")).default;
const { EventDetail } = await import("@/components/sections/event-detail");

beforeAll(() => startResultsDb(), 60_000);
afterAll(() => stopResultsDb());
beforeEach(async () => {
  await resetResultsDb();
  vi.stubEnv("CMS_CONTENT_SOURCE", "database");
});

/* ---------- helpers ---------- */

const ok = { ok: true };
/** A Next.js control-flow error (notFound()) thrown from inside a results read. */
const throwControlFlow = () => {
  notFound();
};
const isNotFoundError = (e: unknown) =>
  String((e as { digest?: string })?.digest ?? "").startsWith("NEXT_HTTP_ERROR_FALLBACK;404");
const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ");

type Switches = {
  publicLeaderboard?: boolean;
  homepageSection?: boolean;
  danceResults?: boolean;
  dancePoints?: boolean;
};
const setSwitches = (s: Switches) =>
  owner(
    `update public.results_settings set public_leaderboard_visible = $1, homepage_section_visible = $2,
      dance_results_visible = $3, dance_points_enabled = $4 where id = 1`,
    [!!s.publicLeaderboard, !!s.homepageSection, !!s.danceResults, !!s.dancePoints],
  );
const ALL_ON = {
  publicLeaderboard: true,
  homepageSection: true,
  danceResults: true,
  dancePoints: true,
};

const SECRET_NOTE = "PRIVATE-ADMIN-NOTE-7f3a";
const SECRET_REASON = "PRIVATE-VOID-REASON-91c2";

const eventResult = async (
  eventSlug: string,
  departmentId: string,
  status: "published" | "draft" = "published",
  position = "1",
) =>
  expect(
    await svc.createEventResult({
      eventSlug,
      position,
      departmentId,
      status,
      adminNote: SECRET_NOTE,
    }),
  ).toEqual(ok);

const eventRows = async () => (await svc.listResultsForAdmin())!.eventResults;
/** Publishes and then voids a result for `department`, with a private reason. */
const voidedResult = async (eventSlug: string, departmentId: string) => {
  await eventResult(eventSlug, departmentId);
  const row = (await eventRows()).find(
    (r) => r.event_slug === eventSlug && r.department_id === departmentId,
  )!;
  expect(await svc.voidEventResult(String(row.id), String(row.version), SECRET_REASON)).toEqual(ok);
};

const renderLeaderboard = async () => html(await LeaderboardPage());
const renderHome = async () => {
  const node = await HomeResults();
  return node ? html(node) : "";
};
const renderFooter = async () => html(await SiteFooter());
const eventPage = async (slug: string) =>
  (await EventPage({ params: Promise.resolve({ slug }) } as never)) as ReactElement<{
    winners: { position: number; departmentId: string }[];
  }>;
const renderEvent = async (slug: string) => html(await eventPage(slug));

/** Nothing private, draft-only or voided may reach a public surface. */
const expectNoPrivate = (markup: string) => {
  for (const secret of [SECRET_NOTE, SECRET_REASON, "admin_note", "void_reason", "changed_by"])
    expect(markup).not.toContain(secret);
};

/**
 * The official department master order (src/data/departments.ts, INV-03 / U-8), written out here so
 * a reordering of the master data is caught by this test rather than silently followed.
 */
const MASTER_ORDER = [
  "Mechanical Engineering",
  "Electrical Engineering",
  "Chemical Engineering",
  "Biotechnology",
  "Civil Engineering",
  "Computer Technology",
  "Computer Science Engineering",
  "Information Technology",
  "Electronics and Telecommunication",
  "Electronics and Communication",
  "Industrial IOT",
  "Robotics and AI",
  "AI & DS",
  "Aeronautical Engineering",
];

type TableRow = { rank: string; name: string; points: number };
/** Every points table in the markup, by caption: its body rows as rendered (rank text, name, points). */
const pointsTables = (markup: string): Record<string, TableRow[]> =>
  Object.fromEntries(
    [...markup.matchAll(/<table[\s\S]*?<\/table>/g)].map(([table]) => {
      const caption = text(/<caption[^>]*>([\s\S]*?)<\/caption>/.exec(table)![1]!).trim();
      const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(table)![1]!;
      const rows = [...body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(([, row]) => {
        const cells = [...row!.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) =>
          text(m[1]!).trim(),
        );
        return { rank: cells[0]!, name: cells[1]!, points: Number(cells[2]) };
      });
      return [caption, rows];
    }),
  );
const UNPLACED = `– ${resultsCopy.noPoints}`;

/* ---------- /leaderboard ---------- */

describe("/leaderboard (R2-6): the canonical public Results page", () => {
  it("keeps its metadata and canonical URL", () => {
    expect(metadata).toMatchObject({
      title: "Leaderboard",
      alternates: { canonical: "/leaderboard" },
    });
  });

  it("switch OFF → the hidden notice, and nothing is published even with results", async () => {
    await eventResult("zero-code", A!);
    const out = await renderLeaderboard();
    expect(out).toContain(placeholders.leaderboard);
    expect(out).not.toContain(NAME[A!]!);
    expect(out).not.toContain("data-trophy");
  });

  it("switch ON with nothing published → the empty state (drafts do not count)", async () => {
    await setSwitches(ALL_ON);
    await eventResult("zero-code", A!, "draft");
    const out = await renderLeaderboard();
    expect(out).toContain(placeholders.leaderboardEmpty);
    expect(out).not.toContain(NAME[A!]!);
    expectNoPrivate(out);
  });

  it("read error → an error notice, never stale or invented results", async () => {
    await setSwitches(ALL_ON);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    state.inject = (call) =>
      call.table === "event_results"
        ? { data: null, error: { code: "XX000", message: "down" } }
        : undefined;
    const out = await renderLeaderboard();
    expect(out).toContain('role="alert"');
    expect(out).toContain("could not be loaded");
    expect(out).not.toContain("data-trophy");
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("a Next.js control-flow error from the loader is rethrown, not shown as the error notice", async () => {
    await setSwitches(ALL_ON);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    state.inject = (call) => (call.table === "event_results" ? throwControlFlow() : undefined);
    const thrown = await LeaderboardPage().then(
      () => null,
      (e: unknown) => e,
    );
    expect(isNotFoundError(thrown)).toBe(true);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("published results → all boards in order, all 14 departments, no 'last updated', no private data", async () => {
    await setSwitches({ publicLeaderboard: true });
    await eventResult("zero-code", A!);
    await eventResult("extempore", B!);
    await eventResult("cricket", C!, "draft"); // draft: never public
    await voidedResult("rocketry", Dd!); // voided: never public
    expect(
      await svc.createWinnerOnlyResult({
        trophy: "marchpast",
        departmentId: C!,
        status: "published",
      }),
    ).toEqual(ok);
    const out = await renderLeaderboard();
    const order = [
      "sports",
      "technomedh",
      "cultural-events",
      "marchpast",
      "best-ambience-decoration",
    ];
    const at = order.map((t) => out.indexOf(`data-trophy="${t}"`));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    // Dance visibility is OFF → no Dance block at all.
    expect(out).not.toContain('data-trophy="cultural-dance"');
    // Every department appears in each points table (3 boards).
    for (const d of departments)
      expect(text(out).split(d.name).length - 1, d.name).toBeGreaterThanOrEqual(3);
    // Holders: A (Technomedh), B (Cultural Events), C (Marchpast). Sports: nothing published.
    const tech = out.slice(at[1], at[2]);
    expect(tech).toContain('data-outcome="winner"');
    expect(tech).toContain(NAME[A!]!);
    const sports = out.slice(at[0], at[1]);
    expect(sports).not.toContain("data-outcome=");
    expect(sports).toContain(resultsCopy.notAnnounced);
    expect(out.slice(at[3], at[4])).toContain(NAME[C!]!);
    expect(text(out.slice(at[4]))).toContain(resultsCopy.notAnnounced);
    expect(out).not.toContain("last updated");
    expectNoPrivate(out);
  });

  it("points tables: exactly 14 rows each, official master order, tied ranks shared in master order", async () => {
    expect(departments.map((d) => d.name)).toEqual(MASTER_ORDER);
    await setSwitches(ALL_ON);
    // Technomedh: Dd and B tie on 20 (Dd entered first — display order must still be master order),
    // C has 10. Cultural Events / Sports: nothing published.
    await eventResult("zero-code", Dd!);
    await eventResult("blind-c", B!);
    await eventResult("rocketry", C!, "published", "2");
    // Dance points: A and C tie on 40, B has 5.
    for (const [d, points] of [
      [C!, "40"],
      [A!, "40"],
      [B!, "5"],
    ] as const)
      expect(await svc.createDancePoints({ departmentId: d, points, status: "published" })).toEqual(
        ok,
      );
    const tables = pointsTables(await renderLeaderboard());
    const captions = [
      resultsCopy.standingsCaption(TROPHY_LABELS.sports),
      resultsCopy.standingsCaption(TROPHY_LABELS.technomedh),
      resultsCopy.standingsCaption(TROPHY_LABELS["cultural-events"]),
      resultsCopy.dancePointsCaption,
    ];
    expect(Object.keys(tables)).toEqual(captions);
    for (const caption of captions) expect(tables[caption], caption).toHaveLength(14);

    const unplacedInMasterOrder = (placed: string[]) =>
      MASTER_ORDER.filter((n) => !placed.includes(n)).map((name) => ({
        rank: UNPLACED,
        name,
        points: 0,
      }));
    const [sportsCaption, techCaption, culturalCaption, danceCaption] = captions;
    expect(tables[techCaption!]).toEqual([
      { rank: "=1", name: NAME[B!], points: 20 }, // master order within the tie: B before Dd
      { rank: "=1", name: NAME[Dd!], points: 20 },
      { rank: "3", name: NAME[C!], points: 10 }, // competition ranking: 1, 1, 3
      ...unplacedInMasterOrder([NAME[B!]!, NAME[Dd!]!, NAME[C!]!]),
    ]);
    expect(tables[danceCaption!]).toEqual([
      { rank: "=1", name: NAME[A!], points: 40 }, // A before C (master order), entered after C
      { rank: "=1", name: NAME[C!], points: 40 },
      { rank: "3", name: NAME[B!], points: 5 },
      ...unplacedInMasterOrder([NAME[A!]!, NAME[C!]!, NAME[B!]!]),
    ]);
    // Boards with nothing published still list all 14, exactly in master order, unranked.
    for (const caption of [culturalCaption!, sportsCaption!])
      expect(tables[caption]).toEqual(unplacedInMasterOrder([]));
  });

  it("Dance: hidden while visibility is OFF; placings without points while Points is OFF; points table when ON", async () => {
    await setSwitches({ publicLeaderboard: true });
    expect(
      await svc.createDancePlacing({ position: "1", departmentId: B!, status: "published" }),
    ).toEqual(ok);
    expect(
      await svc.createDancePoints({ departmentId: B!, points: "40", status: "published" }),
    ).toEqual(ok);
    expect(await renderLeaderboard()).not.toContain('data-trophy="cultural-dance"');

    await setSwitches({ publicLeaderboard: true, danceResults: true });
    let out = await renderLeaderboard();
    let dance = out.slice(out.indexOf('data-trophy="cultural-dance"'));
    expect(dance).toContain(resultsCopy.placings);
    expect(dance).toContain(NAME[B!]!);
    expect(out).not.toContain(resultsCopy.dancePointsCaption);

    await setSwitches(ALL_ON);
    out = await renderLeaderboard();
    dance = out.slice(out.indexOf('data-trophy="cultural-dance"'));
    expect(out).toContain(resultsCopy.dancePointsCaption);
    expect(dance).toContain('data-outcome="winner"');
  });

  it("A-3: zero top Dance points → no winner, no tie, no first-place card", async () => {
    await setSwitches(ALL_ON);
    for (const d of [A!, B!])
      expect(
        await svc.createDancePoints({ departmentId: d, points: "0", status: "published" }),
      ).toEqual(ok);
    expect(
      await svc.createDancePlacing({ position: "1", departmentId: A!, status: "published" }),
    ).toEqual(ok);
    const out = await renderLeaderboard();
    const dance = out.slice(
      out.indexOf('data-trophy="cultural-dance"'),
      out.indexOf('data-trophy="marchpast"'),
    );
    expect(dance).not.toContain("data-outcome=");
    expect(dance).not.toContain(resultsCopy.pendingOwnerWording.awaitingConfirmation);
    expect(dance).toContain(resultsCopy.notAnnounced);
  });

  it("an undecided first-place tie is 'awaiting confirmation', never a holder; a stale decision is ignored", async () => {
    await setSwitches({ publicLeaderboard: true });
    await eventResult("zero-code", A!);
    await eventResult("blind-c", B!);
    let out = await renderLeaderboard();
    let tech = out.slice(
      out.indexOf('data-trophy="technomedh"'),
      out.indexOf('data-trophy="cultural-events"'),
    );
    expect(tech).toContain('data-outcome="tie-pending"');
    expect(tech).not.toContain(resultsCopy.holder);

    // A published decision applies …
    const fp = (await svc.listResultsForAdmin())!.trophies.technomedh.fingerprint;
    expect(
      await svc.recordTieResolution({
        trophy: "technomedh",
        departmentIds: [B!],
        reason: SECRET_REASON,
        publish: true,
        expectedCurrentId: null,
        seenFingerprint: fp,
      }),
    ).toEqual(ok);
    out = await renderLeaderboard();
    tech = out.slice(
      out.indexOf('data-trophy="technomedh"'),
      out.indexOf('data-trophy="cultural-events"'),
    );
    expect(tech).toContain('data-outcome="resolved-single"');
    expectNoPrivate(out);

    // … until the result set changes: then the tie is pending again (stale decision not shown).
    await eventResult("rocketry", C!);
    await eventResult("rocketry", A!, "published", "2");
    await eventResult("rocketry", B!, "published", "2");
    out = await renderLeaderboard();
    tech = out.slice(
      out.indexOf('data-trophy="technomedh"'),
      out.indexOf('data-trophy="cultural-events"'),
    );
    expect(tech).not.toContain('data-outcome="resolved-single"');
    expect(tech).toContain('data-outcome="tie-pending"');
  });
});

/* ---------- footer ---------- */

describe("footer Leaderboard link (R2-6): follows the Results 'Public leaderboard' switch", () => {
  it("OFF → no link; ON → link; read error → no link (fails safe)", async () => {
    expect(await renderFooter()).not.toContain('href="/leaderboard"');
    await setSwitches({ publicLeaderboard: true });
    expect(await renderFooter()).toContain('href="/leaderboard"');
    state.inject = (call) =>
      call.table === "results_settings"
        ? { data: null, error: { code: "XX000", message: "down" } }
        : undefined;
    expect(await renderFooter()).not.toContain('href="/leaderboard"');
  });

  it("only the leaderboard switch matters (homepage switch alone shows no link)", async () => {
    await setSwitches({ homepageSection: true, danceResults: true, dancePoints: true });
    expect(await renderFooter()).not.toContain('href="/leaderboard"');
  });
});

/* ---------- homepage ---------- */

describe("homepage Results & Trophy Winners (R2-6, U-9)", () => {
  it("sits immediately above the Campus Navigator (VenueMap section), which is unchanged", () => {
    const root = HomePage() as ReactElement<{ children: ReactNode[] }>;
    const children = (root.props.children as ReactNode[]).filter(isValidElement) as ReactElement<{
      "aria-labelledby"?: string;
    }>[];
    const i = children.findIndex((c) => c.type === HomeResults);
    expect(i).toBeGreaterThan(-1);
    expect(children[i + 1]!.props["aria-labelledby"]).toBe("venue-title");
  });

  it("homepage switch OFF → nothing rendered (even with the leaderboard ON and results)", async () => {
    await setSwitches({ publicLeaderboard: true });
    await eventResult("zero-code", A!);
    expect(await HomeResults()).toBeNull();
  });

  it("ON → compact trophy cards only (no tables, no standings, no placings), no private data", async () => {
    await setSwitches({ homepageSection: true });
    await eventResult("zero-code", A!);
    await eventResult("cricket", B!, "draft");
    await voidedResult("extempore", C!);
    const out = await renderHome();
    expect(text(out)).toContain(resultsCopy.homeTitle);
    expect(out).not.toContain("<table");
    expect(out).not.toContain(resultsCopy.placings);
    expect(out).not.toContain("Rank");
    for (const t of [
      "technomedh",
      "cultural-events",
      "sports",
      "marchpast",
      "best-ambience-decoration",
    ])
      expect(out).toContain(`data-trophy="${t}"`);
    const tech = out.slice(
      out.indexOf('data-trophy="technomedh"'),
      out.indexOf('data-trophy="cultural-events"'),
    );
    expect(tech).toContain('data-outcome="winner"');
    expect(tech).toContain(NAME[A!]!);
    expect(out).not.toContain(NAME[B!]!); // draft
    expect(out).not.toContain(NAME[C!]!); // voided
    expectNoPrivate(out);
  });

  it("Dance visibility OFF → no Dance card; ON → a Dance card (A-3: zero points shows no holder)", async () => {
    await setSwitches({ homepageSection: true, dancePoints: true });
    expect(
      await svc.createDancePoints({ departmentId: A!, points: "0", status: "published" }),
    ).toEqual(ok);
    let out = await renderHome();
    expect(out).not.toContain('data-trophy="cultural-dance"');
    expect(out).not.toContain(TROPHY_LABELS["cultural-dance"]);
    expect(out).toContain('data-trophy="sports"'); // the rest of the section still renders

    await setSwitches({ homepageSection: true, danceResults: true, dancePoints: true });
    out = await renderHome();
    // The Dance card itself (cards follow TROPHIES order: … cultural-dance, marchpast …).
    const danceCard = () =>
      out.slice(
        out.indexOf('data-trophy="cultural-dance"'),
        out.indexOf('data-trophy="marchpast"'),
      );
    let dance = danceCard();
    expect(out.indexOf('data-trophy="cultural-dance"')).toBeGreaterThan(-1);
    expect(dance).toContain(TROPHY_LABELS["cultural-dance"]);
    expect(dance).toContain('data-outcome="no-result"');
    expect(dance).toContain(resultsCopy.notAnnounced);
    expect(dance).not.toContain(resultsCopy.holder);
    expect(dance).not.toContain(resultsCopy.pendingOwnerWording.awaitingConfirmation);
    expect(dance).not.toContain(NAME[A!]!);

    // Once the top points are above 0 the same card shows the holder.
    expect(
      await svc.createDancePoints({ departmentId: B!, points: "30", status: "published" }),
    ).toEqual(ok);
    out = await renderHome();
    dance = danceCard();
    expect(dance).toContain('data-outcome="winner"');
    expect(text(dance)).toContain(`${resultsCopy.holder}: ${NAME[B!]}`);
  });

  it("'View Full Results' → /leaderboard only while the leaderboard is public", async () => {
    await setSwitches({ homepageSection: true });
    let out = await renderHome();
    expect(out).not.toContain('href="/leaderboard"');
    expect(out).not.toContain(resultsCopy.viewFullResults);
    await setSwitches({ homepageSection: true, publicLeaderboard: true });
    out = await renderHome();
    expect(out).toContain('href="/leaderboard"');
    expect(out).toContain(resultsCopy.viewFullResults);
  });

  it("read error → the section is left out and the homepage still renders", async () => {
    await setSwitches({ homepageSection: true });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    state.inject = (call) =>
      call.table === "event_results"
        ? { data: null, error: { code: "XX000", message: "down" } }
        : undefined;
    expect(await HomeResults()).toBeNull();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("an undecided tie shows 'awaiting confirmation', never a holder", async () => {
    await setSwitches({ homepageSection: true });
    await eventResult("zero-code", A!);
    await eventResult("blind-c", B!);
    const out = await renderHome();
    const tech = out.slice(
      out.indexOf('data-trophy="technomedh"'),
      out.indexOf('data-trophy="cultural-events"'),
    );
    expect(tech).toContain('data-outcome="tie-pending"');
    expect(tech).toContain(resultsCopy.pendingOwnerWording.awaitingConfirmation);
    expect(tech).not.toContain(resultsCopy.holder);
  });
});

/* ---------- event detail ---------- */

describe("event-detail winners block (R2-6, U-18)", () => {
  it("published, active results render immediately below the tabs (no switch applies)", async () => {
    await eventResult("zero-code", A!);
    await eventResult("zero-code", B!, "published", "2");
    const page = await eventPage("zero-code");
    expect(page.type).toBe(EventDetail);
    expect(page.props.winners).toEqual([
      { position: 1, departmentId: A },
      { position: 2, departmentId: B },
    ]);
    const out = html(page);
    const tabs = out.indexOf('role="tablist"');
    const block = out.indexOf('aria-labelledby="event-winners-title"');
    const sectionEnd = out.indexOf("</section>", block);
    expect(tabs).toBeGreaterThan(-1);
    expect(block).toBeGreaterThan(tabs);
    // Inside the same "Event information" section as the tabs, after them.
    const info = out.lastIndexOf('aria-label="Event information"', block);
    expect(info).toBeGreaterThan(-1);
    expect(info).toBeLessThan(tabs);
    expect(sectionEnd).toBeGreaterThan(block);
    const winners = text(out.slice(block));
    expect(winners).toContain(`1st ${NAME[A!]}`);
    expect(winners).toContain(`2nd ${NAME[B!]}`);
    expectNoPrivate(out);
  });

  it("no published results → no block; drafts and voided results never appear", async () => {
    await eventResult("zero-code", A!, "draft");
    await voidedResult("zero-code", B!);
    const page = await eventPage("zero-code");
    expect(page.props.winners).toEqual([]);
    const out = html(page);
    expect(out).not.toContain("event-winners-title");
    expect(out).not.toContain(NAME[A!]!);
    expect(out).not.toContain(NAME[B!]!);
    expectNoPrivate(out);
  });

  it("other events' winners stay on their own pages", async () => {
    await eventResult("extempore", A!);
    expect((await eventPage("zero-code")).props.winners).toEqual([]);
    expect((await eventPage("extempore")).props.winners).toEqual([
      { position: 1, departmentId: A },
    ]);
  });

  it("a Next.js control-flow error from the winners read is rethrown (not swallowed)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    state.inject = (call) => (call.table === "event_results" ? throwControlFlow() : undefined);
    const thrown = await eventPage("zero-code").then(
      () => null,
      (e: unknown) => e,
    );
    expect(isNotFoundError(thrown)).toBe(true);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("read error → the block is hidden and the page still renders", async () => {
    await eventResult("zero-code", A!);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    state.inject = (call) =>
      call.table === "event_results"
        ? { data: null, error: { code: "XX000", message: "down" } }
        : undefined;
    const out = await renderEvent("zero-code");
    expect(out).toContain('role="tablist"');
    expect(out).not.toContain("event-winners-title");
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
