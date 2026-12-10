import type { SupabaseClient } from "@supabase/supabase-js";
import type { SupabaseCredentials } from "./config";
import { DISPOSABLE_ENV, resolveDisposableTarget } from "./disposable-target";
import {
  PURGE_BATCH,
  PURGE_MAX_BATCHES,
  RETENTION_POLICIES,
  describePurge,
  purgePolicy,
  type RetentionPolicy,
} from "./retention";

/**
 * `npm run cms:purge` (Phase 0) — logic, separated from the script for tests.
 *   (no option)  DRY RUN: counts what is eligible; deletes nothing
 *   --live       deletes, in bounded batches, then measures what remains
 * Exit codes: 0 dry run done / purge complete · 3 purge incomplete (more batches pending)
 *             · 1 error · 2 unknown option · 4 target refused (not a verified disposable project).
 *
 * The CLI runs ONLY against a disposable project (runDisposablePurge). Production retention is
 * purged from the admin page /admin/retention, never from a terminal.
 */

export const EXIT = { ok: 0, error: 1, usage: 2, incomplete: 3, refused: 4 } as const;
const LIVE = "--live";

export interface PurgeCliIo {
  client: () => SupabaseClient;
  log: (line: string) => void;
  error: (line: string) => void;
  policies?: readonly RetentionPolicy[];
  batch?: number;
  maxBatches?: number;
}

export async function runPurgeCli(args: readonly string[], io: PurgeCliIo): Promise<number> {
  const unknown = args.filter((a) => a !== LIVE);
  if (unknown.length) {
    io.error(`Unknown option(s): ${unknown.join(" ")}. Use --live to delete; nothing else.`);
    return EXIT.usage;
  }
  const live = args.includes(LIVE);
  const policies = io.policies ?? RETENTION_POLICIES;
  let client: SupabaseClient;
  try {
    client = io.client();
  } catch (e) {
    io.error(`Cannot connect: ${(e as Error).message}`);
    return EXIT.error;
  }

  if (!live) {
    io.log("DRY RUN — nothing is deleted. Re-run with --live to delete.");
    let failed = false;
    for (const policy of policies) {
      try {
        io.log(`${policy.label}: ${await policy.count(client)} eligible for deletion`);
      } catch (e) {
        failed = true;
        io.error(`${policy.label}: count failed (${(e as Error).message})`);
      }
    }
    return failed ? EXIT.error : EXIT.ok;
  }

  io.log(
    `LIVE — at most ${io.maxBatches ?? PURGE_MAX_BATCHES} batches of ${io.batch ?? PURGE_BATCH} per policy.`,
  );
  let code: number = EXIT.ok;
  for (const policy of policies) {
    const outcome = await purgePolicy(policy, client, {
      batch: io.batch,
      maxBatches: io.maxBatches,
    });
    const line = `${policy.label}: ${describePurge(outcome)}`;
    if (outcome.state === "complete") io.log(line);
    else io.error(line);
    if (outcome.state === "error") code = EXIT.error;
    else if (outcome.state === "incomplete" && code === EXIT.ok) code = EXIT.incomplete;
  }
  return code;
}

/** Variables of the app's own (normally production) connection; refused in this tool's shell. */
const APP_CREDENTIALS = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;

export interface DisposablePurgeIo extends Omit<PurgeCliIo, "client"> {
  createClient: (credentials: SupabaseCredentials) => SupabaseClient;
}

/**
 * `npm run cms:purge` entry point. Fails closed BEFORE any connection:
 *   - only TEST_SUPABASE_* from the shell are used; .env / .env.local are never read;
 *   - SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY set in the shell are refused (no silent mixing of
 *     the app's credentials with the test ones);
 *   - a partial TEST_SUPABASE_* set, the production ref anywhere, or a URL / key that does not
 *     match TEST_SUPABASE_PROJECT_REF is refused (exit 4).
 * Then exactly runPurgeCli: dry run unless --live.
 */
export async function runDisposablePurge(
  args: readonly string[],
  env: Partial<Record<string, string | undefined>>,
  io: DisposablePurgeIo,
): Promise<number> {
  const unknown = args.filter((a) => a !== LIVE);
  if (unknown.length) {
    io.error(`Unknown option(s): ${unknown.join(" ")}. Use --live to delete; nothing else.`);
    return EXIT.usage;
  }
  const appCredentials = APP_CREDENTIALS.filter((name) => env[name]?.trim());
  if (appCredentials.length) {
    io.error(
      `Refusing: ${appCredentials.join(", ")} set in this shell. This tool uses only ${DISPOSABLE_ENV.url}, ` +
        `${DISPOSABLE_ENV.serviceRoleKey}, ${DISPOSABLE_ENV.projectRef} and ${DISPOSABLE_ENV.allowedHosts}; ` +
        "unset the app's variables first. Production retention is purged from /admin/retention.",
    );
    return EXIT.refused;
  }
  const resolved = resolveDisposableTarget(env);
  if (resolved.status !== "ok") {
    io.error(
      resolved.status === "unconfigured"
        ? `Refusing: no disposable target. Set ${DISPOSABLE_ENV.url}, ${DISPOSABLE_ENV.serviceRoleKey}, ` +
            `${DISPOSABLE_ENV.projectRef} and ${DISPOSABLE_ENV.allowedHosts} in the shell (.env files are not read).`
        : `Refusing: ${resolved.error}`,
    );
    return EXIT.refused;
  }
  const { target } = resolved;
  io.log(`Target: disposable project "${target.projectRef}" (${target.host}).`);
  return runPurgeCli(args, {
    ...io,
    client: () => io.createClient({ url: target.url, serviceRoleKey: target.serviceRoleKey }),
  });
}
