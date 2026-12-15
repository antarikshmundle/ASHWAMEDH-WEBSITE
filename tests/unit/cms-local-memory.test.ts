import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { departments } from "@/data/departments";

/**
 * CMS_CONTENT_SOURCE=local-memory (local development only): the admin CMS runs on the REAL
 * migrations in an in-memory PostgreSQL. These tests prove that the mode never creates a Supabase
 * client, never calls fetch (even with the PRODUCTION URL and a key in the environment), is refused
 * in production and during builds, and makes the Results admin work end to end.
 *
 * TEST FIXTURES ONLY: which department "wins" is arbitrary.
 */

const PRODUCTION_URL = "https://vmggxvdyjqirygjpugkt.supabase.co";
const [A, B] = departments.map((d) => d.id) as string[];

const createCmsClient = vi.fn(() => {
  throw new Error("createCmsClient must never be called in local-memory mode");
});
vi.mock("@/lib/cms/client", () => ({ createCmsClient, publicFileUrl: vi.fn() }));
vi.mock("@/lib/admin/auth", () => ({ requireAdmin: async () => ({ sub: "admin" }) }));
const updateTag = vi.fn();
vi.mock("next/cache", () => ({ updateTag: (t: string) => updateTag(t) }));

const config = await import("@/lib/cms/config");
const server = await import("@/lib/cms/server");
const { databaseConfigured } = await import("@/lib/security/database");
const results = await import("@/lib/cms/results");

const fetchSpy = vi.fn(async () => {
  throw new Error("fetch must never be called in local-memory mode");
});

beforeEach(() => {
  vi.stubEnv("CMS_CONTENT_SOURCE", "local-memory");
  // The production project in the environment, exactly as in the developer's .env: never used.
  vi.stubEnv("SUPABASE_URL", PRODUCTION_URL);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "x".repeat(40));
  vi.stubGlobal("fetch", fetchSpy);
  createCmsClient.mockClear();
  fetchSpy.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  const holder = globalThis as { localMemoryDb?: Promise<{ close?: () => Promise<void> }> };
  await (await holder.localMemoryDb)?.close?.();
});

describe("guard: local development only", () => {
  it("is refused when NODE_ENV=production and during a production build", () => {
    for (const env of [
      { CMS_CONTENT_SOURCE: "local-memory", NODE_ENV: "production" },
      { CMS_CONTENT_SOURCE: "local-memory", NEXT_PHASE: "phase-production-build" },
      { CMS_CONTENT_SOURCE: " local-memory ", NODE_ENV: "production" },
    ]) {
      expect(() => config.isLocalMemoryMode(env)).toThrow(config.CmsConfigError);
      expect(() => config.contentSourceMode(env)).toThrow(/local development only/);
    }
  });

  it("in production the server refuses: no fallback to Supabase, no client, no fetch", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => server.cmsAdminClient()).toThrow(config.CmsConfigError);
    expect(() => server.cmsPublicReadClient(["t"])).toThrow(config.CmsConfigError);
    expect(createCmsClient).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("in development: the public site reads the repository; database features stay off", () => {
    const env = {
      CMS_CONTENT_SOURCE: "local-memory",
      NODE_ENV: "development",
      SUPABASE_URL: PRODUCTION_URL,
      SUPABASE_SERVICE_ROLE_KEY: "x".repeat(40),
    };
    expect(config.isLocalMemoryMode(env)).toBe(true);
    expect(config.contentSourceMode(env)).toBe("repository");
    // Login limiter / public writes never use the (production) database in this mode.
    expect(databaseConfigured(env)).toBe(false);
  });

  it("other modes are unchanged", () => {
    expect(config.isLocalMemoryMode({ CMS_CONTENT_SOURCE: "database" })).toBe(false);
    expect(config.contentSourceMode({ CMS_CONTENT_SOURCE: "database" })).toBe("database");
    expect(config.contentSourceMode({})).toBe("repository");
    expect(() => config.contentSourceMode({ CMS_CONTENT_SOURCE: "memory" })).toThrow(
      /"repository", "database" or "local-memory"/,
    );
  });

  it("PGlite is loaded at runtime only, never bundled (no static import in app code)", () => {
    const source = readFileSync(resolve("src/lib/cms/local-memory.ts"), "utf8");
    expect(source).not.toMatch(/^import[^;]*["']@electric-sql\/pglite["']/m);
    expect(source).toContain("/* webpackIgnore: true */ /* turbopackIgnore: true */");
    expect(source).not.toMatch(/import\([^)]*["']@electric-sql\/pglite["']/); // never a literal import
    expect(source).not.toMatch(/SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY|createCmsClient/);
  });
});

describe("no Supabase access", () => {
  it("cmsAdminClient / cmsPublicReadClient return the in-memory client and no credentials", () => {
    const admin = server.cmsAdminClient();
    const pub = server.cmsPublicReadClient(["cms:results"]);
    for (const { credentials } of [admin, pub]) {
      expect(credentials).toEqual({ url: "local-memory:", serviceRoleKey: "" });
      expect(JSON.stringify(credentials)).not.toContain("vmggxvdyjqirygjpugkt");
    }
    expect(createCmsClient).not.toHaveBeenCalled();
  });

  it("file storage and unsupported query features fail clearly", () => {
    const { client } = server.cmsAdminClient();
    expect(() => client.storage).toThrow(/File storage is not available in local-memory mode/);
    expect(() => client.from("event_results").delete()).toThrow(config.CmsConfigError);
    expect(() => client.from("event_results").select("id").in("id", [])).toThrow(
      /"in" is not available in local-memory mode/,
    );
  });

  it("a full Results session runs on the in-memory database with zero fetch calls", async () => {
    const ok = { ok: true };
    // Empty start: real migrations applied, settings row present, all switches OFF.
    let state = (await results.listResultsForAdmin())!;
    expect(state).not.toBeNull();
    expect(state.settings).toEqual({
      publicLeaderboard: false,
      homepageSection: false,
      danceResults: false,
      dancePoints: false,
    });

    // Every live inventory event can take a result (events seeded from the inventory).
    for (const [slug, dept] of [
      ["zero-code", A],
      ["blind-c", B],
    ] as const)
      expect(
        await results.createEventResult({
          eventSlug: slug,
          position: "1",
          departmentId: dept!,
          status: "published",
        }),
      ).toEqual(ok);
    expect(
      await results.createEventResult({
        eventSlug: "not-an-event",
        position: "1",
        departmentId: A!,
      }),
    ).toMatchObject({ ok: false });

    // A first-place tie, then a decision; edit → auto-unpublish (U-25); void; history.
    state = (await results.listResultsForAdmin())!;
    expect(state.trophies.technomedh.outcome).toMatchObject({ kind: "tie-pending" });
    expect(
      await results.recordTieResolution({
        trophy: "technomedh",
        departmentIds: [A],
        reason: "Local test",
        expectedCurrentId: null,
        seenFingerprint: state.trophies.technomedh.fingerprint,
      }),
    ).toEqual(ok);
    const zero = state.eventResults.find((r) => r.event_slug === "zero-code")!;
    expect(
      await results.saveEventResult(String(zero.id), "1", {
        eventSlug: "zero-code",
        position: "2",
        departmentId: A!,
      }),
    ).toEqual(ok);
    expect(await results.voidEventResult(String(zero.id), "2", "Wrong sheet")).toEqual(ok);
    expect(
      await results.createDancePlacing({ position: "1", departmentId: A!, status: "published" }),
    ).toEqual(ok);
    expect(await results.createWinnerOnlyResult({ trophy: "marchpast", departmentId: B! })).toEqual(
      ok,
    );
    expect(
      await results.setResultsSetting(
        "dancePoints",
        true,
        (await results.listResultsForAdmin())!.settingsVersion,
      ),
    ).toEqual(ok);

    state = (await results.listResultsForAdmin())!;
    expect(state.trophies.technomedh.currentResolutionStale).toBe(true);
    expect(state.settings.dancePoints).toBe(true);
    const history = (await results.listResultsHistoryForAdmin({ limit: 100 }))!;
    expect(history.length).toBeGreaterThanOrEqual(8);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(createCmsClient).not.toHaveBeenCalled();
    expect(updateTag).toHaveBeenCalledWith("cms:results");
  }, 60_000);
});
