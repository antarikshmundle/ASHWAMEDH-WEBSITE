# Results & Trophy System — R2 implementation plan

Status: **R2 implementation approved to begin** (owner, 2026-12-12). **R2-1 (pure scoring logic)
is implemented** (`src/lib/trophies.ts`, unit tests). **R2-2 (Results migration) is written but NOT
applied**: `supabase/migrations/20261218120000_cms_results_trophies.sql`, tested only in-memory on
PGlite. **R2-3 (server layer) is implemented** (§B.2): `src/lib/cms/results.ts`,
`src/lib/cms/results-form.ts`, `src/app/admin/results/actions.ts`, `RESULTS_TAG`,
`expireResults()`; tested against the real migrations on PGlite. **R2-5 (admin UI) is
implemented** (§C.1): `/admin/results`, including the fixes of the R2-5 review (2026-12-13) and
owner decision **U-25** (an edit of a published event result's department or position
unpublishes it) and **U-26** (the same rule for Dance placings, Dance points and winner-only
results). **R2-6 (public UI) is implemented locally** (2026-12-14, §D.1): `/leaderboard`, the
footer link, the homepage section and the event-detail winners block read the R2-3 public loaders.
Nothing has touched any Supabase database (production, preview or disposable) or deployment;
R2-6 is verified only with local PGlite tests and a scratch build, not in production.

**Approval scope:**

- R2 implementation may proceed locally (R2-1, R2-2 written; R2-3 … R2-6 below).
- **Not approved:** applying the pending migration batch (Gate M1), applying the Results migration
  (Gate M2), Cloudflare resources, deployment, database commands, commit, push or branch change.
- **Ordering caution:** the Results migration file now exists in the working tree. Any
  `supabase db push` for track M1 must run from a checkout **without** this file (or the dry-run
  list must be confirmed to contain only the five M1 files) — otherwise M1 and M2 would be applied
  together, which U-7 / U-21 forbid.

Decisions: [results-trophy-decisions.md](./results-trophy-decisions.md) — confirmed C-1 … C-11,
U-1 … U-11, U-13 … U-23, U-25 … U-30, A-3 … A-7, A-9; still open U-12, U-24 and assumptions A-1,
A-2 (public wording for U-5 / U-15 / U-24 pending, kept in `resultsCopy.pendingOwnerWording`).
Where this plan depends on an open item it says so and does not guess.

## 0. Verified repository facts (2026-12-12)

| Fact                                                                                                                                                                                                                                                                                                               | Where                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `events_content.event_slug` is the text primary key of the event table (kebab-case check). Existing per-event tables (`event_coordinators`, `events_content_revisions`, legacy `leaderboard_results`) reference it.                                                                                                | `20261008120000_cms_content.sql`, `20261009120000_cms_event_editor.sql` |
| `events_content` has **no vertical / category / department column**. The vertical of an event exists only in `src/data/events/inventory.ts`.                                                                                                                                                                       | same                                                                    |
| `events_content` rows are created by the CMS seed (`runSeed`, insert-missing-only). Rows of removed events are **kept** (INV-03e), so "row exists" ≠ "event is live".                                                                                                                                              | `src/lib/cms/seed.ts`                                                   |
| Every CMS table: RLS on, **no policies**, `revoke all … from anon, authenticated`; newer migrations also revoke from `public` and grant `service_role` exactly what it needs. Functions: `security invoker`, `set search_path = ''`, EXECUTE revoked from client roles, granted to `service_role`.                 | `20261214`–`20261217`, `20261211120000_cms_team_directory.sql`          |
| Optimistic concurrency: the version is `updated_at` (`cms_touch_updated_at()` trigger); updates use `… eq("id", id).eq("updated_at", version)`; multi-step saves use a plpgsql function that locks the row and raises `cms_version_conflict`.                                                                      | `src/lib/cms/*` `versioned()`, `cms_save_event`                         |
| Revision history pattern: previous row as `jsonb` in a `*_revisions` table, written in the same transaction as the save.                                                                                                                                                                                           | `events_content_revisions`                                              |
| Admin authorisation: `requireAdmin()` returns `AdminSession` with `sub: "admin"` — **one shared admin account**, no roles, no per-person identity.                                                                                                                                                                 | `src/lib/admin/auth.ts`, `src/lib/admin/session.ts`                     |
| Public reads go through the server's service-role client with `fetch` cache tags (`cmsPublicReadClient([TAG])`); writes call `updateTag(TAG)` via `src/lib/cms/revalidate.ts` after `requireAdmin()`.                                                                                                              | `src/lib/cms/server.ts`, `revalidate.ts`                                |
| OpenNext is configured with **no incremental cache and no tag cache** (`defineCloudflareConfig()` with no options; `wrangler.jsonc`: no R2 / D1 / Durable Object bindings).                                                                                                                                        | `open-next.config.ts`, `wrangler.jsonc`                                 |
| Migration tests run every migration on PGlite (`tests/unit/*-schema.test.ts`); `tests/unit/catalog-sql.test.ts` checks grants offline; live checks only via `npm run test:supabase` (credentials required); disposable integration testing is described in runbook §9.                                             | `tests/unit`, `tests/supabase`, `docs/operations/runbook.md`            |
| Production migrations end at `20261212120000`. `20261213` (legacy leaderboard), `20261214` (help desk), `20261215` (feedback), `20261216` (certificates), `20261217` (lost & found) are **not applied** (runbook; read-only audit 2026-12-11/12). `supabase db push` applies all pending files in timestamp order. | `docs/operations/runbook.md`                                            |
| Homepage order: Hero → Teaser → Verticals → Schedule → Cultural Night → **VenueMap (PCE Campus Navigator)** → Sponsors.                                                                                                                                                                                            | `src/app/page.tsx`                                                      |

**FK target for event results:** `public.events_content(event_slug)` is the correct and only
database reference for an event (verified). Two gaps the FK cannot close, handled in the server
layer: (1) a removed event still has a row, so "live event" is checked against `inventory.ts`
(`eventTrophy(slug)` from R1); (2) the vertical → trophy mapping is not in the database, so it is
never stored on a result — it is derived from the inventory at calculation time (C-3, C-7).
Precondition before applying the Results migration in production: a **read-only** check (with
approval) that all 39 live slugs exist in `events_content`; if any are missing, the seed must run
first (separate approval).

## A. Schema and data model — R2-2 WRITTEN, NOT APPLIED

Migration (track **M2**): `supabase/migrations/20261218120000_cms_results_trophies.sql`. It contains
**only** Results objects, is additive (no existing object changes), and is timestamped after every
existing file, including the five pending track-M1 files `20261213` … `20261217`, none of which were
edited. It has **not** been applied to any Supabase database (production, preview or disposable);
it has only been executed in-memory by the PGlite unit test
`tests/unit/results-trophies-schema.test.ts`, after every earlier migration in order.

Not stored, by design: points, totals, ranks, trophy outcomes (C-7) and the event vertical (it lives
only in `src/data/events/inventory.ts`; live-event and event→trophy checks are application rules, A-9).

### A.0 Tables

| Table                    | Purpose                                                                                                                       | Key rules                                                                                                                                                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `departments`            | the 14 canonical departments (U-8)                                                                                            | `id` text PK (kebab-case, = `src/data/departments.ts`), `name` unique, `sort_order` unique (display order only). Seeded with exactly 14 rows, `on conflict do nothing`. Read-only for the app.                               |
| `results_settings`       | one row (`id = 1`): `public_leaderboard_visible`, `homepage_section_visible`, `dance_results_visible`, `dance_points_enabled` | all `boolean not null default false` (A-5); independent; `changed_by` (null for the seeded row); touch trigger on `updated_at`.                                                                                              |
| `event_results`          | 1st / 2nd places in events                                                                                                    | `event_slug` FK `events_content(event_slug)` on delete restrict; `position in (1, 2)`; `department_id` FK `departments`; partial unique `(event_slug, department_id) where voided_at is null`; no unique on position (U-17). |
| `dance_placings`         | Cultural Dance positions 1–4                                                                                                  | partial unique `(position)` and `(department_id)` where active (U-10, U-2); no event column (C-8).                                                                                                                           |
| `dance_points`           | manual Dance points                                                                                                           | `points numeric` with `points = trunc(points) and points between 0 and 100` — fractions are **rejected**, not rounded (U-3); partial unique `(department_id)` where active (A-6).                                            |
| `winner_only_results`    | Marchpast / Best Ambience Decoration                                                                                          | `trophy in ('marchpast', 'best-ambience-decoration')`; partial unique `(trophy)` where active — joint winners rejected (A-7); no points column.                                                                              |
| `trophy_tie_resolutions` | manual first-place tie decisions (U-5, U-14, U-15, U-23)                                                                      | see A.3                                                                                                                                                                                                                      |
| `results_history`        | append-only audit trail                                                                                                       | see A.4                                                                                                                                                                                                                      |

### A.1 Shared lifecycle of the four result tables

Columns in each: `is_published`, `published_at`, `voided_at`, `void_reason`, `admin_note` (≤ 500,
admin-only), optional evidence `source_kind` / `source_reference` / `source_date` (U-13: kind and
reference together, date only with a kind, never required to publish), `changed_by` (shared admin
account identifier, required, U-14), `revision`, `created_at`, `updated_at`.

Check constraints: `is_published = (published_at is not null)`; `(voided_at is null) = (void_reason
is null)`; `voided_at is null or not is_published`; void reason trimmed, 1–500 characters.

Trigger `cms_results_record_guard()` (BEFORE INSERT / UPDATE):

- **Insert:** voided records cannot be inserted (`results_insert_voided`); `published_at`,
  `revision = 1`, `created_at`, `updated_at` are set by the database.
- **Update:** a voided record can never change again (`results_voided_final`, U-22); `id` /
  `created_at` immutable (`results_immutable`). **Voiding** = setting `void_reason` (or `voided_at`):
  the database sets `voided_at = now()` and `is_published = false`; the content may not change in the
  same update (`results_void_with_changes`). `published_at` follows publish / unpublish;
  `revision := revision + 1` and `updated_at := now()` on every **real** change (content or
  lifecycle). A **no-op update** (e.g. a repeated "Publish", or a client trying to set `revision` /
  `updated_at` / `published_at`) keeps `revision` and `updated_at`, so it neither makes a tie
  resolution stale nor breaks the admin's version, and writes no history row (audit Finding 5).
- **`changed_by` on UPDATE is not forced** by the database (it cannot tell "omitted" from
  "unchanged"); **R2-3 requirement:** every server write path sends `changed_by` (the session's
  `sub`) on every insert and update, with a test per write path.
- **No hard deletes:** `cms_results_no_delete()` BEFORE DELETE trigger on every result table, and no
  DELETE grant (U-20).
- A voided record frees its "one per …" slot, so a correction is a new record (U-22).
- **Version / change marker:** `updated_at` is the optimistic-concurrency version (project
  convention). For the tie-resolution fingerprint (U-23), R2-3 maps a row's domain `version` to its
  **`revision`** (an integer that changes on every update, independent of clock resolution); the
  fingerprint also includes the content fields.

### A.2 Event validity (A-9)

The foreign key only proves the slug has an `events_content` row. Rows of removed events are kept
(INV-03e), so the database **accepts** a removed event such as `hackathon` — this is tested and
intentional. Rejection on entry and exclusion from totals is enforced by `validateEventResults()` in
`src/lib/trophies.ts` (R2-1), which the server must call before every write (R2-3).

### A.3 `trophy_tie_resolutions`

| Column                            | Rule                                                                                                                          |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `trophy`                          | `technomedh`, `cultural-events`, `cultural-dance` or `sports` (never winner-only)                                             |
| `tied_snapshot`                   | `[{"department_id", "points"}, …]`: ≥ 2 distinct known departments on the same whole-number total (trigger-checked)           |
| `resolved_department_ids`         | non-empty, no nulls, no repeats, subset of the tied departments (trigger)                                                     |
| `outcome`                         | generated: `single` (one department) or `joint` (several)                                                                     |
| `result_set_fingerprint`          | 64 hex characters (SHA-256 from `resultSetFingerprint()`)                                                                     |
| `reason`                          | mandatory, trimmed, 1–500                                                                                                     |
| `resolved_by`                     | shared admin account identifier (never a named person)                                                                        |
| `resolved_at`                     | database time                                                                                                                 |
| `is_published`                    | default false                                                                                                                 |
| `stale_at`                        | set once (database time) when the server detects the result set changed; staleness itself is always re-derived by fingerprint |
| `superseded_at` / `superseded_by` | set once, together, when a newer resolution replaces it (self FK, deferrable)                                                 |
| `updated_at`                      | database time                                                                                                                 |

- Partial unique `(trophy) where superseded_at is null` — one current resolution per trophy.
- Guard `cms_tie_resolution_guard()`: only `is_published`, `stale_at` (once) and
  `superseded_at` / `superseded_by` (once) may change (`results_resolution_immutable`); no deletes.
- Function `cms_record_tie_resolution(trophy, expected_current, tied_snapshot, resolved, fingerprint,
reason, resolved_by, publish)` → new id: locks the current resolution, raises
  `cms_version_conflict` if it is not the one the admin saw, supersedes it and inserts the new one in
  one transaction. Old resolutions stay.
- **Only the function writes decisions** (audit Finding 3): it sets the transaction-local marker
  `cms.tie_resolution_write` to the id it is inserting and clears it afterwards; the guard refuses
  any INSERT or supersession not authorised for exactly that id (`results_resolution_direct_write`).
  The marker stops misuse through the API; it is **not** a privilege boundary (raw SQL can set it).
  So the link is also checked **structurally at commit** by the deferred constraint trigger
  `cms_tie_supersession_check()`: the target must exist, be the **same trophy**, be recorded in the
  **same transaction** as the superseding (`resolved_at = superseded_at`, hence newer), and not point
  back (`results_supersession_invalid`). A superseded row can never be re-pointed
  (`results_resolution_immutable`).
- **Superseded = unpublished, permanently** (audit review, Medium 1): the function sets
  `is_published = false` on the decision it supersedes, in the same transaction; the guard refuses
  `is_published = true` on a superseded row (`results_resolution_superseded_publish`), backed by the
  check `trophy_tie_resolutions_superseded_unpublished`. The old record, its reason and the chain
  stay. The new decision is published only if the admin asked (`p_publish`).
- **Concurrent first resolutions** (no current row to lock): both callers pass the version check;
  the second insert fails on `trophy_tie_resolutions_one_current` with SQLSTATE **23505**.
  **R2-3 requirement:** map that 23505 to the same "version conflict" response as
  `cms_version_conflict`. PGlite has one connection, so the race itself is **not** tested; the
  losing insert is reproduced deterministically. **To verify at Gate M2** on the disposable
  database: two sessions each `begin;` and call the function with `expected_current = null` for the
  same trophy; commit the first; the second must fail with 23505 on that index, and exactly one
  current resolution must remain.

### A.4 `results_history` (append-only)

`id` identity, `table_name` (the six audited tables), `record_id`, `action` (`insert` / `update`),
`changed_by`, `before` (null for inserts), `after`, `changed_at`. Written by
`cms_results_history_record()` AFTER INSERT / UPDATE on `results_settings` (updates),
`event_results`, `dance_placings`, `dance_points`, `winner_only_results`, `trophy_tie_resolutions`.
Publish, unpublish, void and superseding appear as updates; no-op updates are not recorded.
`cms_results_history_guard()` rejects UPDATE, DELETE (row) and TRUNCATE (statement); `service_role`
has only SELECT and INSERT. INSERT is needed only because the audit trigger runs as the invoker:
`cms_results_history_insert_guard()` (BEFORE INSERT) refuses any insert not made from inside a
trigger (`pg_trigger_depth() < 2` → `results_history_direct_insert`), so entries cannot be forged
directly, by `service_role` or the owner (audit Finding 2; no SECURITY DEFINER). Only the database
owner (migrations) could bypass this, by disabling the triggers.

### A.5 Access

- RLS enabled on all eight tables; no policies.
- `revoke all … from public, anon, authenticated, service_role`, then `service_role` gets:
  `departments` SELECT; `results_settings` SELECT, UPDATE; the four result tables and
  `trophy_tie_resolutions` SELECT, INSERT, UPDATE (no DELETE); `results_history` SELECT, INSERT.
- All eight functions: SECURITY INVOKER, `search_path = ''`, EXECUTE revoked from PUBLIC, anon and
  authenticated; `cms_record_tie_resolution` executable by `service_role`.
- Admin-only data (`admin_note`, `void_reason`, evidence, `changed_by`, resolution `reason`,
  history) is never exposed by the database to client roles at all; the public site will read
  through the server with explicit public column lists (R2-3).

### A.6 Integrity rules → enforcement

| Rule                                                       | Enforced by                                                                  |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------- |
| One position per department per event (U-2, U-17)          | partial unique index (active rows)                                           |
| Any number of departments per event position (U-17)        | no position-unique; full points per holder in code                           |
| Live event of the right trophy (A-9)                       | application (`validateEventResults`); FK only proves an `events_content` row |
| Dance: one department per position, one position per dept. | two partial unique indexes                                                   |
| Dance points 0–100 whole, one active entry per department  | numeric check + partial unique index                                         |
| Winner-only: exactly one active winner (A-7)               | partial unique index                                                         |
| Void irreversible, reason mandatory (U-22)                 | guard trigger + check constraints                                            |
| Publication / void consistency                             | check constraints + guard                                                    |
| No hard deletes (U-20)                                     | no DELETE grant + BEFORE DELETE triggers                                     |
| Tie resolution permanent; superseding keeps history        | guard trigger, `cms_record_tie_resolution`, one-current index                |
| Only the function inserts / supersedes; same-trophy, newer | write marker in the guard + deferred `cms_tie_supersession_check()`          |
| Staleness on any result-set change (U-23)                  | `revision` per real change + content in the fingerprint (application)        |
| No stored totals (C-7)                                     | no total / rank / score columns                                              |
| History append-only, written only by the audit trigger     | guard triggers (incl. trigger-depth insert guard) + SELECT / INSERT grants   |

### A.7 Pure logic (`src/lib/trophies.ts`) — R2-1 DONE

Implemented and unit-tested (`tests/unit/trophies.test.ts`); no I/O, no persistence.

- **Records:** `EventResultRecord`, `DancePlacingRecord`, `DancePointsRecord`, `WinnerOnlyRecord`,
  each with `id`, `version` (the database change marker), `published`, `voided`. `resultState()` →
  draft / published / voided. Only published, non-voided, **valid** records count.
- **Validation** (active records only; voided records are final and skipped):
  `validateEventResults(trophy, …)` — live event of that trophy (A-9; `unknown-event`,
  `wrong-trophy`), position 1 / 2, known department, one entry per department per event
  (`duplicate-department`); unlimited sharing of a position; joint 1st + separate 2nd valid.
  `validateDancePlacings` — positions 1–4, one department per position and one position per
  department. `validateDancePoints` — 0–100 whole, one entry per department (A-6).
  `validateWinnerOnlyResults` — one winner per trophy, `joint-winner` rejected (A-7).
  Conflicting rows are all flagged and all excluded from totals (deterministic; the database
  constraints will prevent them anyway).
- **Scoring:** `eventTrophyTotals` / `eventTrophyStandings` (all 14 departments, 20 / 10 per
  holder), `rankDepartments` (competition ranking, A-1 numbering still PROPOSED),
  `dancePointsTotals` / `danceStandings`, `publishedDancePlacings`, `winnerOnlyWinner`.
- **Trophy outcome** (`TrophyOutcome`): `no-result | winner | tie-pending | resolved-single |
resolved-joint`, with `staleResolutionId` naming a resolution that no longer applies (review
  required). `eventTrophyOutcome(trophy, records, resolution?)` and
  `danceTrophyOutcome(pointsEnabled, placings, points, resolution?)`. R1's `jointWinners()` is
  **removed**: a tied first place is `tie-pending`, never automatic joint winners.
  `validateTieResolution(outcome, { departmentIds, reason })` — tie required, one or several tied
  departments, no repeats, reason mandatory (≤ 500).
- **Dance holder (U-11):** Points OFF → published Winner (resolutions not used). Points ON →
  highest published points among departments **with** a published entry; tie → `tie-pending`.
- **Fingerprint (U-23):** `canonicalResultSet(trophy, set)` + async `resultSetFingerprint` (SHA-256
  via Web Crypto, available in Node and Workers). Includes every relevant record in any state with
  its content fields **and** version; event trophies include only their own events; Dance includes
  placings and points. A resolution applies only if its stored fingerprint equals the current one.
- **Settings:** `RESULTS_SETTINGS_DEFAULTS` all OFF (A-5); four independent switches;
  `publicDanceView` hides Dance when visibility is OFF without changing any calculation.
- **A-3 (CONFIRMED 2026-12-14, implemented):** with Dance points ON, if the highest published
  points are **0**, the outcome is `no-result` — no winner, no tie, no first-place card; a stored
  decision on such a result set is reported as stale. Event trophies are unaffected (any counting
  result is ≥ 10 points).
- **Left for later phases:** row ↔ record mapping from the database (R2-3; domain `version` =
  database `revision`), server-side persistence calls (R2-3), public column selection (R2-3).

## B. Security and server layer

- New module `src/lib/cms/results.ts` (+ `results-form.ts` for input parsing), following
  `leaderboard.ts` / `certificates.ts`: every admin function starts with `await requireAdmin()` and
  uses the session's `sub` as `changed_by` / `resolved_by`; writes use `cmsAdminClient()` (service
  role) only.
- **Grants:** implemented in the migration (A.5) and verified offline by
  `tests/unit/results-trophies-schema.test.ts`. A live read-only permission check (like
  `tests/supabase/helpers/catalog-sql.ts`, which is specific to `cms_rate_limits`) is still to be
  added for use after Gate M2.
- **Writes:** plain version-checked updates for create / edit / publish / unpublish / void (the
  database guard enforces the lifecycle); `cms_record_tie_resolution()` for tie resolutions (the
  only accepted path); the server marks a stale resolution with `stale_at` when it detects a
  fingerprint mismatch.
- **R2-3 requirements from the migration audit** (each with a test):
  1. Send `changed_by` (session `sub`) on every insert **and** update of a result or settings row.
  2. Call `validateEventResults()` before every event-result write; removed / unknown events (A-9)
     are rejected by the application only — the database accepts any `events_content` slug.
  3. Map SQLSTATE 23505 on `trophy_tie_resolutions_one_current` to a version conflict.
  4. Map `revision` → domain `version`; coerce `dance_points.points` (numeric) to a number.
  5. Never insert into `results_history` (it is refused); history comes only from triggers.
  6. **Tie resolutions — server-side trust (audit review, Medium 2):** never accept
     `result_set_fingerprint` or the tied snapshot from request input. Re-read the trophy's
     records (and the Dance points switch) from the database in the request, then call
     `prepareTieResolution()` (`src/lib/tie-resolution.ts`, implemented and unit-tested; pure). It
     rebuilds the snapshot and fingerprint from that fresh read, rejects stale data (the form's
     seen fingerprint ≠ the fresh one; compared, never stored), runs `validateTieResolution()`
     against the freshly computed outcome (non-tied → `no-tie`), takes `resolved_by` from the
     session, and passes the admin's expected-current id through. Only its `args` go to
     `cms_record_tie_resolution`, which repeats the expected-current check in the database
     (`cms_version_conflict`). R2-3 server tests must cover a tampered snapshot / fingerprint in the
     request, a non-tied outcome, stale data and a version conflict.
  7. **Tie resolutions — public reads (audit review, Medium 1):** every public tie-resolution read
     filters `superseded_at is null and is_published = true`, and the server applies the row only
     through `publicResolution()` (`src/lib/tie-resolution.ts`), which also requires the stored
     fingerprint to equal the **freshly computed** fingerprint of the current result set (else the
     tie shows as pending). The database additionally unpublishes a decision when it is superseded
     and refuses to republish it.
- **Public reads:** service role on the server, explicit column lists, one loader per surface:
  - `loadPublicLeaderboardResults()` (only while "Public leaderboard" is ON) and
    `loadHomepageResults()` (only while "Homepage section" is ON) read the settings row first and
    return `null` without reading any result row while their switch is OFF. Dance inside them
    follows Dance Results Visibility and Dance Points System independently (U-19).
  - `loadPublicEventWinners()` (event-detail block, U-18, no switch) reads only
    `event_slug, position, department_id` with `is_published = true and voided_at is null`.
  - To verify tie decisions, the two gated loaders read the **fingerprint columns** of all event and
    Dance rows (id, revision, event, position, department, publish / void state), drafts and voided
    rows included; these stay on the server and never reach a response. Winner-only rows are read
    published and active only.
  - Never selected publicly: `admin_note`, evidence columns, `changed_by`, `void_reason`,
    `published_at`, `stale_at`, history, decision reasons (U-24 OPEN), unpublished or superseded
    decisions. Never returned publicly: record ids, versions, decision ids, fingerprints, settings.
    A decision whose fingerprint does not match the current result set is not applied.
- **Operations:** create, edit, publish, unpublish, void — each per result (U-6). No "publish all"
  that silently publishes others. Every result operation is a version-checked UPDATE
  (`eq("id") eq("revision")`); void is such an UPDATE that the database guard turns into a final
  void (no plpgsql function). Tie decisions are recorded by the plpgsql function
  `cms_record_tie_resolution`, which locks, checks the expected current decision and raises
  `cms_version_conflict`. An edit never changes publication and never changes an event result's
  event; a correction is void + new record.
- **Cache:** new `RESULTS_TAG = "cms:results"` in `src/lib/cms/schema.ts`; `expireResults()` in
  `revalidate.ts` (after `requireAdmin()`), called by every results Server Action. Readers: homepage
  section, `/leaderboard`, event-detail winners block, footer link.
- **Missing tables:** like the existing features, code tolerates a missing table (PGRST205) and
  shows nothing publicly; the admin page asks for the migration.

### B.2 R2-3 implementation (done; local only)

- **Files:**
  - `src/lib/cms/results.ts`: server-only service.
  - `src/lib/cms/results-form.ts`: pure parsing.
  - `src/app/admin/results/actions.ts`: Server Actions; no page yet.
  - `CMS_TABLES` entries and `RESULTS_TAG` in `schema.ts`; `expireResults()` in `revalidate.ts`.
- **How each requirement is met:**
  1. **`changed_by`:** `actorOf(requireAdmin())`. A missing or malformed `sub` writes nothing. Client
     values are ignored.
  2. **Event validity:** `validateEventResults()` runs on the affected record and its active siblings
     (fresh read) on create, edit, publish, unpublish and void. For the two **retirement**
     operations (unpublish, void) only the `unknown-event` problem is skipped, see below.
  3. **23505:** only on `trophy_tie_resolutions_one_current` does it map to "conflict"; other unique
     violations are reported as failures.
  4. **Version and points:** version = `revision`, and every result update is
     `… eq("id") eq("revision")`. Points go through `parseDancePoints()` on input and
     `toDancePoints()` on read.
  5. **History:** the service never writes `results_history`; it reads it in
     `listResultsHistoryForAdmin()`.
  6. **Tie decisions:** `recordTieResolution()` re-reads, calls `prepareTieResolution()`, then the
     RPC.
  7. **Public decisions:** `buildPublicModel()` applies decisions only through `publicResolution()`;
     the public outcome (`toPublicOutcome()`) carries no decision ids.
- **Choices recorded here (owner may revisit):**
  - **Version source:**
    - Result rows use `revision` as the optimistic version (req. 4), not `updated_at`.
    - The settings row (no `revision` column) and tie decisions keep `updated_at`.
  - **Void path:** void is a version-checked UPDATE that the database guard turns into a void.
  - **Removed or unknown events (audit fix, approved):** create, edit and publish stay refused.
    Unpublish and void (retirement) skip only the `unknown-event` check, so a result whose event was
    later removed can still be taken down; session, revision check, voided-is-final, mandatory void
    reason and database history all still apply.
  - **Event is fixed:** `saveEventResult()` refuses any change of `event_slug`.
  - **Publication on edit (U-25, 2026-12-13):** an edit of a **published event result** that
    changes `department_id` or `position` also writes `is_published = false` in the **same**
    version-checked UPDATE (`eq id`, `eq revision`); the database guard clears `published_at`. A
    note / evidence-only edit keeps it published; a draft stays a draft; the client's `status` is
    ignored on edit. A version conflict changes nothing. History describes the row as "Edited: … —
    unpublished by the edit"; tie staleness and `expireResults()` run as for any change.
  - **Publication on edit (U-26, 2026-12-13):** the same mechanism (`KindSpec.unpublishOnEdit`,
    same single UPDATE in `saveResult`) for the other three kinds. Material fields: **Dance
    placing** — `department_id` or `position`; **Dance points** — `department_id` or `points`;
    **winner-only** — `department_id` (and `trophy`, which the form fixes anyway). Notes /
    evidence-only edits keep publication; drafts stay drafts; conflicts change nothing. Dance edits
    make a current Dance tie decision stale (placings and points are in the Dance fingerprint);
    winner-only tables are in no fingerprint, so winner-only edits never stale a decision. Note:
    because every edit changes `revision`, which is part of the fingerprint (U-23), a notes-only
    Dance edit also stales a current Dance decision, while keeping the record published.
  - **Visibility switches:** enforced in the loaders (data not loaded), not only in the pages. Admin
    reads ignore every switch.
  - **Notes:** `cleanNote()` keeps line breaks (CRLF → LF, at most one blank line).
  - **Logging:** 23514 / 23502 are logged server-side with the constraint / column name only.
  - **Public fingerprint read:** the gated public loaders read the fingerprint columns of **all** event and
    Dance rows (id, revision, event, position, department, publish / void state), drafts included,
    so it can verify decisions (req. 7). They stay on the server and are never returned. Notes,
    evidence, reasons, `changed_by` and history are never read publicly.
  - **Staleness marking:** after every successful write, `stale_at` is set once on current decisions
    whose fingerprint no longer matches. This is best effort; staleness is always re-derived.
  - **Publishing a decision later:** `setTieResolutionPublished()` refuses to publish a stale decision.
- **Limitations:**
  - No real PostgREST and no real concurrency in the tests. The race for the first decision is
    simulated by injecting the database's 23505 error.
  - The fresh read and `cms_record_tie_resolution` are not one transaction. A change in between makes
    the new decision stale at once, and it is then flagged and not applied.

### B.1 Release blocker: Cloudflare revalidation / cross-request promise error

The earlier audit observed `/team` returning **500** on Cloudflare Workers after tag invalidation,
with a Workers cross-request promise error. The repository also has **no OpenNext incremental cache
or tag cache** configured (§0). Results depend on invalidation (publish → public update), so this
must be investigated and fixed with evidence **before** any release that relies on results cache
invalidation. Plan (investigation only; no change made now):

1. Reproduce on a non-production Worker (preview / local `wrangler dev` with the OpenNext build),
   never by editing production: save a Team change → `updateTag(TEAM_TAG)` → request `/team`.
2. Capture the exact Workers error and stack (`wrangler tail` on the non-production Worker).
3. Check for request-scoped I/O objects reused across requests: module-level promises / clients,
   `React.cache` misuse outside a request, the Supabase client's `fetch` wrapper, and how OpenNext
   handles `updateTag` without a configured tag cache.
4. Check the OpenNext Cloudflare documentation for the supported caching setup (incremental cache,
   tag cache, queue) for this version (`@opennextjs/cloudflare` 1.20.20) and whether `updateTag` /
   on-demand revalidation is supported without it. Read `node_modules/next/dist/docs/` for
   `updateTag` semantics in this Next.js version.
5. Fix in the smallest verified way; any new Cloudflare binding (R2 / D1 / Durable Objects) is an
   infrastructure change requiring separate owner approval.
6. Verify: repeated publish → refresh cycles on the non-production Worker, across `/team`, the
   homepage, `/leaderboard` and an event page; no 500s; fresh data after each change.

## C. Admin experience (`/admin/results`)

- One results screen with **six separate sections/tabs**, one per trophy — never a combined view.
- **Event trophies (3 tabs):** event list from the inventory for that vertical; per event, rows of
  position (1st / 2nd) + department. "Add another department to this position" for joint placements
  with **no fixed limit**; a separate 2nd can be added alongside a joint 1st (U-17). Validation shows
  "This department already has a position in this event" inline (U-2), backed by the database.
- **Every result row** shows its state — Draft, Published or **Voided** (visually distinct, e.g. a
  struck-through row with the void reason). Actions: Edit, Publish, Unpublish, Void. Void needs a
  **mandatory reason** and a confirmation stating it **cannot be undone**; a voided row has no
  actions except "Enter a corrected result" (creates a new record) (U-22). No Delete button (U-20).
  Version conflict message: "Someone changed this result — reload".
- Optional evidence fields (kind, reference, date) on each result, clearly marked optional; never
  required to publish (U-13).
- Preview board per trophy: all 14 departments, "public now" vs "including drafts", the trophy
  outcome, tied ranks for 2nd / 3rd shown as shared (U-16), and a **first-place tie banner**.
- **Tie resolution (U-5, U-14, U-15):** offered only when the published first place is tied (A-3:
  not at 0). Form: choose **one** department (single winner) **or several** (joint award) from the
  tied set; mandatory reason; confirm dialog restating the tied departments and totals. The record
  shows "Resolved by the shared admin account" with the timestamp — never a personal name. A
  **stale** resolution is flagged "Results changed since this decision — review required"; recording
  a new resolution supersedes it, and the old one stays visible in history.
- **Dance tab:** four position slots (Winner, Runner-up, 2nd Runner-up, 3rd Runner-up); one
  department per slot and one slot per department (U-10); each slot can be empty, draft, published
  or voided independently (U-4). Separate panel: Dance Points System switch and per-department
  points (0–100 whole) with per-row publishing. Separate Dance Results Visibility switch. An info
  line states the current Dance trophy basis: "Winner position" (points OFF) or "highest points"
  (points ON) (U-11).
- **Marchpast / Best Ambience Decoration tabs:** one department picker + Draft / Published / Void.
  No points field.
- **Settings panel:** homepage section, public leaderboard, Dance Results Visibility and Dance
  Points System switches, each with a plain-language explanation of what it does and does not
  affect (C-11, U-19).
- **History view:** read-only list from `results_history` and tie resolutions, filtered by trophy /
  event, showing the shared account identifier and timestamps.
- Legacy `/admin/leaderboard` stays untouched until the replacement is verified (U-7).

### C.1 R2-5 implementation (done; local only)

- **Files:** `src/app/admin/results/page.tsx` and `loading.tsx`;
  `src/components/admin/results-manager.tsx` (tabs and panels) and `results-ui.tsx` (shared
  pieces); `src/lib/cms/results-admin-view.ts` (server-side view model); `src/types/admin-results.ts`.
  The dashboard links to "Results & Trophies".
- **Tabs (URL `?tab=`):** the six trophies, Visibility, History, and "Removed events" (listed
  only while such results exist). A tab is marked "needs decision" **only** while its first place
  is tied and undecided (`tie-pending`). A stale decision with no tie left is shown as a neutral
  "Out of date … no decision is needed now" note; it stays in the history and can be unpublished.
- **Calculation:** standings, ranks and holders come from `listResultsForAdmin()` and the R2-1
  functions, run on the server. The "If drafts were published" column counts every active draft as
  published; voided records never count. The browser calculates nothing.
- **Changes:** only through the R2-3 Server Actions, with the record `revision` (results) or
  `updated_at` (settings, decisions) as the version. A conflict shows "Changed elsewhere… Nothing
  was saved." with a reload button.
- **As specified in §C:** per-result publish / unpublish; an edit never changes the event and
  follows U-25 / U-26 (the edit form of every published record says which fields unpublish it); void needs a reason (checked
  before the "cannot be undone" confirmation); voided rows have no actions except "Enter corrected
  result", which opens the add form with the event and position prefilled and creates a **new**
  record; removed-event results are listed once, on their own tab, with unpublish / void only. The tie form
  offers only the tied departments, needs a reason, confirms the tied totals and sends the server's
  fingerprint and the current decision id.
- **Stable rows:** rows are keyed by record id, so after a change and the refresh the row keeps
  its message, its open panels and the focused control; only the row's history widget reloads.
- **History:** read only on the History tab, through `listResultsHistoryForAdmin()`, described in
  plain language, "by" = the shared account. Filters: trophy / area (six trophies, visibility
  settings, removed events) and event, as a GET form, so `?tab=history&area=…&event=…` stays in
  the URL. Unknown values are ignored. Filtering happens on the server (only the needed history
  tables are read, up to 500 rows each, then matched); no internal fields reach the browser. Empty
  states: "No changes yet." / "No changes match these filters."
- **Row history (on demand):** opening a row's "History" calls `loadResultHistoryAction(kind, id)`
  (admin only, fixed table per kind, UUID checked), which reads that record's full history (up to
  500 entries) through the same safe service.
- **Labels and points** come from `src/lib/trophies.ts`; form field names and pre-confirm checks
  from `src/lib/results-admin-forms.ts`, shared with the tests.
- **Limitations:**
  - The History tab lists at most the latest 500 changes per history table read; a note says when
    the list is cut.
  - Confirm dialogs use `window.confirm`.
  - Department choices are not pre-filtered; the server refuses invalid combinations and explains.
  - No DOM test environment: tests render the page on the server after calling the real Server
    Actions (PGlite), so clicks, focus moves and dialogs are not exercised; they need a manual
    browser check.

## D. Public experience

- **`/leaderboard`** (gated by `public_leaderboard_visible`): replaced by trophy-based results after
  R2 is verified. Separate boards for Technomedh, Cultural Events, Cultural Dance and Sports. Each
  board: prominent first-place card, medium cards for the next two places, compact rows for the
  rest; **all 14 departments** including 0 (C-6). Equal totals share a rank (U-16; numbering
  convention A-1 PROPOSED). Tied 2nd / 3rd are shown as tied, with no resolution. While first place
  is tied and unresolved — or its resolution is stale — the first-place card shows "Result awaiting
  confirmation" with the tied departments; no final trophy holder (U-5, U-15). A valid published
  joint award is shown as joint holders (wording U-24 OPEN). Before any points: no first-place card
  (A-3).
- **Dance board:** published, active placings by position — independent of points (C-9); points
  board only while the Points System is ON; Dance trophy holder per U-11. Nothing Dance-related is
  shown anywhere public while Dance Results Visibility is OFF, **including the homepage section**
  (U-19); stored results stay untouched.
- **Marchpast / Best Ambience Decoration:** the winning department only, or "Result not announced".
- **Homepage section** (gated by `homepage_section_visible` only; independent of the leaderboard
  switch): "Results & Trophy Winners", inserted **immediately above** `VenueMap` in
  `src/app/page.tsx`; VenueMap unchanged. Shows each trophy's outcome card (holder / awaiting
  confirmation / not announced); Dance card omitted while Dance visibility is OFF. Links to
  `/leaderboard` only while the leaderboard is visible. Layout follows existing section patterns and
  design tokens (`accent.*`); no new visual style.
- **Event-detail winners block:** one shared component in the reusable event-detail page, reading
  the same `event_results` source as the leaderboard (U-9, U-18). Shows only **individually
  published, active** results — 1st holders (any number) and 2nd holders; hidden when nothing is
  published. Not affected by the leaderboard or homepage switches (U-18).
- Public pages only **read**; no setting or view changes any stored result (C-11).
- Trophy labels are working labels until U-12 is decided; never presented as official names.
- No invented content: no placeholder winners, no sample departments; empty states say "Results not
  announced yet".

### D.1 R2-6 implementation (done; local only, 2026-12-14)

Owner decisions applied: `/leaderboard` is canonical, no `/results` (U-27); homepage section
immediately above VenueMap (U-28) as compact trophy cards with "View Full Results" (U-29);
event-winners block immediately below the event-detail tabs (U-30); A-3 confirmed.

- **Shared components** (`src/components/sections/results/`): `TrophyOutcome`, `StandingsTable`,
  `TrophyBoard`, `DanceResults`, `WinnerOnlyCard`, `EventWinners`, `CompactTrophyCard`,
  `TROPHY_ACCENT` (accent contexts via `data-vertical`, no hard-coded colours). Copy in
  `resultsCopy` (`src/lib/display.ts`); unresolved wording only in `pendingOwnerWording`.
- **`/leaderboard`** (`src/app/leaderboard/page.tsx`): `loadPublicLeaderboardResults()`; boards in
  `TROPHIES` order, then the winner-only cards. States: switch OFF / not set up → existing notice;
  nothing published → existing empty state; read error → error notice; loading → unchanged
  `loading.tsx`. "Results last updated" removed. Metadata and canonical URL unchanged.
  `/admin/leaderboard` unchanged.
- **Footer** (`site-footer.tsx`): `resultsLeaderboardVisible()` (never throws; unknown = hidden).
- **Homepage** (`src/components/home/home-results.tsx`, inserted in `src/app/page.tsx` before the
  VenueMap section): `loadHomepageResults()`; nothing rendered unless that returns data; Dance card
  omitted while Dance visibility is OFF; link shown only when `resultsLeaderboardVisible()`; a read
  error leaves the section out. VenueMap untouched.
- **Event detail**: `src/app/events/[slug]/page.tsx` calls `loadPublicEventWinners()` (a read error
  hides the block only); `EventDetail` takes an optional `winners` prop and renders `EventWinners`
  after `<Tabs>` inside the "Event information" section. Tabs unchanged.
- **Cache tags (Phase 2.1 hardening):** `cms:results-settings` (`RESULTS_SETTINGS_TAG`) holds
  only the four switches; `cms:results` (`RESULTS_TAG`) holds the public result data. Readers:
  `resultsLeaderboardVisible()` (footer, root layout → every page) → settings tag only;
  `loadPublicLeaderboardResults()` / `loadHomepageResults()` → settings tag for the switch read,
  then data tag for the rows (rows are read only while the surface is ON);
  `loadPublicEventWinners()` → data tag only. Invalidation: every result write (create, edit,
  publish / unpublish, void, tie decision, tie publish) → `expireResults()` → data tag only, so the
  root layout is no longer expired by result writes; a switch change → `expireResultsSettings()` →
  **both** tags (a switch change can mark tie decisions stale and changes the public Dance model).
  Admin reads use the uncached admin client.
- **Test limitations:** the event-page integration tests mock `loadEvent` (event content) because
  the PGlite test adapter does not support its `select("*")`; the winners still come from the real
  `loadPublicEventWinners()` and the PGlite database. Next.js fetch caching / tag invalidation is
  not executed in tests (only which tags are used and expired is asserted). The isolated scratch
  build ran in repository mode with no database environment, so it verifies compilation and
  prerendering only — **not** database-backed build-time reads. None of this is production
  verification.
- **Local-memory mode:** by default the public loaders return `null` in repository /
  local-memory mode, so the public site reads the repository and never the in-memory admin
  database.
- **Local Results preview (development only, explicit opt-in; added 2026-12-14 on owner request):**
  `localResultsPreviewEnabled()` in `src/lib/cms/config.ts` is true only when
  `NODE_ENV === "development"`, not a production build, `LOCAL_RESULTS_PREVIEW === "true"`
  (exact), not on Cloudflare Workers, and `CMS_CONTENT_SOURCE=local-memory`. Then the four public
  Results functions (`loadPublicLeaderboardResults`, `loadHomepageResults`,
  `resultsLeaderboardVisible`, `loadPublicEventWinners`) skip their repository-mode early return
  and read, through the unchanged `cmsPublicReadClient()` local-memory branch, the same in-process
  PGlite database that `/admin/results` writes to. Same loaders, calculations, public DTOs and
  filters; no new endpoint, no second database, nothing persisted. The loaders also test
  `process.env.NODE_ENV` literally, so production builds compile the preview branch away.
  Activation (PowerShell, from the repository folder; data is lost when the server stops):

  ```powershell
  $env:CMS_CONTENT_SOURCE = "local-memory"; $env:LOCAL_RESULTS_PREVIEW = "true"; npm run dev
  ```

  The flag must never be added to `.env*` files that are deployed, Cloudflare variables or any
  production configuration (it would have no effect there, but it does not belong there). Tests:
  `tests/unit/results-local-preview.test.tsx`.

## E. Migration and verification strategy

Nothing in this section is executed now.

### E.1 Two separate migration tracks (U-7, U-21)

Because `supabase db push` applies every pending file in timestamp order, and old files may not be
edited, renamed, deleted or repaired (U-7), the work is split into two tracks with their own
approvals. The Results migration is never pushed together with the pending batch.

**Track M1 — existing pending migrations (`20261213` … `20261217`)**

1. Review each pending file as it is in the repository (no edits): `20261213_cms_leaderboard`,
   `20261214_cms_help_desk`, `20261215_cms_feedback`, `20261216_cms_certificates`,
   `20261217_cms_lost_found`. Note for `20261213`: it creates the legacy leaderboard tables with the
   public page OFF; it is applied only because ordering requires it, and its later retirement is a
   new reviewed migration.
2. Test the **exact sequence** (all applied migrations + the five pending, in order) on PGlite
   (existing schema tests) **and** on a disposable Supabase database (runbook §9) — never
   production.
3. Production backup (runbook §5).
4. `supabase db push --dry-run` from a checkout that does **not** contain the Results migration
   file; the dry-run list must show exactly these five files.
5. **Approval checkpoint M1** → apply. Verify `supabase migration list` and the permission checks.

**Track M2 — Results migration** (only after M1 is applied and verified)

1. Owner review of the Results migration SQL (**pending**).
2. PGlite schema test (`tests/unit/results-trophies-schema.test.ts`) — **done** (in-memory only):
   constraints, partial unique indexes, FKs, triggers, seed re-run, grants, RLS, role behaviour.
3. Disposable-database run of the full sequence including the Results migration — **not done**
   (needs a disposable Supabase project; runbook §9; never production). Verifies Supabase-specific
   behaviour PGlite cannot. Each item below must pass and be recorded:
   - [ ] **Full sequence:** all applied migrations, then the five M1 files, then the Results
         migration, in that order, applied by the real migration owner (`postgres`, not a
         superuser) — no errors.
   - [ ] **Constraint trigger and deferred FK under the real owner:** `pg_trigger` lists
         `trophy_tie_resolutions_supersession` as a deferrable, initially deferred constraint
         trigger; the self FK is deferrable.
   - [ ] **Marker under the real `service_role`:** `select set_config('cms.tie_resolution_write',
 gen_random_uuid()::text, true)` and `current_setting('cms.tie_resolution_write', true)` work
         as `service_role`; `cms_record_tie_resolution` succeeds via PostgREST RPC with the service
         key; a direct INSERT / supersession via PostgREST is refused
         (`results_resolution_direct_write`).
   - [ ] **Two-session concurrency** (two `psql` sessions as `service_role`): (a) both `begin;` and
         call the function with `expected_current = null` for the same trophy; commit the first;
         the second fails with **23505** on `trophy_tie_resolutions_one_current`; (b) with a current
         decision X, both call with `expected_current = X`; the second fails with
         `cms_version_conflict` after the first commits. Exactly one current decision remains; the
         superseded one is unpublished.
   - [ ] **History direct-insert refusal through PostgREST:** `POST /rest/v1/results_history` with
         the service key fails with `results_history_direct_insert`; an audited write via PostgREST
         still creates a history row; PATCH / DELETE on `results_history` are refused.
   - [ ] **Roles and exposure:** real default privileges / `bypassrls`; anon and authenticated
         keys see none of the eight tables or the function through PostgREST and pg_graphql.
4. Production backup; **read-only pre-checks** (separate approval): the 39 live `events_content`
   slugs, and that **no `public.departments` table** (or any other of the eight table / eight
   function names) already exists — `select to_regclass('public.departments')` must be null.
5. `supabase db push --dry-run`: must list **only** the Results migration.
6. **Approval checkpoint M2** → apply. Verify migration list and permissions.

### E.2 Code verification (before any production checkpoint)

1. **Scoring tests** for every confirmed rule: joint event 1st with a separate 2nd and full points
   for each holder; unlimited sharing; same department twice rejected; Dance one-per-position and
   one-per-department; Dance 0–100 whole; partial Dance; Dance holder with points OFF and ON; Dance
   points tie → pending; per-result publishing; voided excluded; first-place tie → pending; single
   and joint resolutions; superseding; 2nd / 3rd ties shown tied; winner-only never in points.
   **Staleness (U-23):** separate tests that creating, editing, publishing, unpublishing and voiding
   a relevant result each make a resolution stale — including a case where totals stay identical —
   and that a change to another trophy's results does not. **Void (U-22):** void without reason
   rejected; voided row cannot be edited, republished or un-voided (database trigger test).
2. **Public exposure tests:** loaders select only public columns and only published, active rows;
   no `admin_note`, evidence, `changed_by`, void data, history, drafts or reasons.
3. **Visibility tests:** each of the four switches alone; Dance visibility OFF hides Dance on the
   homepage; event pages follow per-result publishing only.
4. **Cache:** B.1 investigation and fix, verified on a non-production Worker.
5. **Local end-to-end:** local / disposable database only; browser QA of admin and public flows
   with clearly marked test data that never reaches production.

### E.3 Approval gates (each separate and explicit)

| Gate   | What                                                                 |
| ------ | -------------------------------------------------------------------- |
| M1     | Apply the reviewed pending migration batch (`20261213` … `20261217`) |
| M2     | Apply the Results migration                                          |
| Infra  | Any new Cloudflare binding needed by B.1                             |
| Deploy | Push to `release/feature-programme` (triggers a production build)    |

The deployed code must tolerate the Results tables being absent, so a deploy before M2 shows nothing
new publicly.

## F. Phased R2 sequence

| Phase | Scope                                                                                          | Gate                                      |
| ----- | ---------------------------------------------------------------------------------------------- | ----------------------------------------- |
| R2-0  | Remaining owner input: A-1, A-2, U-12, U-24, public wording of U-5 / U-15 (A-3 confirmed)      | Owner answers                             |
| R2-1  | Pure logic update (A.7) + tests — **done**                                                     | lint / test / build passed                |
| R2-2  | Results migration + PGlite schema/permission tests — **written, not applied**                  | Owner review of SQL                       |
| R2-3  | Server layer: `results.ts`, form parsing, `RESULTS_TAG`, Server Actions + tests — **done**     | lint / test / build                       |
| R2-4  | B.1 Cloudflare revalidation investigation and verified fix (non-production)                    | Evidence of fix; Infra gate if needed     |
| R2-5  | Admin UI `/admin/results` — **done**                                                           | Local QA                                  |
| R2-6  | Public UI: `/leaderboard` replacement, homepage section, event-detail block — **done (local)** | Owner review; local QA                    |
| R2-7  | Track M1: review + disposable test + backup + dry-run + apply pending batch                    | **Gate M1**                               |
| R2-8  | Track M2: backup + slug check + dry-run + apply Results migration                              | **Gate M2**                               |
| R2-9  | Deploy                                                                                         | **Gate Deploy**                           |
| Later | Retire legacy leaderboard code / tables                                                        | After R2 verified; new reviewed migration |

Track M1 can run earlier than shown (it is independent of R2 code), but always on its own gate.

## G. Risks and dependencies

- **Revalidation on Workers (B.1)** — without a working invalidation path, published results may not
  appear (or pages may 500). Highest release risk.
- **Migration ordering** — the Results migration depends on Track M1 being applied first; an
  unreviewed `db push` from a checkout containing both would apply everything at once, which U-7 /
  U-21 forbid. Mitigation: dry-run list must match the expected files exactly at each gate.
- **Legacy tables in production** — applying `20261213` (M1) creates unused legacy leaderboard
  tables until the cleanup phase; its public page stays OFF.
- **`events_content` completeness** — inserts fail for any live slug missing in production.
- **Shared admin login** — the audit records the shared account, never an individual (U-14).
- **Two leaderboard systems in parallel** until cleanup — switched in R2-6: `/leaderboard` and the
  footer link now use only the Results system; the legacy tables and `/admin/leaderboard` remain
  until the cleanup phase.
- **Open items** A-1, A-2, U-12, U-24 and the public wording of U-5 / U-15 affect only public
  copy and display; they can change without schema or logic changes (A-3 is confirmed, A.7).
- **Server code before the migration** — R2-3 can be built against the planned schema and tested
  with mocks / PGlite, but must be re-checked against the migration once written.
- **Locked UI** — homepage and event-detail additions must follow existing patterns; no redesign.
- Unrelated known production issues (Build variables for `/_next/image`, `sharp` uploads on
  Workers) do not block R2 logic but affect the same release.
