import type { SupabaseClient } from "@supabase/supabase-js";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EXIT, runPurgeCli } from "@/lib/cms/purge-cli";
import { describePurge, purgeState } from "@/lib/retention-report";
import {
  FUTURE_POLICIES,
  RETENTION_POLICIES,
  purgePolicy,
  retentionPolicy,
  type RetentionPolicy,
} from "@/lib/cms/retention";
import { SecurityNotices } from "@/components/admin/security-notices";

/* ---------- mocks for the server action ---------- */

class Redirect extends Error {}
let signedIn = true;
vi.mock("@/lib/admin/auth", () => ({
  requireAdmin: async () => {
    if (!signedIn) throw new Redirect("/admin/login");
    return { sub: "admin" };
  },
}));
const purgeRpc = vi.fn();
vi.mock("@/lib/cms/server", () => ({
  cmsAdminClient: () => ({ client: { rpc: purgeRpc } }),
}));

/**
 * Phase 0 retention: bounded batches, "complete" only when the measured remaining count is 0,
 * dry run by default, admin-only manual purge.
 */

/** A fake policy over N eligible rows; `failAt` makes the purge call number N throw. */
function fakePolicy(rows: number, options: { failAt?: number; countFails?: boolean } = {}) {
  let remaining = rows;
  let calls = 0;
  const purge = vi.fn(async (_client: SupabaseClient, batch: number) => {
    calls += 1;
    if (options.failAt === calls) throw new Error("batch failed");
    const n = Math.min(batch, remaining);
    remaining -= n;
    return n;
  });
  const count = vi.fn(async () => {
    if (options.countFails) throw new Error("count failed");
    return remaining;
  });
  const policy: RetentionPolicy = {
    id: "rate-limits",
    label: "Rate-limit records",
    policy: "test",
    count,
    purge,
  };
  return { policy, purge, count, left: () => remaining };
}
const client = {} as SupabaseClient;

describe("purgePolicy", () => {
  it("is complete only when the measured remaining count is 0", async () => {
    const f = fakePolicy(3);
    const outcome = await purgePolicy(f.policy, client, { batch: 1, maxBatches: 20 });
    expect(outcome).toMatchObject({ deleted: 3, remaining: 0, state: "complete" });
    expect(describePurge(outcome)).toBe(
      "Complete — 3 deleted in 4 batches. No eligible records remain.",
    );
  });

  it("stops after maxBatches and reports incomplete (batch size 1, more than 20 rows)", async () => {
    const f = fakePolicy(25);
    const outcome = await purgePolicy(f.policy, client, { batch: 1, maxBatches: 20 });
    expect(f.purge).toHaveBeenCalledTimes(20);
    expect(outcome).toMatchObject({ deleted: 20, batches: 20, remaining: 5, state: "incomplete" });
    expect(describePurge(outcome)).toBe(
      "Purge incomplete — 20 deleted in 20 batches; 5 eligible records remain. More batches are pending: run the purge again.",
    );
    const next = await purgePolicy(f.policy, client, { batch: 1, maxBatches: 20 });
    expect(next).toMatchObject({ deleted: 5, remaining: 0, state: "complete" });
  });

  it("an error mid-run is an error, never complete", async () => {
    const f = fakePolicy(10, { failAt: 2 });
    const outcome = await purgePolicy(f.policy, client, { batch: 3 });
    expect(outcome).toMatchObject({
      deleted: 3,
      remaining: 7,
      state: "error",
      error: "batch failed",
    });
    expect(describePurge(outcome)).toBe(
      "Stopped after an error — 3 deleted in 1 batch. Remaining: 7.",
    );
  });

  it("a failed count is never reported as complete", async () => {
    const outcome = await purgePolicy(fakePolicy(0, { countFails: true }).policy, client);
    expect(outcome).toMatchObject({ remaining: null, state: "error" });
    expect(describePurge(outcome)).toContain("Remaining: unknown");
    expect(purgeState(undefined, null)).toBe("incomplete");
  });

  it("rate limits, Help Desk (Feature 5) and Lost & Found (Feature 8) are purgeable; Feedback is pending", () => {
    expect(RETENTION_POLICIES.map((p) => p.id)).toEqual(["rate-limits", "help-desk", "lost-found"]);
    expect(retentionPolicy("help-desk")?.policy).toMatch(/90 days after .*resolved or closed/);
    expect(retentionPolicy("lost-found")?.policy).toMatch(/30 days after the festival ends/);
    expect(FUTURE_POLICIES.map((p) => p.label).join(" ")).not.toMatch(/Help Desk|Lost/);
    expect(FUTURE_POLICIES.map((p) => p.label)).toEqual(["Feedback"]);
  });

  it("Help Desk: the service-role functions; before the migration 0 eligible and nothing deleted", async () => {
    const policy = retentionPolicy("help-desk")!;
    const rpc = vi.fn(async (fn: string) =>
      fn === "cms_count_expired_help_requests"
        ? { data: 2, error: null }
        : { data: 2, error: null },
    );
    const client = { rpc } as unknown as SupabaseClient;
    expect(await policy.count(client)).toBe(2);
    expect(await policy.purge(client, 500)).toBe(2);
    expect(rpc).toHaveBeenCalledWith("cms_purge_help_requests", { p_batch: 500 });

    const missing = {
      rpc: vi.fn(async () => ({ data: null, error: { code: "PGRST202", message: "not found" } })),
    };
    expect(await policy.count(missing as unknown as SupabaseClient)).toBe(0);
    expect(await policy.purge(missing as unknown as SupabaseClient, 10)).toBe(0);

    const broken = {
      rpc: vi.fn(async () => ({ data: null, error: { code: "57P01", message: "down" } })),
    };
    await expect(policy.count(broken as unknown as SupabaseClient)).rejects.toThrow(/down/);
    const outcome = await purgePolicy(policy, broken as unknown as SupabaseClient);
    expect(outcome.state).toBe("error");
  });
});

describe("npm run cms:purge", () => {
  const io = (policy: RetentionPolicy, over: Partial<Parameters<typeof runPurgeCli>[1]> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    return {
      out,
      err,
      io: {
        client: () => client,
        log: (l: string) => out.push(l),
        error: (l: string) => err.push(l),
        policies: [policy],
        ...over,
      },
    };
  };

  it("dry run by default: counts, deletes nothing, exit 0", async () => {
    const f = fakePolicy(7);
    const t = io(f.policy);
    expect(await runPurgeCli([], t.io)).toBe(EXIT.ok);
    expect(f.purge).not.toHaveBeenCalled();
    expect(f.left()).toBe(7);
    expect(t.out.join("\n")).toContain("DRY RUN");
    expect(t.out.join("\n")).toContain("7 eligible for deletion");
  });

  it("--live complete → 0; incomplete → 3; error → 1; unknown option → 2", async () => {
    expect(await runPurgeCli(["--live"], io(fakePolicy(2).policy).io)).toBe(EXIT.ok);
    expect(
      await runPurgeCli(["--live"], { ...io(fakePolicy(25).policy).io, batch: 1, maxBatches: 20 }),
    ).toBe(EXIT.incomplete);
    expect(await runPurgeCli(["--live"], io(fakePolicy(5, { failAt: 1 }).policy).io)).toBe(
      EXIT.error,
    );
    const f = fakePolicy(5);
    expect(await runPurgeCli(["--live", "--all"], io(f.policy).io)).toBe(EXIT.usage);
    expect(f.purge).not.toHaveBeenCalled();
    expect(EXIT).toEqual({ ok: 0, error: 1, usage: 2, incomplete: 3, refused: 4 });
  });

  it("a connection failure exits 1", async () => {
    const t = io(fakePolicy(1).policy, {
      client: () => {
        throw new Error("Supabase is not configured");
      },
    });
    expect(await runPurgeCli([], t.io)).toBe(EXIT.error);
  });
});

describe("purgeRetentionAction", () => {
  beforeEach(() => {
    signedIn = true;
    purgeRpc.mockReset();
  });
  const data = (confirm: string | null, policy: string) => {
    const d = new FormData();
    if (confirm) d.set("confirm", confirm);
    d.set("policy", policy);
    return d;
  };

  it("requires an admin session", async () => {
    signedIn = false;
    const { purgeRetentionAction } = await import("@/app/admin/retention/actions");
    await expect(
      purgeRetentionAction({ status: "idle", nonce: 0 }, data("purge-expired", "rate-limits")),
    ).rejects.toThrow(Redirect);
    expect(purgeRpc).not.toHaveBeenCalled();
  });

  it("requires the confirmation and a registered policy", async () => {
    const { purgeRetentionAction } = await import("@/app/admin/retention/actions");
    expect(
      await purgeRetentionAction({ status: "idle", nonce: 0 }, data(null, "rate-limits")),
    ).toMatchObject({
      status: "not-confirmed",
    });
    expect(
      await purgeRetentionAction({ status: "idle", nonce: 0 }, data("purge-expired", "events")),
    ).toMatchObject({
      status: "unknown-policy",
    });
    expect(purgeRpc).not.toHaveBeenCalled();
  });

  it("purges through the service-role functions and reports the measured state", async () => {
    purgeRpc.mockImplementation(async (fn: string) =>
      fn === "cms_purge_rate_limits" ? { data: 4, error: null } : { data: 0, error: null },
    );
    const { purgeRetentionAction } = await import("@/app/admin/retention/actions");
    const state = await purgeRetentionAction(
      { status: "idle", nonce: 0 },
      data("purge-expired", "rate-limits"),
    );
    expect(state).toMatchObject({
      status: "done",
      nonce: 1,
      outcome: { deleted: 4, remaining: 0, state: "complete" },
    });
    expect(purgeRpc).toHaveBeenCalledWith("cms_purge_rate_limits", { p_batch: 1000 });
  });
});

describe("SecurityNotices", () => {
  const html = (node: React.ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
  it("is silent when the database limiter works and the trusted list is valid", () => {
    expect(
      html(<SecurityNotices limiter={{ mode: "database", reason: null }} trustedInvalid={false} />),
    ).toBe("");
  });
  it("shows the degraded and invalid-configuration notices", () => {
    const out = html(
      <SecurityNotices
        limiter={{ mode: "memory-only", reason: "database-error" }}
        trustedInvalid
      />,
    );
    expect(out).toContain('data-testid="limiter-degraded"');
    expect(out).toContain("Sign-in protection is degraded");
    expect(out).toContain('data-testid="trusted-invalid"');
    expect(out).toContain("Trusted networks: invalid configuration — disabled");
  });
});
