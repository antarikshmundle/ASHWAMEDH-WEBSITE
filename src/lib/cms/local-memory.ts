import type { SupabaseClient } from "@supabase/supabase-js";
import { eventInventory } from "@/data/events/inventory";
import { CmsConfigError, assertLocalMemoryAllowed, type SupabaseCredentials } from "./config";

/**
 * Local-memory CMS database (CMS_CONTENT_SOURCE=local-memory) — LOCAL DEVELOPMENT ONLY.
 *
 * The REAL migrations (supabase/migrations) run on an in-memory PostgreSQL (PGlite) inside the dev
 * server, acting as `service_role`, behind a small PostgREST-like adapter that turns the supabase-js
 * calls of the CMS services into SQL. Database guards, triggers, grants and history are the real
 * ones. Nothing is sent over the network: no Supabase URL or key is read, no fetch is made. All data
 * is lost when the dev server stops.
 *
 * The same adapter backs the Results tests (tests/helpers/results-db.ts).
 *
 * Scope: the admin features whose queries the adapter supports (Results & Trophies). Storage (file
 * uploads) and query features the adapter does not implement fail with a clear error.
 *
 * Refused (CmsConfigError) when NODE_ENV=production or during `next build` (config.ts,
 * assertLocalMemoryAllowed).
 */

/* ---------- guard (see config.ts) ---------- */

type Env = Partial<Record<string, string | undefined>>;

/** The credentials object handed to callers in local-memory mode: no URL, no key. */
export const LOCAL_MEMORY_CREDENTIALS: SupabaseCredentials = Object.freeze({
  url: "local-memory:",
  serviceRoleKey: "",
});

/* ---------- PostgREST-like adapter (shared with the Results tests) ---------- */

export type DbError = { code?: string; message: string };
export type Reply = { data: unknown; error: DbError | null };
export interface Call {
  table: string;
  op: "select" | "insert" | "update" | "rpc";
  cols: string;
  payload?: Record<string, unknown>;
  filters: string[];
  tags?: string[];
}
/** The part of PGlite the adapter needs. */
export interface MemoryDb {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
}
export interface MemoryHooks {
  /** Called for every request; a returned reply replaces the database's (test fault injection). */
  onCall?: (call: Call) => Reply | undefined | Promise<Reply | undefined>;
}

const IDENT = /^[a-z_]+$/;
const ident = (name: string) => {
  if (!IDENT.test(name)) throw new Error(`bad identifier ${name}`);
  return name;
};
const columns = (cols: string) =>
  cols.trim() === "*"
    ? "*"
    : cols
        .split(",")
        .map((c) => ident(c.trim()))
        .join(", ");
const param = (v: unknown) =>
  v !== null &&
  typeof v === "object" &&
  !(Array.isArray(v) && v.every((x) => typeof x === "string"))
    ? JSON.stringify(v)
    : v;

const unsupported = (what: string) => () => {
  throw new CmsConfigError(`${what} is not available in local-memory mode.`);
};

const UNSUPPORTED_QUERY_FEATURES = [
  "upsert",
  "delete",
  "in",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "like",
  "ilike",
  "or",
  "not",
  "match",
  "filter",
  "contains",
  "range",
  "single",
  "textSearch",
  "csv",
] as const;

/** A supabase-js-like client over `getDb()` (select / insert / update with eq, is, order, limit). */
export function createMemoryClient(getDb: () => Promise<MemoryDb>, hooks: MemoryHooks = {}) {
  async function run(sql: string, params: unknown[]): Promise<Reply> {
    try {
      const res = await (await getDb()).query<{ rows: unknown }>(sql, params);
      return { data: res.rows[0]?.rows ?? null, error: null };
    } catch (error) {
      const e = error as { code?: string; message: string };
      return { data: null, error: { code: e.code, message: e.message } };
    }
  }

  function from(table: string, tags?: string[]) {
    const call: Call = { table: ident(table), op: "select", cols: "*", filters: [], tags };
    const where: string[] = [];
    const params: unknown[] = [];
    let order = "";
    let limit = "";
    let single = false;
    const b = {
      select(cols = "*") {
        call.cols = cols;
        return b;
      },
      insert(payload: Record<string, unknown>) {
        call.op = "insert";
        call.payload = payload;
        return b;
      },
      update(payload: Record<string, unknown>) {
        call.op = "update";
        call.payload = payload;
        return b;
      },
      eq(col: string, value: unknown) {
        params.push(value);
        where.push(`${ident(col)} = $${params.length}`);
        call.filters.push(`${col}=`);
        return b;
      },
      is(col: string, value: null) {
        if (value !== null) throw new Error("only is null");
        where.push(`${ident(col)} is null`);
        call.filters.push(`${col} is null`);
        return b;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        order = ` order by ${ident(col)} ${opts?.ascending === false ? "desc" : "asc"}`;
        return b;
      },
      limit(n: number) {
        limit = ` limit ${Number(n)}`;
        return b;
      },
      maybeSingle() {
        single = true;
        return b;
      },
      async exec(): Promise<Reply> {
        const injected = await hooks.onCall?.(call);
        if (injected) return injected;
        const w = where.length ? ` where ${where.join(" and ")}` : "";
        const t = `public.${call.table}`;
        let reply: Reply;
        if (call.op === "select") {
          reply = await run(
            `select coalesce(json_agg(t), '[]'::json) as rows from (select ${columns(call.cols)} from ${t}${w}${order}${limit}) t`,
            params,
          );
        } else {
          const keys = Object.keys(call.payload!).map(ident);
          const values = keys.map((k) => param(call.payload![k]));
          const shift = (s: string) =>
            s.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + values.length}`);
          const body =
            call.op === "insert"
              ? `insert into ${t} (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")})`
              : `update ${t} set ${keys.map((k, i) => `${k} = $${i + 1}`).join(", ")}${shift(w)}`;
          reply = await run(
            `with w as (${body} returning ${columns(call.cols === "*" ? "id" : call.cols)}) select coalesce(json_agg(w), '[]'::json) as rows from w`,
            [...values, ...params],
          );
        }
        if (single && !reply.error) {
          const list = reply.data as unknown[];
          reply =
            list.length > 1
              ? { data: null, error: { message: "multiple rows" } }
              : { data: list[0] ?? null, error: null };
        }
        return reply;
      },
      then(resolve: (r: Reply) => unknown, reject?: (e: unknown) => unknown) {
        return b.exec().then(resolve, reject);
      },
    };
    // supabase-js query features the adapter does not implement fail clearly instead of misbehaving.
    for (const feature of UNSUPPORTED_QUERY_FEATURES)
      Object.assign(b, { [feature]: unsupported(`The query feature "${feature}"`) });
    return b;
  }

  const client = {
    from: (t: string, tags?: string[]) => from(t, tags),
    rpc: async (fn: string, args: Record<string, unknown>): Promise<Reply> => {
      const call: Call = { table: ident(fn), op: "rpc", cols: "", payload: args, filters: [] };
      const injected = await hooks.onCall?.(call);
      if (injected) return injected;
      const keys = Object.keys(args).map(ident);
      return run(
        `select public.${call.table}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as rows`,
        keys.map((k) => param(args[k])),
      );
    },
    get storage(): never {
      return unsupported("File storage")();
    },
  };
  return client;
}

/** Roles and the storage schema the migrations expect from Supabase, before they run. */
export const BOOTSTRAP_SQL = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean,
    file_size_limit bigint, allowed_mime_types text[]);
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`;

/** Bootstraps and runs every migration of `dir`, in file-name (timestamp) order. */
export async function applyMigrations(db: MemoryDb, dir: string): Promise<void> {
  const { readdirSync, readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  await db.exec(BOOTSTRAP_SQL);
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await db.exec(readFileSync(join(dir, file), "utf8"));
}

/* ---------- the dev server's database ---------- */

type Holder = { localMemoryDb?: Promise<MemoryDb> };
const holder = globalThis as typeof globalThis & Holder;

const PGLITE_MODULE = { name: "@electric-sql/pglite" };

/** Loads PGlite at RUNTIME only: it is never bundled into a server or Cloudflare build. */
async function loadPGlite(): Promise<new () => MemoryDb & { close(): Promise<void> }> {
  // Read through Reflect at RUNTIME: the minifier cannot fold it into a string literal, so no
  // bundler — Turbopack, or the Cloudflare worker build — sees a module name to resolve and bundle.
  const specifier = String(Reflect.get(PGLITE_MODULE, "name"));
  const mod = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ specifier)) as {
    PGlite: new () => MemoryDb & { close(): Promise<void> };
  };
  return mod.PGlite;
}

async function startDevDatabase(): Promise<MemoryDb> {
  const { join } = await import("node:path");
  const PGlite = await loadPGlite();
  const db = new PGlite();
  await applyMigrations(db, join(process.cwd(), "supabase", "migrations"));
  // The live event inventory (slugs only), so results can be entered for every event (A-9).
  const slugs = eventInventory.map((e) => e.slug);
  await db.query(
    "insert into public.events_content (event_slug) select unnest($1::text[]) on conflict do nothing",
    [slugs],
  );
  await db.exec("set role service_role");
  console.warn(
    "[cms] local-memory database started: real migrations in memory, no Supabase. Data is lost on restart.",
  );
  return db;
}

/** The dev server's in-memory database, started once (kept across hot reloads). */
export function localMemoryDb(env: Env = process.env): Promise<MemoryDb> {
  assertLocalMemoryAllowed(env);
  holder.localMemoryDb ??= startDevDatabase().catch((error: unknown) => {
    holder.localMemoryDb = undefined;
    throw error;
  });
  return holder.localMemoryDb;
}

/** A client over the dev server's in-memory database, typed like the Supabase client it replaces. */
export function localMemoryClient(env: Env = process.env): SupabaseClient {
  assertLocalMemoryAllowed(env);
  return createMemoryClient(() => localMemoryDb(env)) as unknown as SupabaseClient;
}
