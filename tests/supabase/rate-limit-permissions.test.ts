import { beforeAll, describe, expect, it } from "vitest";
import {
  resolveDisposableTarget,
  requireDisposableTarget,
  type DisposableTarget,
} from "@/lib/cms/disposable-target";
import { CATALOG_SQL } from "./helpers/catalog-sql";
import { findRows, runSql } from "./helpers/supabase-cli";

/**
 * Live permission checks for cms_rate_limits and its six functions (Phase 0) — DISPOSABLE project
 * only (src/lib/cms/disposable-target.ts). Needs, besides the four required TEST_SUPABASE_*:
 *   TEST_SUPABASE_ANON_KEY  the project's anon / publishable key (HTTP refusal checks)
 *   TEST_SUPABASE_DB_URL    its Postgres URL (catalog checks, read-only, via `supabase db query`)
 * Unconfigured → skipped with a notice. Configured but partial / invalid / production → FAILS.
 *
 *   npx vitest run --config vitest.supabase.config.mts tests/supabase/rate-limit-permissions.test.ts
 */

const resolved = resolveDisposableTarget();
if (resolved.status === "unconfigured")
  console.warn(
    "[rate-limit-permissions] skipped: no TEST_SUPABASE_* target (disposable project only).",
  );

const RPCS: Record<string, Record<string, unknown>> = {
  cms_rate_limit_hit: {
    p_bucket: "perm-test",
    p_scope: "global",
    p_subject: "global",
    p_limit: 1,
    p_window_seconds: 60,
  },
  cms_public_write_hit: {
    p_bucket: "perm-test",
    p_ip_subject: "0".repeat(64),
    p_ip_limit: 1,
    p_global_limit: 1,
    p_window_seconds: 60,
  },
  cms_rate_limit_status: {
    p_bucket: "perm-test",
    p_scope: "global",
    p_subject: "global",
    p_window_seconds: 60,
  },
  cms_rate_limit_clear: { p_bucket: "perm-test", p_subject: "0".repeat(64) },
  cms_count_expired_rate_limits: {},
  cms_purge_rate_limits: { p_batch: 1 },
};
const REFUSED = [401, 403, 404];

describe.skipIf(resolved.status === "unconfigured")(
  "cms_rate_limits permissions (disposable project)",
  () => {
    let target: DisposableTarget;
    let anon: Record<string, string>;

    beforeAll(() => {
      target = requireDisposableTarget(); // fail closed on partial / production
      if (!target.anonKey)
        throw new Error("TEST_SUPABASE_ANON_KEY is required for the permission tests.");
      if (!target.dbUrl)
        throw new Error("TEST_SUPABASE_DB_URL is required for the catalog checks.");
      anon = {
        apikey: target.anonKey,
        Authorization: `Bearer ${target.anonKey}`,
        "Content-Type": "application/json",
      };
    });

    it.each(Object.keys(RPCS))("anon cannot execute %s", async (fn) => {
      const response = await fetch(`${target.url}/rest/v1/rpc/${fn}`, {
        method: "POST",
        headers: anon,
        body: JSON.stringify(RPCS[fn]),
      });
      expect(REFUSED, `${fn} answered ${response.status}`).toContain(response.status);
    });

    it("a request without any key is refused", async () => {
      const response = await fetch(`${target.url}/rest/v1/rpc/cms_count_expired_rate_limits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      expect(REFUSED).toContain(response.status);
    });

    it("anon cannot read, insert, update or delete the table", async () => {
      const table = `${target.url}/rest/v1/cms_rate_limits`;
      const read = await fetch(`${table}?select=*`, { headers: anon });
      const insert = await fetch(table, {
        method: "POST",
        headers: anon,
        body: JSON.stringify({
          bucket: "perm-test",
          scope: "global",
          subject: "global",
          window_start: new Date().toISOString(),
          window_seconds: 60,
          hits: 1,
          expires_at: new Date().toISOString(),
        }),
      });
      const update = await fetch(`${table}?bucket=eq.perm-test`, {
        method: "PATCH",
        headers: anon,
        body: JSON.stringify({ hits: 99 }),
      });
      const remove = await fetch(`${table}?bucket=eq.perm-test`, {
        method: "DELETE",
        headers: anon,
      });
      for (const [what, response] of Object.entries({ read, insert, update, remove }))
        expect(REFUSED, `${what} answered ${response.status}`).toContain(response.status);
    });

    it("catalog: RLS on, no policies, exact ACLs, SECURITY INVOKER, empty search_path", async () => {
      const output = await runSql(target, CATALOG_SQL, { readOnly: true });
      const row = findRows(output).find((r) => r.marker === "phase0-catalog");
      expect(row, "catalog query returned no result row").toBeDefined();
      expect(String(row!.problems ?? "")).toBe("");
    }, 120_000);
  },
);
