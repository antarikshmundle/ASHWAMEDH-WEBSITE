import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { applyMigrations, createMemoryClient, type Call, type Reply } from "@/lib/cms/local-memory";

/**
 * Results & Trophy tests: the REAL migrations on an in-memory PostgreSQL (PGlite), acting as
 * `service_role` like the production server, behind the PostgREST-like adapter of the local-memory
 * dev mode (src/lib/cms/local-memory.ts), which turns the
 * supabase-js calls the services make into SQL (rows come back through json_agg, so types look like
 * PostgREST's: timestamps as text, numeric as JSON numbers). Database guards, triggers, grants and
 * history are therefore the real ones. No Supabase, no network.
 *
 * Use from a test file:
 *   import { serverMock, … } from "../helpers/results-db";
 *   vi.mock("@/lib/cms/server", () => serverMock);
 *   beforeAll(() => startResultsDb(), 60_000); afterAll(stopResultsDb); beforeEach(resetResultsDb);
 *
 * Not simulated: real PostgREST / Supabase roles, and real concurrency (PGlite has one connection).
 */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
/** TEST FIXTURE ONLY: live inventory slugs plus "hackathon", a documented REMOVED event (INV-03e). */
export const FIXTURE_EVENTS = [
  "zero-code",
  "blind-c",
  "rocketry",
  "extempore",
  "cricket",
  "hackathon",
];

let db: PGlite;
export type { Call, DbError, Reply } from "@/lib/cms/local-memory";
export const calls: Call[] = [];
/** Optional fault injection (e.g. the 23505 of a concurrent first tie decision). */
export const state: {
  inject: ((call: Call) => Reply | undefined | Promise<Reply | undefined>) | null;
} = { inject: null };

/** The shared adapter (src/lib/cms/local-memory.ts), recording every call and allowing faults. */
const memory = createMemoryClient(async () => db, {
  onCall: (call) => {
    calls.push(call);
    return state.inject?.(call);
  },
});
export const from = (table: string, tags?: string[]) => memory.from(table, tags);
export const client = { from: (t: string) => memory.from(t), rpc: memory.rpc };

/** Owner-only SQL (the application can never do this). */
export const owner = async (sql: string, params: unknown[] = []) => {
  await db.exec("reset role");
  try {
    return (await db.query<Record<string, unknown>>(sql, params)).rows;
  } finally {
    await db.exec("set role service_role");
  }
};

export async function startResultsDb() {
  db = new PGlite();
  await applyMigrations(db, MIGRATIONS);
  await db.exec(
    `insert into public.events_content (event_slug) values ${FIXTURE_EVENTS.map((s) => `('${s}')`).join(", ")}`,
  );
  await db.exec("set role service_role");
}

export const stopResultsDb = () => db?.close();

/** Fresh data: empty result tables, all four switches OFF, empty history, no calls, no fault. */
export async function resetResultsDb() {
  await db.exec(`reset role;
    truncate public.event_results, public.dance_placings, public.dance_points,
             public.winner_only_results, public.trophy_tie_resolutions;
    update public.results_settings set public_leaderboard_visible = false, homepage_section_visible = false,
      dance_results_visible = false, dance_points_enabled = false, changed_by = null where id = 1;
    alter table public.results_history disable trigger results_history_no_truncate;
    truncate public.results_history;
    alter table public.results_history enable trigger results_history_no_truncate;
    set role service_role;`);
  calls.length = 0;
  state.inject = null;
}

/** Replacement for "@/lib/cms/server". */
export const serverMock = {
  cmsAdminClient: () => ({
    client,
    credentials: { url: "https://x.supabase.co", serviceRoleKey: "k" },
  }),
  cmsPublicReadClient: (tags: string[]) => ({
    client: { from: (t: string) => from(t, tags) },
    credentials: { url: "https://x.supabase.co", serviceRoleKey: "k" },
  }),
};
