import type { Metadata } from "next";
import Link from "next/link";
import { CmsUnavailable } from "@/components/admin/cms-notices";
import { RetentionControl } from "@/components/admin/retention-control";
import { requireAdmin } from "@/lib/admin/auth";
import {
  FUTURE_POLICIES,
  PURGE_BATCH,
  PURGE_MAX_BATCHES,
  RETENTION_POLICIES,
} from "@/lib/cms/retention";
import { cmsAdminClient } from "@/lib/cms/server";

export const metadata: Metadata = { title: "Data retention" };

/**
 * Data retention (Phase 0): what is kept for how long, a dry-run count per policy and a manual,
 * bounded purge. No automatic schedule.
 */
export default async function RetentionPage() {
  await requireAdmin();
  let counts: Record<string, number> | undefined;
  try {
    const { client } = cmsAdminClient();
    counts = {};
    for (const policy of RETENTION_POLICIES) counts[policy.id] = await policy.count(client);
  } catch (error) {
    console.error(`[cms] retention dry run failed: ${(error as Error).message}`);
    counts = undefined;
  }

  return (
    <div>
      <Link
        href="/admin"
        className="inline-flex min-h-11 items-center type-meta text-fg-secondary hover:text-fg"
      >
        ← Dashboard
      </Link>
      <h1 className="mt-2 type-h2 text-fg">Data retention</h1>
      <p className="mt-2 type-body-sm text-fg-secondary">
        Records are deleted only from here (or with <code>npm run cms:purge -- --live</code>) —
        there is no automatic schedule. One run deletes at most {PURGE_MAX_BATCHES} batches of{" "}
        {PURGE_BATCH}; if more remain, the result says so and you can continue.
      </p>

      {!counts && <CmsUnavailable />}
      {counts &&
        RETENTION_POLICIES.map((policy) => (
          <section key={policy.id} aria-labelledby={`p-${policy.id}`} className="mt-10">
            <h2 id={`p-${policy.id}`} className="type-title text-fg">
              {policy.label}
            </h2>
            <p className="mt-1 type-body-sm text-fg-muted">{policy.policy}</p>
            <p className="mt-3 type-body-sm text-fg" data-testid={`eligible-${policy.id}`}>
              Eligible for deletion now: {counts![policy.id]}
            </p>
            <RetentionControl
              policy={policy.id}
              label={policy.label}
              eligible={counts![policy.id]!}
            />
          </section>
        ))}

      <section aria-labelledby="future-title" className="mt-12">
        <h2 id="future-title" className="type-title text-fg">
          Not purged yet (later phase or decision pending)
        </h2>
        <ul className="mt-3 flex flex-col gap-2 type-body-sm">
          {FUTURE_POLICIES.map((p) => (
            <li key={p.label} className="rounded-lg border border-line bg-surface px-4 py-2">
              <span className="text-fg">{p.label}</span>
              <span className="text-fg-muted"> — {p.policy}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
