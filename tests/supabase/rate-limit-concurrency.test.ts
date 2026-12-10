import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCmsClient } from "@/lib/cms/client";
import {
  resolveDisposableTarget,
  requireDisposableTarget,
  type DisposableTarget,
} from "@/lib/cms/disposable-target";
import { CMS_TABLES } from "@/lib/cms/schema";
import {
  GLOBAL_SUBJECT,
  publicWriteHit,
  purgeRateLimits,
  rateLimitHit,
  rateLimitStatus,
} from "@/lib/security/rate-limit";
import { findRows, runSql } from "./helpers/supabase-cli";

/**
 * Rate-limit concurrency against a REAL, DISPOSABLE Supabase project (Phase 0).
 * Target: TEST_SUPABASE_* from the shell only (src/lib/cms/disposable-target.ts). Unconfigured →
 * skipped with a notice; partial / invalid / production → FAILS before any request.
 * The skip-locked check additionally needs TEST_SUPABASE_DB_URL (skipped without it).
 *
 *   npx vitest run --config vitest.supabase.config.mts tests/supabase/rate-limit-concurrency.test.ts
 *
 * Every row this suite creates uses a random "it-…" bucket and is deleted in afterAll. The purge
 * test deletes EXPIRED rows of the whole table, which is acceptable on a disposable project only.
 */

const resolved = resolveDisposableTarget();
if (resolved.status === "unconfigured")
  console.warn(
    "[rate-limit-concurrency] skipped: no TEST_SUPABASE_* target (disposable project only).",
  );
const hasDbUrl = resolved.status === "ok" && Boolean(resolved.target.dbUrl);

const WINDOW = 600;
const hex = () => randomBytes(32).toString("hex");
const bucketName = () => `it-${randomBytes(6).toString("hex")}`;

describe.skipIf(resolved.status === "unconfigured")(
  "cms_rate_limits under concurrency (disposable project)",
  () => {
    let target: DisposableTarget;
    let client: SupabaseClient;
    const buckets: string[] = [];
    const newBucket = () => {
      const b = bucketName();
      buckets.push(b);
      return b;
    };

    beforeAll(() => {
      target = requireDisposableTarget(); // fail closed
      client = createCmsClient({ url: target.url, serviceRoleKey: target.serviceRoleKey });
    });

    afterAll(async () => {
      if (client && buckets.length)
        await client.from(CMS_TABLES.rateLimits).delete().in("bucket", buckets);
    });

    const countRows = async (bucket: string) => {
      const { count, error } = await client
        .from(CMS_TABLES.rateLimits)
        .select("bucket", { count: "exact", head: true })
        .eq("bucket", bucket);
      if (error) throw new Error(error.message);
      return count ?? 0;
    };

    it("counts every one of 50 parallel hits exactly once; exactly `limit` are allowed", async () => {
      const bucket = newBucket();
      const subject = hex();
      const results = await Promise.all(
        Array.from({ length: 50 }, () =>
          rateLimitHit(client, { bucket, scope: "ip", subject, limit: 10, windowSeconds: WINDOW }),
        ),
      );
      expect(results.map((r) => r.hits).sort((a, b) => a - b)).toEqual(
        Array.from({ length: 50 }, (_, i) => i + 1),
      );
      expect(results.filter((r) => r.allowed)).toHaveLength(10);
      expect(
        (await rateLimitStatus(client, { bucket, scope: "ip", subject, windowSeconds: WINDOW }))
          .hits,
      ).toBe(50);
    });

    it("cms_public_write_hit, one address: exactly ipLimit allowed; blocked hits never reach the global counter", async () => {
      const bucket = newBucket();
      const ipSubject = hex();
      const results = await Promise.all(
        Array.from({ length: 40 }, () =>
          publicWriteHit(client, {
            bucket,
            ipSubject,
            ipLimit: 5,
            globalLimit: 1000,
            windowSeconds: WINDOW,
          }),
        ),
      );
      expect(results.filter((r) => r.allowed)).toHaveLength(5);
      expect(results.filter((r) => !r.allowed).every((r) => r.reason === "ip")).toBe(true);
      const ip = await rateLimitStatus(client, {
        bucket,
        scope: "ip",
        subject: ipSubject,
        windowSeconds: WINDOW,
      });
      const all = await rateLimitStatus(client, {
        bucket,
        scope: "global",
        subject: GLOBAL_SUBJECT,
        windowSeconds: WINDOW,
      });
      expect(ip.hits).toBe(40);
      expect(all.hits).toBe(5);
    });

    it("cms_public_write_hit, many addresses: exactly globalLimit allowed across all of them", async () => {
      const bucket = newBucket();
      const results = await Promise.all(
        Array.from({ length: 30 }, () =>
          publicWriteHit(client, {
            bucket,
            ipSubject: hex(),
            ipLimit: 5,
            globalLimit: 10,
            windowSeconds: WINDOW,
          }),
        ),
      );
      expect(results.filter((r) => r.allowed)).toHaveLength(10);
      expect(results.filter((r) => !r.allowed).every((r) => r.reason === "global")).toBe(true);
      const all = await rateLimitStatus(client, {
        bucket,
        scope: "global",
        subject: GLOBAL_SUBJECT,
        windowSeconds: WINDOW,
      });
      expect(all.hits).toBe(30);
    });

    it("a purge running while hits arrive removes only expired rows and loses no hit", async () => {
      const expiredBucket = newBucket();
      const liveBucket = newBucket();
      const liveSubject = hex();
      const past = Date.now() - 3 * 3600_000;
      const rows = Array.from({ length: 1500 }, (_, i) => ({
        bucket: expiredBucket,
        scope: "ip",
        subject: hex(),
        window_start: new Date(past - i * 1000).toISOString(),
        window_seconds: WINDOW,
        hits: 1,
        expires_at: new Date(past + 3600_000).toISOString(),
      }));
      const { error } = await client.from(CMS_TABLES.rateLimits).insert(rows);
      if (error) throw new Error(error.message);

      const purgeAll = async () => {
        let total = 0;
        for (let i = 0; i < 50; i++) {
          const n = await purgeRateLimits(client, 100);
          total += n;
          if (n === 0) break;
        }
        return total;
      };
      const [purged, hits] = await Promise.all([
        purgeAll(),
        Promise.all(
          Array.from({ length: 60 }, () =>
            rateLimitHit(client, {
              bucket: liveBucket,
              scope: "ip",
              subject: liveSubject,
              limit: 1000,
              windowSeconds: WINDOW,
            }),
          ),
        ),
      ]);

      expect(purged).toBeGreaterThanOrEqual(1500);
      expect(await countRows(expiredBucket)).toBe(0);
      expect(hits.map((h) => h.hits).sort((a, b) => a - b)).toEqual(
        Array.from({ length: 60 }, (_, i) => i + 1),
      );
      expect(
        (
          await rateLimitStatus(client, {
            bucket: liveBucket,
            scope: "ip",
            subject: liveSubject,
            windowSeconds: WINDOW,
          })
        ).hits,
      ).toBe(60);
    }, 120_000);

    it.skipIf(!hasDbUrl)(
      "SKIP LOCKED: a purge does not wait for, or delete, an expired row another transaction holds",
      async () => {
        const bucket = newBucket();
        const subject = hex();
        const past = Date.now() - 3 * 3600_000;
        const { error } = await client.from(CMS_TABLES.rateLimits).insert({
          bucket,
          scope: "ip",
          subject,
          window_start: new Date(past).toISOString(),
          window_seconds: WINDOW,
          hits: 1,
          expires_at: new Date(past + 3600_000).toISOString(),
        });
        if (error) throw new Error(error.message);

        // One statement that row-locks the expired row (FROM is evaluated first), then sleeps while
        // holding the lock until the statement ends.
        const holder = runSql(
          target,
          `select 'locked' as marker, s.n, pg_sleep(20) is null as slept
           from (select count(*) as n from (
                  select 1 from public.cms_rate_limits where bucket = '${bucket}' for update) l) s;`,
        );

        // Wait until the database shows the holder sleeping, i.e. the lock is held.
        let sleeping = false;
        for (let attempt = 0; attempt < 8 && !sleeping; attempt++) {
          const probe = await runSql(
            target,
            `select 'probe' as marker, count(*) as n from pg_stat_activity
            where wait_event = 'PgSleep' and query like '%${bucket}%for update%';`,
            { readOnly: true },
          );
          sleeping = Number(findRows(probe).find((r) => r.marker === "probe")?.n) > 0;
        }
        expect(sleeping, "the lock holder was not observed holding the lock").toBe(true);

        const started = Date.now();
        await purgeRateLimits(client, 10_000);
        expect(Date.now() - started).toBeLessThan(4000); // it skipped the locked row instead of waiting
        expect(await countRows(bucket)).toBe(1); // …and did not delete it

        const held = findRows(await holder).find((r) => r.marker === "locked");
        expect(Number(held?.n)).toBe(1);
        await purgeRateLimits(client, 10_000); // lock released → now deleted
        expect(await countRows(bucket)).toBe(0);
      },
      180_000,
    );
  },
);
