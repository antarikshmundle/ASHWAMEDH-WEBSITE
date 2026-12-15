import type { ReactElement, ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { departments } from "@/data/departments";
import { placeholders, resultsCopy } from "@/lib/display";

/**
 * LOCAL RESULTS PREVIEW (development only, explicit opt-in): the public Results surfaces read the
 * SAME local-memory database the /admin/results services write to. Real path end to end: the real
 * server.ts local-memory branch, the real admin services writing, the real public loaders, pages and
 * components reading. Supabase is never contacted: the Supabase client factory and fetch throw.
 *
 * TEST FIXTURES ONLY: which department "wins" what is arbitrary, not real results.
 */

const PRODUCTION_URL = "https://vmggxvdyjqirygjpugkt.supabase.co";
const [A, B, C] = departments.map((d) => d.id) as string[];
const NAME = Object.fromEntries(departments.map((d) => [d.id, d.name])) as Record<string, string>;
const SECRET_NOTE = "PRIVATE-ADMIN-NOTE-preview-5b1";
const SECRET_REASON = "PRIVATE-VOID-REASON-preview-9d4";

const createCmsClient = vi.fn(() => {
  throw new Error("createCmsClient must never be called in local-memory mode");
});
vi.mock("@/lib/cms/client", () => ({ createCmsClient, publicFileUrl: vi.fn() }));
vi.mock("@/lib/admin/auth", () => ({ requireAdmin: async () => ({ sub: "admin" }) }));
vi.mock("next/cache", () => ({ updateTag: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const config = await import("@/lib/cms/config");
const { localMemoryDb } = await import("@/lib/cms/local-memory");
const svc = await import("@/lib/cms/results");
const LeaderboardPage = (await import("@/app/leaderboard/page")).default;
const { HomeResults } = await import("@/components/home/home-results");
const { SiteFooter } = await import("@/components/layout/site-footer");
const EventPage = (await import("@/app/events/[slug]/page")).default;

const fetchSpy = vi.fn(async () => {
  throw new Error("fetch must never be called in local-memory mode");
});

/** The exact localhost preview environment (with the production project present but unused). */
const enablePreview = () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("CMS_CONTENT_SOURCE", "local-memory");
  vi.stubEnv("LOCAL_RESULTS_PREVIEW", "true");
};

type ExecDb = { exec(sql: string): Promise<unknown> };
const db = async () => (await localMemoryDb()) as unknown as ExecDb;

beforeEach(async () => {
  vi.stubEnv("SUPABASE_URL", PRODUCTION_URL);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "x".repeat(40));
  vi.stubGlobal("fetch", fetchSpy);
  enablePreview();
  // Fresh data in the shared dev database: empty results, all four switches OFF.
  await (
    await db()
  ).exec(`reset role;
    truncate public.event_results, public.dance_placings, public.dance_points,
             public.winner_only_results, public.trophy_tie_resolutions;
    update public.results_settings set public_leaderboard_visible = false, homepage_section_visible = false,
      dance_results_visible = false, dance_points_enabled = false where id = 1;
    set role service_role;`);
  createCmsClient.mockClear();
  fetchSpy.mockClear();
}, 60_000);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  const holder = globalThis as { localMemoryDb?: Promise<{ close?: () => Promise<void> }> };
  await (await holder.localMemoryDb)?.close?.();
});

/* ---------- helpers ---------- */

const ok = { ok: true };
const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

const setSwitches = async (s: {
  publicLeaderboard?: boolean;
  homepageSection?: boolean;
  danceResults?: boolean;
  dancePoints?: boolean;
}) => {
  for (const [key, value] of Object.entries(s)) {
    const version = (await svc.listResultsForAdmin())!.settingsVersion!;
    expect(await svc.setResultsSetting(key, value, version), key).toEqual(ok);
  }
};
const ALL_ON = {
  publicLeaderboard: true,
  homepageSection: true,
  danceResults: true,
  dancePoints: true,
};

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

const voidedResult = async (eventSlug: string, departmentId: string) => {
  await eventResult(eventSlug, departmentId);
  const row = (await svc.listResultsForAdmin())!.eventResults.find(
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

const expectNoPrivate = (value: string) => {
  for (const secret of [SECRET_NOTE, SECRET_REASON, "admin_note", "void_reason", "changed_by"])
    expect(value).not.toContain(secret);
  // No internal record / decision ids (uuids) in public output.
  expect(value).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
};
const expectNoSupabase = () => {
  expect(createCmsClient).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
};

/* ---------- the gate ---------- */

describe("activation gate: development + exact opt-in + local-memory, fails closed", () => {
  const base = {
    NODE_ENV: "development",
    CMS_CONTENT_SOURCE: "local-memory",
    LOCAL_RESULTS_PREVIEW: "true",
  };

  it("enabled only when every condition holds exactly", () => {
    expect(config.localResultsPreviewEnabled(base)).toBe(true);
  });

  it("disabled by default (no flag, no environment)", () => {
    expect(config.localResultsPreviewEnabled({})).toBe(false);
    expect(config.localResultsPreviewEnabled({ ...base, LOCAL_RESULTS_PREVIEW: undefined })).toBe(
      false,
    );
  });

  it("disabled for any NODE_ENV but development — and never throws in production", () => {
    for (const NODE_ENV of ["production", "test", "", undefined, "Development", "development "])
      expect(config.localResultsPreviewEnabled({ ...base, NODE_ENV }), String(NODE_ENV)).toBe(
        false,
      );
  });

  it("disabled for any flag value but the exact string 'true'", () => {
    for (const flag of ["", "1", "yes", "TRUE", "True", " true", "true ", "on", "false"])
      expect(
        config.localResultsPreviewEnabled({ ...base, LOCAL_RESULTS_PREVIEW: flag }),
        JSON.stringify(flag),
      ).toBe(false);
  });

  it("disabled during a production build and outside local-memory mode", () => {
    expect(
      config.localResultsPreviewEnabled({ ...base, NEXT_PHASE: "phase-production-build" }),
    ).toBe(false);
    for (const CMS_CONTENT_SOURCE of [undefined, "repository", "database"])
      expect(
        config.localResultsPreviewEnabled({ ...base, CMS_CONTENT_SOURCE }),
        String(CMS_CONTENT_SOURCE),
      ).toBe(false);
  });

  it("disabled on Cloudflare Workers even with a development environment", () => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    expect(config.localResultsPreviewEnabled(base)).toBe(false);
  });

  it("the flag is in no deployment configuration and no committed env example", async () => {
    const { readFileSync, existsSync } = await import("node:fs");
    for (const file of ["wrangler.jsonc", "wrangler.toml", "open-next.config.ts", ".env.example"])
      if (existsSync(file))
        expect(readFileSync(file, "utf8"), file).not.toContain("LOCAL_RESULTS_PREVIEW");
  });
});

/* ---------- preview ON: the admin's local-memory data on the public surfaces ---------- */

describe("preview ON: public surfaces read the admin's local-memory database", () => {
  it("published results appear on /leaderboard, the homepage and the footer; drafts and voided do not", async () => {
    await setSwitches({ publicLeaderboard: true, homepageSection: true });
    await eventResult("zero-code", A!);
    await eventResult("cricket", B!, "draft");
    await voidedResult("extempore", C!);

    const board = await renderLeaderboard();
    const tech = board.slice(
      board.indexOf('data-trophy="technomedh"'),
      board.indexOf('data-trophy="cultural-events"'),
    );
    expect(tech).toContain('data-outcome="winner"');
    expect(tech).toContain(NAME[A!]!);
    // B (draft) and C (voided) hold nothing and have 0 points everywhere.
    expect(board).not.toContain('data-outcome="tie-pending"');
    const data = (await svc.loadPublicLeaderboardResults())!;
    const pointsOf = (id: string) =>
      Object.values(data.boards).flatMap((b) =>
        b.standings.filter((s) => s.departmentId === id).map((s) => s.points),
      );
    expect(pointsOf(B!)).toEqual([0, 0, 0]);
    expect(pointsOf(C!)).toEqual([0, 0, 0]);

    const home = await renderHome();
    expect(home).toContain('data-trophy="technomedh" data-outcome="winner"');
    expect(home).toContain(NAME[A!]!);
    expect(home).not.toContain(NAME[B!]!);
    expect(home).not.toContain(NAME[C!]!);
    expect(home).toContain('href="/leaderboard"');

    expect(await renderFooter()).toContain('href="/leaderboard"');

    for (const out of [board, home, JSON.stringify(data)]) expectNoPrivate(out);
    expectNoSupabase();
  });

  it("visibility switches are respected (all OFF → hidden notice, no section, no footer link)", async () => {
    await eventResult("zero-code", A!);
    expect(await renderLeaderboard()).toContain(placeholders.leaderboard);
    expect(await HomeResults()).toBeNull();
    expect(await renderFooter()).not.toContain('href="/leaderboard"');

    // Homepage ON only: section without the /leaderboard link; leaderboard still hidden.
    await setSwitches({ homepageSection: true });
    const home = await renderHome();
    expect(home).toContain(NAME[A!]!);
    expect(home).not.toContain('href="/leaderboard"');
    expect(await renderLeaderboard()).toContain(placeholders.leaderboard);

    // Leaderboard ON with nothing published → the empty state.
    await (await db()).exec("reset role; truncate public.event_results; set role service_role;");
    await setSwitches({ publicLeaderboard: true });
    expect(await renderLeaderboard()).toContain(placeholders.leaderboardEmpty);
    expectNoSupabase();
  });

  it("Dance visibility OFF hides Dance everywhere; A-3: top points 0 → no holder, no tie", async () => {
    await setSwitches({ publicLeaderboard: true, homepageSection: true, dancePoints: true });
    for (const d of [A!, B!])
      expect(
        await svc.createDancePoints({ departmentId: d, points: "0", status: "published" }),
      ).toEqual(ok);
    expect(
      await svc.createDancePlacing({ position: "1", departmentId: A!, status: "published" }),
    ).toEqual(ok);
    expect(await renderLeaderboard()).not.toContain('data-trophy="cultural-dance"');
    expect(await renderHome()).not.toContain('data-trophy="cultural-dance"');

    await setSwitches({ danceResults: true });
    const board = await renderLeaderboard();
    const dance = board.slice(
      board.indexOf('data-trophy="cultural-dance"'),
      board.indexOf('data-trophy="marchpast"'),
    );
    expect(dance).toContain(resultsCopy.placings);
    expect(dance).not.toContain("data-outcome=");
    expect(dance).not.toContain(resultsCopy.pendingOwnerWording.awaitingConfirmation);
    const home = await renderHome();
    const card = home.slice(
      home.indexOf('data-trophy="cultural-dance"'),
      home.indexOf('data-trophy="marchpast"'),
    );
    expect(card).toContain('data-outcome="no-result"');
    expect(card).not.toContain(resultsCopy.holder);
    expectNoSupabase();
  });

  it("event winners: only the matching event's published, active winners; no switch needed", async () => {
    await eventResult("zero-code", A!);
    await eventResult("zero-code", B!, "published", "2");
    await eventResult("extempore", C!);
    await eventResult("blind-c", C!, "draft");
    await voidedResult("rocketry", B!);
    expect((await eventPage("zero-code")).props.winners).toEqual([
      { position: 1, departmentId: A },
      { position: 2, departmentId: B },
    ]);
    expect((await eventPage("extempore")).props.winners).toEqual([
      { position: 1, departmentId: C },
    ]);
    expect((await eventPage("blind-c")).props.winners).toEqual([]);
    expect((await eventPage("rocketry")).props.winners).toEqual([]);
    const out = html(await eventPage("zero-code"));
    expect(text(out)).toContain(`1st ${NAME[A!]}`);
    expect(out).toContain('aria-labelledby="event-winners-title"');
    expectNoPrivate(out);
    expectNoSupabase();
  });
});

/* ---------- preview OFF: behaviour unchanged ---------- */

describe("preview OFF: unchanged behaviour, nothing read from the local-memory database", () => {
  const seed = async () => {
    await setSwitches(ALL_ON);
    await eventResult("zero-code", A!);
  };
  const expectAllHidden = async () => {
    expect(await svc.loadPublicLeaderboardResults()).toBeNull();
    expect(await svc.loadHomepageResults()).toBeNull();
    expect(await svc.loadPublicEventWinners()).toBeNull();
    expect(await svc.resultsLeaderboardVisible()).toBe(false);
    expect(await renderLeaderboard()).toContain(placeholders.leaderboard);
    expect(await HomeResults()).toBeNull();
    expect(await renderFooter()).not.toContain('href="/leaderboard"');
    expect((await eventPage("zero-code")).props.winners).toEqual([]);
  };

  it("local-memory without the flag: the public site reads the repository, as before", async () => {
    await seed();
    vi.stubEnv("LOCAL_RESULTS_PREVIEW", "");
    await expectAllHidden();
    expectNoSupabase();
  });

  it("an invalid flag value does not enable it", async () => {
    await seed();
    for (const flag of ["1", "TRUE", " true", "yes"]) {
      vi.stubEnv("LOCAL_RESULTS_PREVIEW", flag);
      expect(await svc.loadPublicLeaderboardResults(), flag).toBeNull();
      expect(await svc.resultsLeaderboardVisible(), flag).toBe(false);
    }
    expectNoSupabase();
  });

  it("NODE_ENV other than development (e.g. test) does not enable it, even with the flag", async () => {
    await seed();
    vi.stubEnv("NODE_ENV", "test");
    await expectAllHidden();
    expectNoSupabase();
  });

  it("NODE_ENV=production with the flag: local-memory itself is refused; the preview never turns on", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(config.localResultsPreviewEnabled()).toBe(false);
    await expect(svc.loadPublicLeaderboardResults()).rejects.toThrow(config.CmsConfigError);
    // Unchanged, pre-existing guard: local-memory in production fails loudly everywhere.
    await expect(svc.resultsLeaderboardVisible()).rejects.toThrow(config.CmsConfigError);
    expectNoSupabase();
  });

  it("normal repository mode with the flag set: unchanged (no database, no results)", async () => {
    vi.stubEnv("CMS_CONTENT_SOURCE", "repository");
    await expectAllHidden();
    vi.stubEnv("CMS_CONTENT_SOURCE", "");
    await expectAllHidden();
    expectNoSupabase();
  });
});
