# ASHWAMEDH 2026 — Operations runbook

For whoever deploys and runs the site and its admin CMS. Architecture details:
[docs/architecture/admin-cms.md](../architecture/admin-cms.md). Owner decisions:
[docs/requirements/decisions-log.md](../requirements/decisions-log.md).

Golden rules: never invent official content; never print or commit secrets; never run anything
against the live database or Storage that is not a reviewed migration, the seed, or the cleanup — and
always dry-run first.

## 1. Configuration

| Variable                                                        | Where                    | Notes                                                                                                    |
| --------------------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------- |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_SECRET` | server runtime           | Hash from `npm run admin:hash`; secret ≥ 32 random characters. All three valid, or sign-in is disabled.  |
| `SUPABASE_URL`                                                  | **build time** + runtime | Plain `https://<project>.supabase.co`. Build time: the image optimizer's allowlist is generated from it. |
| `SUPABASE_SERVICE_ROLE_KEY`                                     | server runtime           | Secret. Never `NEXT_PUBLIC_…`.                                                                           |
| `CMS_CONTENT_SOURCE`                                            | build time + runtime     | `repository` (default) or `database`.                                                                    |
| `SUPABASE_DB_URL`                                               | operator machine only    | For `supabase db push` / read-only checks. Never on the web host.                                        |

**Security foundation variables (2026-12-09).** The Help Desk form (Feature 5, not deployed) is the first to use them. Public writes stay off
until every one is set **and** the privacy notice is approved (`src/data/privacy.ts`).

| Variable                         | Kind                    | Notes                                                                                                                                                                       |
| -------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | **build time** (public) | Inlined into the client bundle by `next build`. A change needs a rebuild.                                                                                                   |
| `TURNSTILE_SECRET_KEY`           | runtime **secret**      | Cloudflare secret (`wrangler secret put`). Never logged, never `NEXT_PUBLIC_`.                                                                                              |
| `TURNSTILE_ALLOWED_HOSTNAMES`    | runtime                 | Comma-separated exact hostnames (no scheme, port or wildcard). Any invalid entry disables all of them, so Turnstile fails closed. `localhost` is ignored in production.     |
| `RATE_LIMIT_HASH_SECRET`         | runtime **secret**      | ≥ 32 random characters. HMAC key for IP subjects. Without it the sign-in limiter is memory-only (dashboard notice) and public writes stay off. Rotating it resets counters. |
| `PUBLIC_WRITES_ENABLED`          | runtime                 | `true` only after approval. Anything else means off.                                                                                                                        |
| `RATE_LIMIT_HIGH_TRUST_NETWORKS` | runtime (optional)      | Campus egress CIDRs from college IT. IPv4 /16–/32, IPv6 /32–/128, host bits zero, ≤ 32 entries. Any invalid entry disables the list (dashboard notice, log without values). |
| `TEST_SUPABASE_*`                | operator shell only     | Disposable test project for `tests/supabase/*` and `npm run cms:purge`. Shell only: never in `.env`. See §9. Production is refused.                                         |

Local: `.env.local` or `.env` (both git-ignored; `.env.local` wins). One line per name — a later empty
line overrides an earlier value. Restart the server after any change.

## 2. Deploy checklist

1. `npm run check` and `npm run build` pass locally (the build in the mode you deploy).
2. Pending migrations: `npx supabase db push --db-url <DB_URL> --dry-run` — read the list; only reviewed
   migrations. Then apply (`db push`) **before** deploying code that needs them. Code from 10.5 on
   tolerates a missing settings / gallery / team table (shows the repository / Coming Soon state), so
   the order is safe either way.
3. New inventory slugs: `npm run cms:seed` (inserts missing rows only, never overwrites).
4. Deploy with the variables above. After deploy:
   - `.next/images-manifest.json` (or the host's build output) lists exactly four remote patterns: the
     project host with `/storage/v1/object/public/ashwamedh-images/events/**`, `…/gallery/*`,
     `…/logos/*` (sponsor logos) and `…/team/*` (team directory photos).
   - Response headers on `/`, an event page and `/admin/login`: `X-Content-Type-Options: nosniff`,
     `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`.
   - `/admin` redirects to the login; the login does **not** say "not configured".
5. **HSTS is not set yet.** Add `Strict-Transport-Security` (in `next.config.ts`, next to the other
   headers) only once the production domain is confirmed HTTPS-only, including any subdomains you
   would cover. Start with a short `max-age`; no `preload` without a separate decision. No CSP yet.

## 3. Migrations and rollback

Migrations are forward-only and are never edited after being applied. A rollback is a **new**
reviewed migration (or a provider restore, §5). What undoing each would mean:

| Migration                                    | Adds                                                                                                 | Undoing it                                                                                        |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `20261008120000_cms_content`                 | Core tables, constraints, triggers                                                                   | Drops all CMS content — restore from backup instead.                                              |
| `20261008120100_cms_storage`                 | Public documents / images buckets                                                                    | Only when empty.                                                                                  |
| `20261009120000_cms_event_editor`            | Revisions table, `cms_save_event`                                                                    | Loses event history.                                                                              |
| `20261010120000_cms_media`                   | Staging bucket, file dimensions, RESTRICT FKs, tickets                                               | Unlink media first; loses tickets.                                                                |
| `20261010130000_cms_trigger_function_grants` | Revokes trigger-function EXECUTE from PUBLIC                                                         | Never undo (security fix).                                                                        |
| `20261011120000_cms_settings`                | `festival_settings`, revisions, `cms_save_settings`                                                  | Loses festival settings; the site falls back to repository values.                                |
| `20261012120000_cms_collections`             | Gallery / team tables, gallery tickets, RPCs                                                         | Delete gallery items first (files then go through the cleanup); team rows are lost.               |
| `20261013120000_cms_ticket_file_history`     | Drops the ticket → file foreign key; `file_id` becomes history                                       | One-way in practice — see the note below.                                                         |
| `20261208120000_cms_homepage_teaser`         | `homepage_teaser_url` column; replaces `cms_save_settings`                                           | Loses the saved teaser; restore the previous `cms_save_settings` in the same step.                |
| `20261209120000_cms_sponsors`                | Sponsor categories / sponsors, sponsor-logo tickets, RPCs                                            | Partly one-way (ticket constraints) — see the note below.                                         |
| `20261210120000_cms_event_timestamps`        | `starts_at`/`ends_at`, festival start/end; replaces 3 save/restore RPCs                              | Loses the timestamps; restore the previous function bodies in the same step — see the note below. |
| `20261210130000_cms_rate_limits`             | `cms_rate_limits` table, 6 service-role RPCs                                                         | Safe to drop (counters only); sign-in falls back to memory-only first — see below.                |
| `20261211120000_cms_team_directory`          | Profile type / tier / description / photo columns, visibility, 3 RPCs                                | Partly one-way (ticket constraints, photos) — see the note below.                                 |
| `20261212120000_cms_emergency_contacts`      | Emergency contacts + visibility tables, verified national seed, 1 RPC                                | Safe to drop (no files, no tickets) — see the note below.                                         |
| `20261213120000_cms_leaderboard`             | Leaderboard settings / entrants / results tables (**not applied yet**)                               | Safe to drop (no files, no tickets, no RPCs) — see the note below.                                |
| `20261214120000_cms_help_desk`               | Help Desk settings / requests, closure trigger, 2 retention RPCs (**not applied yet**)               | Drops personal data — export or answer open requests first; see the note below.                   |
| `20261215120000_cms_feedback`                | Feedback settings / entries, guard trigger (**not applied yet**)                                     | Drops all feedback, including published entries — see the note below.                             |
| `20261216120000_cms_certificates`            | Certificate settings / records, lifecycle and delete guards (**not applied yet**)                    | Drops every certificate record — issued IDs stop verifying; see the note below.                   |
| `20261217120000_cms_lost_found`              | Lost & Found settings / items / claims / history, 5 triggers, 2 retention RPCs (**not applied yet**) | Drops personal data — hand back or record items first; see the note below.                        |

**Production status (verified read-only 2026-12-09).** All 14 migrations in the table above are applied
to the production database; `supabase migration list` shows local and remote in sync, ending with
`20261212120000`. This is the **database** status only. Application deployment is tracked separately:

| Feature                     | Code                | Production database                          | Application deployment         |
| --------------------------- | ------------------- | -------------------------------------------- | ------------------------------ |
| Security foundation         | Implemented locally | Applied (`20261210120000`, `20261210130000`) | Pending — §8 (secrets, deploy) |
| Leadership & Team Directory | Implemented locally | Applied (`20261211120000`)                   | Pending                        |
| Emergency Contacts          | Implemented locally | Applied (`20261212120000`)                   | Pending                        |
| Leaderboard                 | Implemented locally | **Not applied** (`20261213120000`)           | Pending                        |
| Help Desk                   | Implemented locally | **Not applied** (`20261214120000`)           | Pending                        |
| Feedback                    | Implemented locally | **Not applied** (`20261215120000`)           | Pending                        |
| Digital certificates        | Implemented locally | **Not applied** (`20261216120000`)           | Pending                        |
| Lost & Found                | Implemented locally | **Not applied** (`20261217120000`)           | Pending                        |

The 14 applied migrations above end at `20261212120000`; `20261213120000_cms_leaderboard`,
`20261214120000_cms_help_desk`, `20261215120000_cms_feedback`, `20261216120000_cms_certificates` and
`20261217120000_cms_lost_found` are local only and each needs a
separate, approved dry-run and apply (in that order).

Until the application is deployed, the live site keeps the behaviour of the code currently deployed,
which does not use the new tables or columns. Admin pages for the new features (`/admin/team` directory
fields, `/admin/emergency-contacts`) become available only with that deployment.

**Note — undoing `20261013120000_cms_ticket_file_history`.** The key can technically be added back
without touching existing rows: `ADD CONSTRAINT … FOREIGN KEY (file_id) REFERENCES cms_files (id) ON DELETE
SET NULL NOT VALID` skips the check of tickets that already name a purged file. But restoring
`ON DELETE SET NULL` brings back exactly what this migration removed: every later file deletion (the
cleanup) would rewrite the finalized tickets that point at it. Restoring the full original guarantee —
`VALIDATE CONSTRAINT`, or adding the key without `NOT VALID` — fails while any ticket names a purged file,
and could only pass by resolving those dangling ids (for example setting them to NULL), which means
modifying finalized ticket records — the very thing this migration exists to prevent. Treat it as
one-way; decide any change to it as a new reviewed migration.

**Note — undoing `20261209120000_cms_sponsors`.** The upload-ticket constraints cannot be narrowed back
to the 10.6 rules while any `sponsor-logo` ticket row exists — and finalized tickets are kept as the
audit record of each upload (see the note above), so they normally always exist. Safe sequence:

1. Pause sponsor work in the admin; make sure no `sponsor-logo` ticket is `issued` or `processing`.
2. Delete every sponsor in the admin (each logo is detached, not deleted), then delete the now-empty
   categories. The homepage section disappears as soon as nothing is published.
3. Optionally run the cleanup after the 24-hour grace (dry run first) so the detached logos go.
4. In a **new reviewed migration**: drop the five sponsor RPCs and `cms_check_sponsor_logo`, then
   `sponsors`, then `sponsor_categories`. **Keep** the widened ticket constraints — they only add the
   `sponsor-logo` kind and change nothing for event or gallery tickets. Narrow them only after a
   separate, explicit decision to delete the `sponsor-logo` ticket records first.

The code tolerates the missing tables (no homepage section; the admin page asks for the migration).

**Note — undoing `20261211120000_cms_team_directory`.** Like the sponsors note: the widened ticket
constraints cannot be narrowed while `team-photo` ticket records exist, so keep them. Safe sequence:
(1) hide the directory in `/admin/team` and make sure no `team-photo` ticket is `issued` or `processing`;
(2) remove every photo (each is detached, not deleted) and, if wanted, run the cleanup after the 24-hour
grace (dry run first); (3) in a **new reviewed migration**: drop the three RPCs and
`cms_check_team_photo`, `team_directory_settings`, then the new `team_members` columns and constraints.
Authority profiles then lose their type and tier (they would show as team rows) — disable or delete them
first. The code tolerates the missing columns (the 10.6 list shows; the admin page asks for the migration).

**Note — undoing `20261212120000_cms_emergency_contacts`.** Nothing else depends on it (no files, no
tickets, no foreign keys). Note any festival contacts added in the admin first (they are lost). In a **new
reviewed migration**: drop `cms_reorder_emergency_contacts`, then `emergency_settings` and
`emergency_contacts`. The code tolerates the missing tables: `/emergency` falls back to the verified
national helplines in `src/data/emergency.ts`; the admin page asks for the migration.

**Note — undoing `20261213120000_cms_leaderboard`.** Nothing else depends on it (no files, no tickets, no
RPCs; its only foreign keys point from results to entrants and `events_content`). Export the entrants and
results first if they are needed (they are lost). In a **new reviewed migration**, in this order:

```sql
drop table if exists public.leaderboard_results;
drop table if exists public.leaderboard_entrants;
drop table if exists public.leaderboard_settings;
```

The code tolerates the missing tables: `/leaderboard` shows "will be published once official results are
announced", the footer link disappears, and the admin page asks for the migration.

**Note — undoing `20261214120000_cms_help_desk`.** Nothing else depends on it (no files, no tickets; its
only foreign key points from requests to `events_content`). The tables hold **personal data**: answer or
close open requests first, and do not export requests anywhere outside the database unless the privacy
notice allows it. Switch the form off in `/admin/help-desk`, then in a **new reviewed migration**:

```sql
drop function if exists public.cms_purge_help_requests(integer);
drop function if exists public.cms_count_expired_help_requests();
drop table if exists public.help_requests;          -- its triggers go with it
drop function if exists public.cms_help_request_closed_at();
drop table if exists public.help_desk_settings;
```

The code tolerates the missing objects: `/help-desk` shows the help links and "not open yet", the admin
page asks for the migration, and the retention page shows 0 Help Desk requests.

**Note — undoing `20261215120000_cms_feedback`.** Nothing else depends on it (no files, no tickets; its only
foreign key points from entries to `events_content`). All feedback is lost, published entries included —
switch the form off in `/admin/feedback` first. In a **new reviewed migration**:

```sql
drop table if exists public.feedback_entries;      -- its triggers go with it
drop function if exists public.cms_feedback_guard();
drop table if exists public.feedback_settings;
```

The code tolerates the missing tables: `/feedback` shows "not open right now" and no published feedback,
and the admin page asks for the migration.

**Note — undoing `20261216120000_cms_certificates`.** Nothing else depends on it (no files, no tickets;
its only foreign key points from certificates to `events_content`). Every record is lost and issued IDs
stop verifying — turn public verification off in `/admin/certificates` and export the records first. In a
**new reviewed migration**:

```sql
drop table if exists public.certificates;          -- its triggers go with it
drop function if exists public.cms_certificate_guard();
drop function if exists public.cms_certificate_delete_guard();
drop table if exists public.certificate_settings;
```

The code tolerates the missing tables: `/verify-certificate` says verification is not available, the
footer link stays hidden, and the admin page asks for the migration.

**Note — undoing `20261217120000_cms_lost_found`.** Nothing else depends on it (no files, no tickets; its
only references are within its own tables). All reports, claims and history are lost — switch submissions
off in `/admin/lost-found` and make sure every item held by the organisers is recorded elsewhere first. In
a **new reviewed migration**:

```sql
drop table if exists public.lost_found_history;
drop table if exists public.lost_found_claims;     -- its triggers go with it
drop table if exists public.lost_found_items;
drop function if exists public.cms_purge_lost_found(integer);
drop function if exists public.cms_count_expired_lost_found();
drop function if exists public.cms_lost_found_claim_history();
drop function if exists public.cms_lost_found_item_history();
drop function if exists public.cms_lost_found_claim_apply();
drop function if exists public.cms_lost_found_claim_guard();
drop function if exists public.cms_lost_found_item_guard();
drop table if exists public.lost_found_settings;
```

The code tolerates the missing objects: `/lost-found` lists nothing and the forms stay closed, the admin
page asks for the migration, and the retention page shows 0 Lost & Found reports.

**Note — undoing `20261210120000_cms_event_timestamps`.** The migration replaces `cms_save_event`,
`cms_restore_event` and `cms_save_settings`. The new bodies are the previous ones verbatim plus the
guarded timestamp lines. A rollback is a new reviewed migration that does the following:

1. Re-creates the three functions exactly as they are defined in `20261009120000_cms_event_editor`
   (`cms_save_event`), `20261010120000_cms_media` (`cms_restore_event`) and
   `20261208120000_cms_homepage_teaser` (`cms_save_settings`), and re-applies their revoke/grant lines.
2. Drops `events_content_time_range` and `festival_settings_time_range`.
3. Re-creates both `*_content_needs_source` constraints with their pre-migration text.
4. Then drops the four columns:
   `alter table events_content drop column starts_at, drop column ends_at;`
   `alter table festival_settings drop column festival_starts_at, drop column festival_ends_at;`

Limitations:

- Any timestamps entered are lost.
- Revisions saved after the migration keep the keys in their JSON. The old restore ignores them.
- Deploy the previous application code first; the new code sends the keys.

**Note — undoing `20261210130000_cms_rate_limits`.** First deploy code that does not call the RPCs, or
unset `RATE_LIMIT_HASH_SECRET`. The admin sign-in then runs memory-only, and public writes are already
off. After that, in a new reviewed migration:

```sql
drop function if exists public.cms_public_write_hit(text, text, integer, integer, integer);
drop function if exists public.cms_rate_limit_hit(text, text, text, integer, integer);
drop function if exists public.cms_rate_limit_status(text, text, text, integer);
drop function if exists public.cms_rate_limit_clear(text, text);
drop function if exists public.cms_count_expired_rate_limits();
drop function if exists public.cms_purge_rate_limits(integer);
drop table if exists public.cms_rate_limits;
```

Limitation: every counter is lost, so the limits start fresh. That is acceptable because the data is
short-lived.

The version prefix of a migration file is a naming timestamp, not the date it was applied; the applied
history is `supabase migration list`.

**Content rollback without a migration:** event content → the editor's Version history (restores text,
coordinators and still-existing media). Festival settings → previous versions are kept in
`festival_settings_revisions` (no restore UI yet: re-enter the values from the revision). Gallery / Team →
no history; a deleted gallery image's file stays 24 hours (it can be re-uploaded meanwhile from the
original).

## 4. Routine operations

- **Unused media:** `npm run cms:cleanup` (dry run) → read it → `npm run cms:cleanup -- --apply`, or the
  admin **Files** page. Only unreferenced files past the 24-hour grace, orphaned objects past the grace,
  and staging objects older than an hour; never files in use or with an active upload.
- **A file must disappear now:** follow the runbook in
  [admin-cms.md](../architecture/admin-cms.md#runbook--a-file-must-disappear-now-eg-published-by-mistake)
  (CDN and image-optimizer caches are not purged by deleting the object).
- **Stuck upload tickets:** see "Stuck `processing` tickets" in admin-cms.md (manual, after inspection).
- **Retention (manual only, no schedule):** production is purged **only** from the admin **Data
  retention** page. One run deletes at most 20 batches of 1000.
  - `npm run cms:purge` works only against a verified **disposable** project (§9). It refuses production
    and never reads `.env`. It is a dry run by default; `--live` deletes.
  - Exit codes: `0` dry run done or purge complete; `3` **incomplete**, so run it again; `1` error;
    `2` unknown option; `4` target refused.
  - "Complete" is shown only when the remaining count is measured as 0.
  - Purged: expired rate-limit records, and Help Desk requests 90 days after they were resolved or
    closed (Feature 5; before its migration the Help Desk count is 0), and Lost & Found reports and
    claims 30 days after the festival ends (Feature 8; 0 while the festival end time is not set or
    before its migration). Feedback has **no retention period yet** (owner decision
    pending, FB-09): nothing is purged for it; entries can be deleted one by one in `/admin/feedback`.
- **"Sign-in protection is degraded" on the dashboard:** the database limiter is not configured
  (the database or `RATE_LIMIT_HASH_SECRET` is missing) or is failing. The in-memory throttle still
  applies. Check the variable and the `cms_rate_limits` migration, and look for
  `[security] admin sign-in limiter` lines in the logs.
- **"Trusted networks: invalid configuration — disabled":** fix `RATE_LIMIT_HIGH_TRUST_NETWORKS`. The
  log names the entry number and the reason, never the values.
- **Admin password:** `npm run admin:hash` → replace `ADMIN_PASSWORD_HASH` → restart.
- **Sign everyone out:** replace `ADMIN_SESSION_SECRET` → restart.
- **Service-role key leaked / rotated:** rotate in the Supabase dashboard (API keys), update
  `SUPABASE_SERVICE_ROLE_KEY` on the host and locally, redeploy; check the old key no longer works.

## 5. Backup and restore

- **Provider backups / point-in-time recovery: NOT VERIFIED.** Confirm in the Supabase dashboard
  (Database → Backups) which backups and retention the plan provides. Until confirmed, assume none
  beyond the logical export below.
- **Logical export drill (done in 10.7):** a read-only `SELECT` export of every CMS table (rows as JSON,
  plus per-table checksums computed in the database, in primary-key order, UTC) into a git-ignored scratch
  directory outside the repository; then a fresh PGlite with all migrations, the rows inserted in
  dependency order with every constraint and trigger active, and the checksums recomputed. Result in
  10.7: all 9 tables matched. `supabase db dump` was not used: it needs Docker, which this machine does
  not have.
- **Storage is not in the export.** Objects are only listed (bucket, name, size, type). Keep the official
  originals of every uploaded file outside the CMS.
- **Never** run a restore, `db reset` or bulk SQL against the live database. A real restore is done from
  the provider's backups into a new project, verified, then switched to — with approval.
- The export contains live data: never print it, commit it or upload it elsewhere; delete it after use.

## 6. Checks before a release

`npm run check` (includes the migration-wide security-invariant test:
`tests/unit/cms-security-invariants.test.ts`), `npm run build` in both content modes, the route crawl /
axe checks, `npm audit --omit=dev` (production dependencies; 0 findings in 10.7 — the dev-only ESLint
toolchain reports `braces` DoS advisories with no safe fix), and a read-only permission query: every
public table RLS on, no policies, no grants for anon / authenticated; no `cms_*` function executable by
them; no storage policies on the CMS buckets.

## 7. Open decisions and future requirements

- **HSTS** — pending confirmation that the production host is HTTPS-only (§2).
- **Feedback retention period (FB-09)** — owner decision pending (privacy notice draft: "[owner to
  decide]"). It must be decided before the privacy notice can be approved — and so before any public
  form can open. Then: a retention policy + purge functions in a new migration, like Help Desk.
- **Digital certificates (CE-11)** — owner decisions pending: confirm the certificate type list; decide
  how long certificate records are kept (no purge exists); approve the privacy notice's verification
  wording. Then, to go live: apply `20261216120000` (approved dry run first), enter official records from
  official sources, issue them, and turn public verification on. Certificate files are not supported
  (CE-10).
- **Lost & Found (LF-13)** — owner decisions pending: confirm the category list; decide where found
  items are kept and the handover procedure; approve the privacy notice's Lost & Found wording. To go
  live: apply `20261217120000` (approved dry run first), set the festival end time (it starts the 30-day
  retention clock), then switch submissions on. Item photos are not supported (LF-10).
- **Admin dashboard "Settings" tile** — still "Not available yet"; what it should manage is undecided.
- **Schedule day tabs** — not shown until the official days are confirmed (OD-04); per-day rows need a
  decision.
- **Team photos** — not supported; need a verified official authorization / consent process first.
- **Homepage countdown timer — implemented locally (Feature 3, 2026-12-10; decisions CD-01 … CD-07).**
  The four conditions recorded here are met as follows: (1) it shows only an official start entered in the
  admin with the settings' source — none exists yet, so nothing is shown; (2) placement and look approved
  by the owner's Feature 3 direction (inside the hero; event countdowns inside the event header);
  (3) IST throughout, independent of the visitor's zone; (4) hidden while unset, "begins in" before,
  "is live" during, "has concluded" after. Application deployment pending.
- **QA artifacts from the 10.6 live test** — synthetic gallery file `ebbf2cc6-66f3-4e6c-9db4-df9a88c4c06b`
  (object `ashwamedh-images/gallery/28adcf10-67b4-41fb-aefd-77f57b641248.png`): **deleted on 2026-10-11** by
  `npm run cms:cleanup -- --apply`, after the migration `20261013120000_cms_ticket_file_history` had been applied
  to the live database and verified. The finalized upload ticket `c8ff2bb0-adf5-4c19-a1f9-16e34f8cc110` was
  preserved unchanged (its full row, including the historical `file_id`, matched before and after). Its
  long-term retention decision is still pending.
- **Deployment** — the production host, its environment variables and CDN purge options are not
  verified from this repository.

## 8. Security foundation — production steps that need separate approval

Steps 1 – 2 are **done** (2026-12-09, with owner approval). Steps 3 – 7 have not been done; each needs
explicit owner approval.

1. **Done (2026-12-09).** Dry-run the two migrations (`npx supabase db push --remote --skip-vault --dry-run`)
   and review the list. Expected: only `20261210120000_cms_event_timestamps` and
   `20261210130000_cms_rate_limits`.
2. **Done (2026-12-09).** Apply them, then run the read-only permission checks (§6): `cms_rate_limits` has
   RLS on and no grants for anon or authenticated; the six functions are service-role only,
   `SECURITY INVOKER`, with `search_path` pinned. All checks passed.
3. Set `RATE_LIMIT_HASH_SECRET` (secret) and deploy. The dashboard notice should disappear.
4. Create the Turnstile widget (exact production hostnames), then set the site key (build) and the
   secret (runtime). Leave `PUBLIC_WRITES_ENABLED` unset.
5. Campus CIDRs from college IT, plus decision D-1 on the trusted per-IP limit.
6. Approve the privacy notice. Its text goes into `src/data/privacy.ts` with a version and date.
7. Only once the forms themselves exist and are approved: set `PUBLIC_WRITES_ENABLED=true`.

## 9. Disposable integration testing (never production)

The live tests in `tests/supabase/` seed data, write to tables, upload to Storage and purge. So do
`npm run cms:purge` and the catalog checks. All of them run **only** against a disposable Supabase
project, checked by one fail-closed guard (`src/lib/cms/disposable-target.ts`).

**Variables.** Set them in the shell only; `.env` / `.env.local` are never read for this.

| Variable                         | Required                         | Meaning                                                                             |
| -------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------- |
| `TEST_SUPABASE_URL`              | yes                              | `https://<ref>.supabase.co`, or `http://127.0.0.1:54321` for a local stack          |
| `TEST_SUPABASE_SERVICE_ROLE_KEY` | yes                              | That project's service-role / secret key                                            |
| `TEST_SUPABASE_PROJECT_REF`      | yes                              | The project's ref, or `local`. This is the declared identity everything must match. |
| `TEST_SUPABASE_ALLOWED_HOSTS`    | yes                              | The exact hostnames that may be contacted                                           |
| `TEST_SUPABASE_ANON_KEY`         | permission tests                 | Anon / publishable key                                                              |
| `TEST_SUPABASE_DB_URL`           | catalog checks, skip-locked test | Postgres URL: `db.<ref>.supabase.co`, or the pooler with user `postgres.<ref>`      |

**Refused before any connection:**

- A partial set of the four required variables.
- The production ref in **any** variable, including percent-encoded forms and the `ref` claim inside a
  JWT key.
- A URL that is not exactly `<ref>.supabase.co` (or loopback for `local`).
- A host that is not on the allowlist.
- A key whose JWT claims another project or role.
- A database URL that does not identify the declared project.
- For `cms:purge` only: `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` set in the shell. The app's
  credentials are never mixed with the test ones.

**Supabase CLI.**

- Verified against the installed 3.5.0 (`db query --help` and its built-in guidance): a database URL is
  targeted with `--remote=<postgresql-url>`. The v2 flags `--db-url`, `--linked`, `--local` and
  `--project-ref` are not used.
- A **bare `--remote`** means the **linked** project, and this repository is linked to production.
  Never type it here.
- Pin the version (`npx supabase@3.5.0 …`): the npx cache also holds CLI 2.x.
- The test helper (`tests/supabase/helpers/supabase-cli.ts`) only ever emits `--remote=<non-empty url>`.

**Running the tests** (from a copy of the repository without `.env` and `supabase/.temp` is safest):

```powershell
npx vitest run --config vitest.supabase.config.mts tests/supabase/rate-limit-concurrency.test.ts
npx vitest run --config vitest.supabase.config.mts tests/supabase/rate-limit-permissions.test.ts
npx vitest run --config vitest.supabase.config.mts tests/supabase/cms-supabase.test.ts
npm run cms:purge            # dry run against the disposable project
npm run cms:purge -- --live
```

How each file behaves without a full configuration:

- **Nothing set:** the concurrency and permission files skip with a notice. `cms-supabase` **fails**
  on purpose.
- **Partial or invalid set:** all three fail before any request.

The catalog SQL is also verified offline on PGlite in `npm test` (`tests/unit/catalog-sql.test.ts`).
