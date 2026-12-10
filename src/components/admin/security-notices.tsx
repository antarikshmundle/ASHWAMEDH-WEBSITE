import type { LimiterHealth } from "@/lib/admin/login-limiter";

/**
 * Dashboard notices for the Phase 0 security foundation. Shown only when protection is reduced
 * or a configuration is ignored — never silent.
 */
export function SecurityNotices({
  limiter,
  trustedInvalid,
}: {
  limiter: LimiterHealth;
  trustedInvalid: boolean;
}) {
  if (limiter.mode === "database" && !trustedInvalid) return null;
  return (
    <div className="mt-6 flex flex-col gap-3">
      {limiter.mode === "memory-only" && (
        <div
          role="status"
          data-testid="limiter-degraded"
          className="rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          <p>
            Sign-in protection is degraded: the database limiter is{" "}
            {limiter.reason === "not-configured"
              ? "not configured (the CMS database or RATE_LIMIT_HASH_SECRET is missing)"
              : "unavailable right now"}
            . The in-memory limit (5 failed attempts per address, 50 overall, per server instance)
            still applies.
          </p>
        </div>
      )}
      {trustedInvalid && (
        <div
          role="status"
          data-testid="trusted-invalid"
          className="rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          <p>
            Trusted networks: invalid configuration — disabled. Every address gets the standard form
            limit until RATE_LIMIT_HIGH_TRUST_NETWORKS is corrected.
          </p>
        </div>
      )}
    </div>
  );
}
