import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LeaderboardBoard } from "@/components/sections/leaderboard-board";
import { validateEntrant, validateResult } from "@/lib/cms/leaderboard-form";
import { buildPublicLeaderboard } from "@/lib/cms/leaderboard";
import {
  isTied,
  parsePoints,
  parseScope,
  rankEntrants,
  scopeValue,
  searchRows,
  type LeaderboardEntrant,
  type LeaderboardResult,
} from "@/lib/leaderboard";
import type { EventVertical } from "@/types/festival";

/** Leaderboard (Feature 4): ranking, ties, validation, publication, privacy, admin, pages. */

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TODAY = new Date("2026-12-10T06:00:00Z");
const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const VERTICALS: Record<string, EventVertical> = {
  "zero-code": "technomedh",
  "technical-quiz": "technomedh",
  extempore: "cultural",
  cricket: "sports",
};
const verticalOf = (slug: string) => VERTICALS[slug];

const person = (
  n: number,
  name: string,
  over: Partial<LeaderboardEntrant> = {},
): LeaderboardEntrant => ({
  id: U(n),
  type: "individual",
  name,
  affiliation: null,
  ...over,
});
const res = (n: number, eventSlug: string, points: number): LeaderboardResult => ({
  entrantId: U(n),
  eventSlug,
  points,
});

describe("ranking", () => {
  const entrants = [
    person(1, "Asha"),
    person(2, "bhavin"),
    person(3, "Chitra"),
    person(4, "Dev"),
    person(5, "Esha"),
    person(9, "Team X", { type: "team" }),
  ];
  const results = [
    res(1, "zero-code", 50),
    res(1, "extempore", 10), // Asha 60
    res(2, "zero-code", 40),
    res(2, "cricket", 20), // bhavin 60
    res(3, "zero-code", 45), // Chitra 45
    res(4, "extempore", 45), // Dev 45
    res(5, "cricket", 5), // Esha 5
    res(9, "zero-code", 999), // a team: never in the individual ranking
  ];

  it("totals per entrant; standard competition ranking (1, 1, 3, 3, 5)", () => {
    const rows = rankEntrants(entrants, results, "individual", { kind: "overall" }, verticalOf);
    expect(rows.map((r) => [r.rank, r.entrant.name, r.points, r.events])).toEqual([
      [1, "Asha", 60, 2],
      [1, "bhavin", 60, 2],
      [3, "Chitra", 45, 1],
      [3, "Dev", 45, 1],
      [5, "Esha", 5, 1],
    ]);
    expect(isTied(rows, rows[0]!)).toBe(true);
    expect(isTied(rows, rows[4]!)).toBe(false);
  });

  it("ties are ordered deterministically: name (case-insensitive), then id — whatever the input order", () => {
    const shuffled = [...results].reverse();
    const a = rankEntrants(
      [...entrants].reverse(),
      shuffled,
      "individual",
      { kind: "overall" },
      verticalOf,
    );
    const b = rankEntrants(entrants, results, "individual", { kind: "overall" }, verticalOf);
    expect(a).toEqual(b);
    const twins = [person(8, "Same"), person(7, "same")];
    const rows = rankEntrants(
      twins,
      [res(8, "zero-code", 1), res(7, "zero-code", 1)],
      "individual",
      { kind: "overall" },
      verticalOf,
    );
    expect(rows.map((r) => r.entrant.id)).toEqual([U(7), U(8)]);
    expect(rows.map((r) => r.rank)).toEqual([1, 1]);
  });

  it("scopes: one vertical or one event; only entrants with results there are ranked", () => {
    const technomedh = rankEntrants(
      entrants,
      results,
      "individual",
      { kind: "vertical", vertical: "technomedh" },
      verticalOf,
    );
    expect(technomedh.map((r) => [r.rank, r.entrant.name, r.points])).toEqual([
      [1, "Asha", 50],
      [2, "Chitra", 45],
      [3, "bhavin", 40],
    ]);
    const cricket = rankEntrants(
      entrants,
      results,
      "individual",
      { kind: "event", slug: "cricket" },
      verticalOf,
    );
    expect(cricket.map((r) => r.entrant.name)).toEqual(["bhavin", "Esha"]);
    expect(rankEntrants(entrants, results, "team", { kind: "overall" }, verticalOf)).toHaveLength(
      1,
    );
  });

  it("results of unknown entrants or events, or with invalid points, never count", () => {
    const rows = rankEntrants(
      [person(1, "Asha")],
      [
        res(1, "zero-code", 5),
        res(2, "zero-code", 100),
        res(1, "unknown-event", 100),
        res(1, "extempore", -3),
        res(1, "cricket", 1.5),
        res(1, "cricket", Number.NaN),
      ],
      "individual",
      { kind: "overall" },
      verticalOf,
    );
    expect(rows).toEqual([{ rank: 1, entrant: person(1, "Asha"), points: 5, events: 1 }]);
    expect(rankEntrants([], [], "individual", { kind: "overall" }, verticalOf)).toEqual([]);
  });

  it("editing or deleting a result changes the totals at once (nothing is stored)", () => {
    const edited = results.map((r) => (r.entrantId === U(5) ? { ...r, points: 100 } : r));
    expect(
      rankEntrants(entrants, edited, "individual", { kind: "overall" }, verticalOf)[0]!.entrant
        .name,
    ).toBe("Esha");
    const deleted = results.filter((r) => !(r.entrantId === U(1) && r.eventSlug === "extempore"));
    const rows = rankEntrants(entrants, deleted, "individual", { kind: "overall" }, verticalOf);
    expect(rows.find((r) => r.entrant.id === U(1))).toMatchObject({ points: 50, rank: 2 });
  });

  it("search keeps the real ranks; scope values round-trip", () => {
    const rows = rankEntrants(
      [...entrants, person(6, "Ann", { affiliation: "Mech  Dept" })],
      [...results, res(6, "extempore", 1)],
      "individual",
      { kind: "overall" },
      verticalOf,
    );
    expect(searchRows(rows, "  CHI ").map((r) => [r.rank, r.entrant.name])).toEqual([
      [3, "Chitra"],
    ]);
    expect(searchRows(rows, "mech dept").map((r) => r.entrant.name)).toEqual(["Ann"]);
    expect(searchRows(rows, "")).toHaveLength(rows.length);
    for (const s of [
      { kind: "overall" },
      { kind: "vertical", vertical: "sports" },
      { kind: "event", slug: "zero-code" },
    ] as const)
      expect(parseScope(scopeValue(s))).toEqual(s);
    expect(parseScope("vertical:cultural-night")).toEqual({ kind: "overall" });
    expect(parseScope("junk")).toEqual({ kind: "overall" });
  });
});

describe("validation", () => {
  it("points: whole numbers 0 … 100000 only", () => {
    for (const ok of ["0", "7", " 42 ", "100000", 12])
      expect(parsePoints(ok).ok, String(ok)).toBe(true);
    for (const bad of [
      "",
      " ",
      "-1",
      "1.5",
      "1e3",
      "100001",
      "12a",
      "0x10",
      "Infinity",
      null,
      Number.NaN,
      -1,
    ])
      expect(parsePoints(bad).ok, String(bad)).toBe(false);
  });

  it("entrant: type, name, affiliation; drafts by default", () => {
    expect(
      validateEntrant({ entrantType: "team", name: "  Code   Ninjas ", affiliation: " IT " }),
    ).toEqual({
      ok: true,
      payload: {
        entrant_type: "team",
        name: "Code Ninjas",
        affiliation: "IT",
        is_published: false,
      },
    });
    expect(
      validateEntrant({ entrantType: "individual", name: "A", status: "published" }),
    ).toMatchObject({
      ok: true,
      payload: { is_published: true, affiliation: null },
    });
    const bad = validateEntrant({
      entrantType: "college",
      name: " ",
      affiliation: "x".repeat(121),
      status: "live",
    });
    expect(Object.keys(!bad.ok ? bad.errors : {}).sort()).toEqual([
      "affiliation",
      "entrantType",
      "name",
      "status",
    ]);
  });

  it("result: entrant id, inventory event, points, source; drafts by default", () => {
    const values = {
      entrantId: U(1).toUpperCase(),
      eventSlug: "zero-code",
      points: "25",
      sourceKind: "official-pdf",
      sourceReference: "Result sheet",
      sourceDate: "2026-12-09",
    };
    expect(validateResult(values, TODAY)).toEqual({
      ok: true,
      payload: {
        entrant_id: U(1),
        event_slug: "zero-code",
        points: 25,
        note: null,
        is_published: false,
        source_kind: "official-pdf",
        source_reference: "Result sheet",
        source_date: "2026-12-09",
      },
    });
    const bad = validateResult(
      {
        entrantId: "x",
        eventSlug: "made-up",
        points: "2.5",
        note: "n".repeat(201),
        sourceKind: "",
        sourceReference: "",
        sourceDate: "2027-01-01",
      },
      TODAY,
    );
    expect(Object.keys(!bad.ok ? bad.errors : {}).sort()).toEqual(
      [
        "entrantId",
        "eventSlug",
        "note",
        "points",
        "sourceDate",
        "sourceKind",
        "sourceReference",
      ].sort(),
    );
  });
});

describe("publication and privacy (public data)", () => {
  const entrantRow = (n: number, over: object = {}) => ({
    id: U(n),
    entrant_type: "individual",
    name: `Person ${n}`,
    affiliation: null,
    is_published: true,
    updated_at: "2026-12-09T10:00:00+00:00",
    ...over,
  });
  const resultRow = (n: number, over: object = {}) => ({
    entrant_id: U(n),
    event_slug: "zero-code",
    points: 10,
    is_published: true,
    updated_at: "2026-12-09T11:00:00+00:00",
    ...over,
  });

  it("only published results of published entrants; only public fields; events with results", () => {
    const data = buildPublicLeaderboard(
      [
        entrantRow(1),
        entrantRow(2, { is_published: false }),
        entrantRow(3),
        entrantRow(4, { entrant_type: "x" }),
      ],
      [
        resultRow(1, { note: "private", source_reference: "secret" }),
        resultRow(2), // draft entrant
        resultRow(3, { is_published: false }), // draft result
        resultRow(4),
        resultRow(1, { event_slug: "not-an-event" }),
        resultRow(1, { event_slug: "extempore", points: -1 }),
      ] as never,
    );
    expect(data.entrants).toEqual([
      { id: U(1), type: "individual", name: "Person 1", affiliation: null },
    ]);
    expect(data.results).toEqual([{ entrantId: U(1), eventSlug: "zero-code", points: 10 }]);
    expect(data.events).toEqual([
      { slug: "zero-code", name: expect.any(String), vertical: "technomedh" },
    ]);
    expect(JSON.stringify(data)).not.toMatch(/private|secret|note|source|is_published|updated_at/);
  });

  it("last updated: the latest change among the rows shown; none when nothing is shown", () => {
    const data = buildPublicLeaderboard(
      [
        entrantRow(1, { updated_at: "2026-12-09T12:00:00+00:00" }),
        entrantRow(2, { updated_at: "2026-12-10T00:00:00+00:00", is_published: false }),
      ],
      [
        resultRow(1, { updated_at: "2026-12-09T11:00:00+00:00" }),
        resultRow(2, { updated_at: "2026-12-10T01:00:00+00:00" }),
      ] as never,
    );
    expect(data.lastUpdated).toBe("2026-12-09T12:00:00+00:00");
    expect(buildPublicLeaderboard([entrantRow(1)], []).lastUpdated).toBeNull();
  });
});

/* ---------- database (mocked) ---------- */

class Redirect extends Error {}
let signedIn = true;
vi.mock("@/lib/admin/auth", () => ({
  requireAdmin: async () => {
    if (!signedIn) throw new Redirect("/admin/login");
    return { sub: "admin" };
  },
}));
const updateTag = vi.fn();
vi.mock("next/cache", () => ({ updateTag: (t: string) => updateTag(t) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

type Reply = { data: unknown; error: { message: string; code?: string } | null };
interface Call {
  table: string;
  op: string;
  select?: string;
  payload?: unknown;
  filters: [string, string, unknown][];
  tags?: string[];
}
const calls: Call[] = [];
let respond: (call: Call) => Reply;
const query = (table: string, tags?: string[]) => {
  const call: Call = { table, op: "select", filters: [], tags };
  const b = {
    select: (s?: string) => ((call.select = s), b),
    insert: (p: unknown) => ((call.op = "insert"), (call.payload = p), b),
    update: (p: unknown) => ((call.op = "update"), (call.payload = p), b),
    delete: () => ((call.op = "delete"), b),
    eq: (c: string, v: unknown) => (call.filters.push(["eq", c, v]), b),
    order: () => b,
    maybeSingle: () => b,
    then: (resolve: (r: Reply) => unknown) => {
      calls.push(call);
      return Promise.resolve(respond(call)).then(resolve);
    },
  };
  return b;
};
const client = { from: (t: string) => query(t) };
vi.mock("@/lib/cms/server", () => ({
  cmsAdminClient: () => ({
    client,
    credentials: { url: "https://x.supabase.co", serviceRoleKey: "k" },
  }),
  cmsPublicReadClient: (tags: string[]) => ({
    client: { from: (t: string) => query(t, tags) },
    credentials: { url: "https://x.supabase.co", serviceRoleKey: "k" },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  calls.length = 0;
  signedIn = true;
  respond = () => ({ data: [], error: null });
});

const service = async () => {
  vi.resetModules();
  vi.stubEnv("CMS_CONTENT_SOURCE", "database");
  return import("@/lib/cms/leaderboard");
};
const ENTRANT = { entrantType: "team", name: "Code Ninjas" };
const RESULT = {
  entrantId: U(1),
  eventSlug: "zero-code",
  points: "25",
  sourceKind: "official-pdf",
  sourceReference: "Result sheet",
  sourceDate: "2026-12-09",
};

describe("public loader", () => {
  it("repository mode: no leaderboard, no database", async () => {
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "repository");
    const svc = await import("@/lib/cms/leaderboard");
    expect(await svc.loadLeaderboard()).toBeNull();
    expect(await svc.leaderboardVisible()).toBe(false);
    expect(calls).toEqual([]);
  });

  it("hidden (the default): null, and no entrant or result is even read", async () => {
    respond = (c) =>
      c.table === "leaderboard_settings"
        ? { data: { is_visible: false }, error: null }
        : { data: [{}], error: null };
    const svc = await service();
    expect(await svc.loadLeaderboard()).toBeNull();
    expect(calls.map((c) => c.table)).toEqual(["leaderboard_settings"]);
  });

  it("visible: published rows only, public columns only, through cms:leaderboard", async () => {
    respond = (c) =>
      c.table === "leaderboard_settings"
        ? { data: { is_visible: true }, error: null }
        : c.table === "leaderboard_entrants"
          ? {
              data: [
                {
                  id: U(1),
                  entrant_type: "team",
                  name: "A",
                  affiliation: null,
                  is_published: true,
                  updated_at: "2026-12-09T10:00:00Z",
                },
              ],
              error: null,
            }
          : {
              data: [
                {
                  entrant_id: U(1),
                  event_slug: "zero-code",
                  points: 3,
                  is_published: true,
                  updated_at: "2026-12-09T10:00:00Z",
                },
              ],
              error: null,
            };
    const svc = await service();
    const data = await svc.loadLeaderboard();
    expect(data?.results).toEqual([{ entrantId: U(1), eventSlug: "zero-code", points: 3 }]);
    for (const table of ["leaderboard_entrants", "leaderboard_results"]) {
      const call = calls.find((c) => c.table === table)!;
      expect(call.filters).toEqual([["eq", "is_published", true]]);
      expect(call.tags).toEqual(["cms:leaderboard"]);
      expect(call.select).not.toMatch(/note|source/);
    }
  });

  it("before the migration: null; other errors are thrown; the footer check never throws", async () => {
    respond = () => ({ data: null, error: { message: "missing", code: "PGRST205" } });
    let svc = await service();
    expect(await svc.loadLeaderboard()).toBeNull();
    respond = () => ({ data: null, error: { message: "down", code: "57P01" } });
    svc = await service();
    await expect(svc.loadLeaderboard()).rejects.toThrow(/leaderboard settings failed/);
    expect(await svc.leaderboardVisible()).toBe(false);
  });
});

describe("admin services and actions", () => {
  it("every action and service needs the admin session; nothing is read or written without it", async () => {
    signedIn = false;
    const a = await import("@/app/admin/leaderboard/actions");
    for (const run of [
      () => a.createEntrantAction(ENTRANT),
      () => a.saveEntrantAction(U(1), "v", ENTRANT),
      () => a.setEntrantPublishedAction(U(1), "v", true),
      () => a.deleteEntrantAction(U(1), "v"),
      () => a.createResultAction(RESULT),
      () => a.saveResultAction(U(2), "v", RESULT),
      () => a.setResultPublishedAction(U(2), "v", true),
      () => a.deleteResultAction(U(2), "v"),
      () => a.setLeaderboardVisibleAction(true, "v"),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    const svc = await service();
    for (const run of [
      () => svc.listLeaderboardForAdmin(),
      () => svc.createEntrant(ENTRANT),
      () => svc.createResult(RESULT),
      () => svc.deleteResult(U(2), "v"),
      () => svc.setLeaderboardVisible(true, "v"),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    expect(calls).toEqual([]);
    expect(updateTag).not.toHaveBeenCalled();
  });

  it("create: validated on the server, saved as a draft, cache refreshed; duplicates explained", async () => {
    const svc = await service();
    expect(await svc.createResult({ ...RESULT, points: "-5" })).toMatchObject({
      ok: false,
      reason: "invalid",
      errors: { points: expect.any(String) },
    });
    expect(calls).toEqual([]);
    expect(await svc.createEntrant(ENTRANT)).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({
      op: "insert",
      payload: { name: "Code Ninjas", is_published: false },
    });
    expect(await svc.createResult(RESULT)).toEqual({ ok: true });
    expect(calls[1]).toMatchObject({ op: "insert", payload: { points: 25, is_published: false } });
    expect(updateTag).toHaveBeenCalledWith("cms:leaderboard");
    respond = () => ({ data: null, error: { message: "dup", code: "23505" } });
    expect(await svc.createEntrant(ENTRANT)).toMatchObject({
      ok: false,
      errors: { name: expect.stringContaining("already exists") },
    });
    expect(await svc.createResult(RESULT)).toMatchObject({
      ok: false,
      errors: { eventSlug: expect.stringContaining("already has a result") },
    });
  });

  it("edit, publish and delete are version-checked; a stale version is a conflict", async () => {
    const svc = await service();
    respond = () => ({ data: [{ id: U(2) }], error: null });
    expect(await svc.saveResult(U(2), "v1", { ...RESULT, points: "30" })).toEqual({ ok: true });
    expect(await svc.setResultPublished(U(2), "v2", true)).toEqual({ ok: true });
    expect(await svc.deleteResult(U(2), "v3")).toEqual({ ok: true });
    expect(calls.map((c) => [c.op, c.filters])).toEqual([
      [
        "update",
        [
          ["eq", "id", U(2)],
          ["eq", "updated_at", "v1"],
        ],
      ],
      [
        "update",
        [
          ["eq", "id", U(2)],
          ["eq", "updated_at", "v2"],
        ],
      ],
      [
        "delete",
        [
          ["eq", "id", U(2)],
          ["eq", "updated_at", "v3"],
        ],
      ],
    ]);
    expect(calls[0]!.payload).toMatchObject({ points: 30 });
    expect(calls[1]!.payload).toEqual({ is_published: true });
    respond = () => ({ data: [], error: null });
    expect(await svc.deleteResult(U(2), "old")).toMatchObject({ ok: false, reason: "conflict" });
    expect(await svc.setLeaderboardVisible(true, "old")).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(updateTag).toHaveBeenCalledTimes(3);
  });

  it("an entrant with results is not deleted (the database's RESTRICT, explained)", async () => {
    const svc = await service();
    respond = () => ({ data: null, error: { message: "fk", code: "23503" } });
    expect(await svc.deleteEntrant(U(1), "v")).toMatchObject({
      ok: false,
      error: expect.stringContaining("Delete its results first"),
    });
    expect(updateTag).not.toHaveBeenCalled();
  });

  it("actions reject malformed input before reaching the service", async () => {
    const a = await import("@/app/admin/leaderboard/actions");
    expect(await a.setLeaderboardVisibleAction("yes", "v")).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(await a.setResultPublishedAction(U(2), "v", 1)).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });
});

/* ---------- pages ---------- */

describe("public page", () => {
  const board = (data: { entrants: LeaderboardEntrant[]; results: LeaderboardResult[] }) =>
    html(
      <LeaderboardBoard
        entrants={data.entrants}
        results={data.results}
        events={[
          { slug: "zero-code", name: "Zero Code", vertical: "technomedh" },
          { slug: "cricket", name: "Cricket", vertical: "sports" },
        ]}
      />,
    );

  it("top three highlighted, ties shown as '=', a real table, no private data", () => {
    const markup = board({
      entrants: [person(1, "Asha"), person(2, "Bhavin"), person(3, "Chitra"), person(4, "Dev")],
      results: [
        res(1, "zero-code", 9),
        res(2, "zero-code", 9),
        res(3, "cricket", 7),
        res(4, "cricket", 1),
      ],
    });
    const podium = markup.slice(markup.indexOf("Top three"), markup.indexOf("<table"));
    expect(text(podium)).toContain("Rank =1 Asha");
    expect(text(podium)).toContain("Rank =1 Bhavin");
    expect(text(podium)).toContain("Rank 3 Chitra");
    expect(podium).not.toContain("Dev");
    expect(markup).toMatch(/<caption[^>]*>Individual ranking — Overall/);
    expect(markup.match(/<th scope="row"/g)).toHaveLength(4);
    expect(markup).toContain('<label for="');
    expect(markup).toContain("By vertical");
    expect(markup).toContain("By event");
    expect(markup).not.toMatch(/tel:|mailto:|@/);
    // One type only → no type switch.
    expect(markup).not.toContain('aria-label="Ranking type"');
  });

  it("both types → a type switch; the first render does not depend on time", () => {
    const data = {
      entrants: [person(1, "Asha"), person(9, "Team X", { type: "team" })],
      results: [res(1, "zero-code", 1), res(9, "zero-code", 2)],
    };
    const first = board(data);
    expect(first).toContain('aria-label="Ranking type"');
    expect(first).toContain('aria-pressed="true"');
    vi.setSystemTime(new Date("2030-01-01"));
    expect(board(data)).toBe(first);
    vi.useRealTimers();
  });

  const renderPage = async (setup: () => void) => {
    setup();
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "database");
    const page = await import("@/app/leaderboard/page");
    return text(html(await page.default()));
  };

  it("hidden → notice; nothing published → empty state; error → error notice; data → board + last updated", async () => {
    expect(
      await renderPage(() => (respond = () => ({ data: { is_visible: false }, error: null }))),
    ).toContain("The leaderboard will be published once official results are announced.");

    expect(
      await renderPage(
        () =>
          (respond = (c) =>
            c.table === "leaderboard_settings"
              ? { data: { is_visible: true }, error: null }
              : { data: [], error: null }),
      ),
    ).toContain("No results have been published yet.");

    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = await renderPage(
      () => (respond = () => ({ data: null, error: { message: "down", code: "57P01" } })),
    );
    expect(failed).toContain("could not be loaded right now");
    expect(failed).not.toMatch(/Top three|Rank/);
    error.mockRestore();

    const shown = await renderPage(
      () =>
        (respond = (c) =>
          c.table === "leaderboard_settings"
            ? { data: { is_visible: true }, error: null }
            : c.table === "leaderboard_entrants"
              ? {
                  data: [
                    {
                      id: U(1),
                      entrant_type: "individual",
                      name: "Asha",
                      affiliation: null,
                      is_published: true,
                      updated_at: "2026-12-09T04:00:00Z",
                    },
                  ],
                  error: null,
                }
              : {
                  data: [
                    {
                      entrant_id: U(1),
                      event_slug: "zero-code",
                      points: 12,
                      is_published: true,
                      updated_at: "2026-12-09T05:30:00Z",
                    },
                  ],
                  error: null,
                }),
    );
    expect(shown).toContain("Results last updated Wed, 9 Dec 2026, 11:00 AM IST");
    expect(shown).toContain("Asha");
    expect(shown).toContain("Top three");
  });

  it("the loading state shows no names, ranks or points", async () => {
    const loading = text(html((await import("@/app/leaderboard/loading")).default()));
    expect(loading).toContain("Loading the leaderboard");
    expect(loading).not.toMatch(/\d|Rank|points/);
  });
});

describe("admin manager", () => {
  it("visibility switch, preview, add forms; drafts and public state are clear", async () => {
    const { LeaderboardManager } = await import("@/components/admin/leaderboard-manager");
    const markup = text(
      html(
        <LeaderboardManager
          settings={{ visible: false, version: "s1" }}
          entrants={[
            {
              id: U(1),
              version: "v1",
              entrantType: "team",
              name: "Code Ninjas",
              affiliation: "IT",
              published: false,
              resultCount: 1,
            },
          ]}
          results={[
            {
              id: U(2),
              version: "v2",
              entrantId: U(1),
              eventSlug: "zero-code",
              points: 25,
              note: "checked",
              published: false,
              sourceKind: "official-pdf",
              sourceReference: "Result sheet",
              sourceDate: "2026-12-09",
            },
          ]}
          events={[{ slug: "zero-code", name: "Zero Code", vertical: "technomedh" }]}
          preview={{
            individual: [],
            team: [
              {
                rank: 1,
                tied: false,
                name: "Code Ninjas",
                affiliation: "IT",
                points: 25,
                events: 1,
                publicRank: null,
                publicPoints: null,
              },
            ],
          }}
        />,
      ),
    );
    expect(markup).toContain("Show the leaderboard");
    expect(markup).toContain("Team ranking — overall");
    expect(markup).toContain("Not shown");
    expect(markup).toContain("Draft — not shown");
    expect(markup).toContain("Record result");
    expect(markup).toContain("Note: checked");
    expect(markup).toContain("Technomedh — Zero Code");
  });
});
