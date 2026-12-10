// Data retention purge for a DISPOSABLE test project (Phase 0). DRY RUN by default:
//   npm run cms:purge              (dry run — only counts what is eligible)
//   npm run cms:purge -- --live    (deletes expired records, in bounded batches)
// Phase 0 purges only expired rate-limit records. Manual only; no schedule runs this.
// Exit codes: 0 done/complete · 3 incomplete (run again) · 1 error · 2 usage · 4 target refused.
//
// Target: ONLY TEST_SUPABASE_URL, TEST_SUPABASE_SERVICE_ROLE_KEY, TEST_SUPABASE_PROJECT_REF and
// TEST_SUPABASE_ALLOWED_HOSTS from the shell (src/lib/cms/disposable-target.ts). .env / .env.local
// are deliberately NOT loaded, SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in the shell are refused,
// and the production project is refused. Production retention: the admin page /admin/retention.
// See docs/operations/runbook.md.
import { createCmsClient } from "@/lib/cms/client";
import { runDisposablePurge } from "@/lib/cms/purge-cli";

process.exitCode = await runDisposablePurge(process.argv.slice(2), process.env, {
  createClient: createCmsClient,
  log: (line) => console.log(line),
  error: (line) => console.error(line),
});
