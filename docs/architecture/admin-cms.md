# Admin CMS — Architecture (Phase 10)

Owner decision (Phase 10): festival content must be editable through a protected admin panel,
without editing the repository. **Content** becomes admin-editable; **design** (layout, tokens,
typography, motion, navigation, components) stays developer-controlled. The CMS is purpose-built for
ASHWAMEDH — not a general page builder: no arbitrary HTML, CSS or scripts.

Status: **10.0 architecture**, **10.1 authentication**, **10.2 database + storage** and **10.3 event
editor** are done. Event content is editable at `/admin/events`; the public site shows it when it reads
from the database (`CMS_CONTENT_SOURCE=database`, below).

## 10.0 — Findings (baseline 5314e95)

| #   | Question                   | Finding                                                                                                                                                                                                                                                                                           |
| --- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | Source of truth today      | TypeScript modules: `src/data/events/inventory.ts` (40 frozen identities), `details.ts` (official details by slug — empty), `src/data/festival.ts` / `site.ts` / `verticals.ts` (festival-level). All public pages are prerendered at build time (55 pages).                                      |
| B   | Static data                | Everything. No database, no runtime data source, no file uploads, no API routes.                                                                                                                                                                                                                  |
| C   | Stable types               | `EventIdentity`, `EventDetailsInput`, `EventRecord`, `ContentSource`, `Coordinator`, `Participation`, `RegistrationStatus` (`src/types/festival.ts`). Validation: `buildEvent()` (source, D7 link rules, open ⇒ valid link), `safe-url.ts`, `media.ts`, `contact.ts`.                             |
| D   | Becomes CMS content        | Every `EventDetailsInput` field (description, rules, eligibility, participation, team size, fee, date, time, venue, coordinators, image, guidelines PDF, registration link / status / deadline, source); schedule; Cultural Night dates; contact; social links; vertical taglines; gallery; team. |
| E   | Stays developer-controlled | Event identity (slug, name, vertical, department, order, legacy slugs), the four Cultural Night "What's On" items, navigation, all design and motion, validation rules, placeholder wording (`src/lib/display.ts`).                                                                               |
| F   | Migrating the 40 events    | Identity stays in `inventory.ts` (frozen, snapshot-tested). The database stores **details only, keyed by slug** — never a second copy of identity, so the CMS cannot rename or add events. The seed upserts by slug: re-running it changes nothing.                                               |
| G   | Provenance                 | `ContentSource` (`kind`, `reference`, `date`) stays required on every saved details entry; the admin form requires it.                                                                                                                                                                            |
| H   | TBA / Coming Soon          | Columns are nullable; blank input is saved as `null`; the display layer is unchanged, so `null` still renders as TBA / Coming Soon. The CMS never stores placeholder text.                                                                                                                        |
| I   | Files                      | Object storage, metadata in the database. Guidelines PDFs: `application/pdf`, checked by content (`%PDF-`), size-limited. Images: JPEG / PNG / WebP, sniffed and size-limited. Server-generated object names; no user-supplied paths or extensions.                                               |
| J   | Authentication             | 10.1: one administrator configured by environment variables, scrypt-hashed password, signed `httpOnly` session cookie. Later (with the database): optional named accounts and roles, server-side session revocation, audit log.                                                                   |
| K   | Route protection           | `src/proxy.ts` (admin routes, optimistic redirect; since 10.3 also the event-page slug guard) + `requireAdmin()` in every admin page and Server Action (the real check).                                                                                                                          |
| L   | Public consumption         | Pages keep calling the same data functions (`events`, `getEventBySlug`, …). Their implementation reads saved details and passes them through the same `buildEvent()` validation. Pages stay statically rendered and are revalidated on save, so the public site stays as fast as today.           |
| M   | Deployment                 | Admin routes need a Node.js server (Vercel or `next start`); the public pages remain static. A pure static export is no longer possible once the admin exists.                                                                                                                                    |
| N   | Backup / rollback          | Database point-in-time recovery from the provider, plus a revisions table (previous version of every saved entry) for one-click rollback. Files are never overwritten — a replaced PDF gets a new object; the old one is kept until cleaned up.                                                   |
| O   | Secrets / configuration    | See [Environment](#environment). None is exposed to the browser (no `NEXT_PUBLIC_` prefix).                                                                                                                                                                                                       |

Also found: `culturalNight.registrationLink` in `src/data/festival.ts` is unused and unvalidated. It
will not be carried into the CMS schema (Cultural Night has no registration — OD-14, D7-7). Removed in 10.2.

## Selected architecture

```
Admin (browser) ──► /admin/* (proxy: optimistic check) ──► Server Actions (requireAdmin + validation)
                                                                │
                                                     database (content) + object storage (files)
                                                                │  on save: revalidate affected pages
Public visitor ──► static pages ◄── data layer ── buildEvent() / display.ts (unchanged contracts)
```

- **Why:** smallest design that meets the requirement (edit without the repository) while keeping the
  site static and every Phase 6–7 rule enforced on the server.
- **Database and storage provider:** Supabase PostgreSQL + Supabase Storage (owner decision, 10.2).
- Guidelines PDF links keep the D7-8 rule; uploaded files will be served from the storage host, which
  the PDF/image validators will allow explicitly.

## 10.1 — Authentication (implemented)

| Part        | Implementation                                                                                                                                                                                                                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routes      | `/admin/login` (sign-in form, works without JavaScript), `/admin` (dashboard; lists the planned sections, none editable yet). Both `noindex`, `no-store`, outside the public header/footer (`PublicChrome`).                                                                                                          |
| Credentials | `ADMIN_USERNAME` + `ADMIN_PASSWORD_HASH` (scrypt N=32768, r=8, p=1, 16-byte salt, 64-byte key; format `scrypt:N:r:p:salt:hash`). Generate with `npm run admin:hash`. No plain-text password anywhere, no default account; incomplete configuration disables sign-in.                                                  |
| Session     | Stateless token `payload.signature`, HMAC-SHA-256 with `ADMIN_SESSION_SECRET` (≥ 32 chars). 8-hour lifetime. Bound to the current password hash: changing the password, or rotating the secret, signs everyone out.                                                                                                   |
| Cookie      | `ashwamedh_admin_session`: `HttpOnly`, `Secure` in production, `SameSite=Strict`, `Path=/admin`, `Max-Age` 8 h. Set and cleared only in Server Actions.                                                                                                                                                               |
| Checks      | `src/proxy.ts` (matcher `/admin`, `/admin/:path*`; `/events/:slug` for the 10.3 slug guard) redirects signed-out requests to `/admin/login`; `requireAdmin()` (`src/lib/admin/auth.ts`, `server-only`) re-verifies in every admin page and action. Next.js rejects cross-origin Server Action calls (Origin vs Host). |
| Throttling  | 5 failed attempts per client in 15 min → that client locked 15 min; 50 failures overall → sign-in locked 15 min. In memory, per instance — replaced by a shared store with the database.                                                                                                                              |
| Timing      | Username compared with `timingSafeEqual` on SHA-256 digests; the password hash is always computed.                                                                                                                                                                                                                    |
| Sign-out    | Expires the cookie (same name, path and flags) and returns to the sign-in page.                                                                                                                                                                                                                                       |

### Setting up the administrator

1. `npm run admin:hash` — type the password (12–256 characters; not echoed). Copy the printed hash
   (`scrypt:…`, colon-separated; paste it unquoted and unchanged).
2. Generate a session secret (≥ 32 characters), e.g. `openssl rand -base64 48`, or without OpenSSL:
   `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
3. Set `ADMIN_USERNAME` (1–64 characters), `ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_SECRET` in `.env.local` or
   `.env` (local; both are git-ignored, `.env.local` wins) or the host's environment settings (production).
   Never commit them. Each name once: a later line with the same name — even an empty one — replaces the
   earlier value.
4. Restart the server (`npm run dev`, or `npm run build` then `npm run start`): environment files are read
   at start-up. The login page says "Admin sign-in is not configured on this server." until all three
   values are present and valid.
5. To change the password, replace the hash; to sign everyone out, rotate the secret.

## 10.2 — Database and storage (implemented)

**Decision (owner):** Supabase PostgreSQL for content and Supabase Storage for files.
**Supabase Auth is not used.** Admin sign-in stays the project's own (10.1): one administrator, no
public accounts, and nothing in the database depends on Supabase users or roles. The site talks to
Supabase only from the server, with the service-role key.

### Data flow

```
repository: inventory.ts (identity, frozen)   database: events_content + event_coordinators + cms_files
                         \                     /
                  src/lib/cms/events.ts (loadEvents / loadEvent / loadEventsByVertical)
                                   ↓
                    buildEvent() — the same validation as before (D7 links, source, coordinators)
                                   ↓
                  display.ts (TBA / Coming Soon) → components → static pages
```

- `CMS_CONTENT_SOURCE` chooses the content source: `repository` (default — `src/data/events/details.ts`,
  no credentials, exactly the Phase 8 output) or `database`. In `database` mode, missing credentials or
  an unreachable database **fail the build** with a clear message; repository content is never
  published silently instead.
- An event without a database row falls back to its repository details. Rows whose slug is not in the
  inventory are ignored by the site and reported by the seed.
- Identity (name, slug, department, vertical) always comes from the repository. The database cannot
  create, delete, rename or move events.

### Static pages and revalidation

- Public reads use `fetch` with `cache: "force-cache"` and Next.js cache tags (no `cacheComponents`
  switch, so the rest of the app is unchanged). Pages are prerendered at build time and stay static;
  serving a page does not query the database.
- Tags: `cms:events` (all rows — the three listing pages) and `cms:event:<slug>` (one event page).
- `expireEventContent(slug)` (`src/lib/cms/revalidate.ts`, admin-only) calls `updateTag` for that event
  and the listings only. The event editor (10.3) calls it from its Server Action after a save; the next
  visit renders fresh content. Other event pages keep their cache. Event pages need the proxy slug guard
  for this — see 10.3.
- If a regeneration fails (database down, invalid row), Next.js keeps serving the last good page.

### Schema (`supabase/migrations/`)

| Table                | Key                   | Holds                                                                                                                                                                                                                                                             |
| -------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events_content`     | `event_slug` (PK)     | Description, rules, eligibility (text arrays), participation, team size, fee, date, time, venue, image (file or `/images/events/` path), guidelines (file or https / `/docs/` link), registration status / link / deadline, source (`kind`, `reference`, `date`). |
| `event_coordinators` | `id`; FK `event_slug` | Name, designation, phone, email, `sort_order` (unique per event). Deleted with their event row.                                                                                                                                                                   |
| `cms_files`          | `id` (uuid)           | Bucket, server-generated path, original name, MIME type, size, category (`document`, `event-image`, `gallery-image`, `team-image`, `logo`), alt text.                                                                                                             |

Constraints mirror the domain rules: unknown values are `NULL` (blank strings are rejected); registration
links must be official Google Forms and `open` needs one; any content needs a complete source; at most one
image and one guidelines source; linked files must be of the right category (trigger); coordinator phone /
email formats; file category ⇔ bucket ⇔ MIME ⇔ size limit; safe paths. No prize columns (Phase 7.6). No
Cultural Night registration — the unused `culturalNight.registrationLink` was removed from the data model.
Row-level security is on with no policies, and `anon` / `authenticated` have no privileges: only the
server can read or write.

**Revisions:** `events_content_revisions` (added in 10.3) — see the event editor below.

### Storage

| Bucket                | Contents                                            | Types             | Limit |
| --------------------- | --------------------------------------------------- | ----------------- | ----- |
| `ashwamedh-documents` | Guidelines PDFs (`events/<slug>/…`)                 | `application/pdf` | 10 MB |
| `ashwamedh-images`    | `events/<slug>/…`, `gallery/…`, `team/…`, `logos/…` | JPEG, PNG, WebP   | 5 MB  |

- Two buckets so Storage itself enforces type and size per kind of file. Both are **public-read**: the
  website links to guidelines PDFs and images directly. **No storage policies** are added, so anonymous or
  signed-in Supabase users cannot upload, change or delete anything.
- Object names are generated on the server (`<folder>[/<slug>]/<uuid>.<ext>`); the uploaded file name is
  kept only as metadata.
- `src/lib/cms/upload-policy.ts` checks every upload before Storage: the real type from the file's first
  bytes (PDF, PNG, JPEG, WebP only — SVG, HTML, scripts, executables and archives are rejected), the
  claimed type and the extension must match it, size limits, a safe file name. Uploads go through the
  media service (`src/lib/cms/media-admin.ts`, 10.4) and deletions only through the cleanup
  (`src/lib/cms/cleanup.ts`, 10.4.6); the 10.2 helper `files.ts` was removed in 10.4.6.
- Uploaded event images are displayed since 10.4.4 (see below): `src/lib/media.ts` and `next.config.ts`
  allow exactly the project's Storage host and public event-image folder.

### Security boundaries

- Service-role key: server environment only; used by `src/lib/cms/server.ts`, `events.ts`,
  `media-admin.ts`, `image-decode.ts`, `revalidate.ts`, `admin-events.ts` (all `server-only`), and by the
  seed and cleanup scripts. Unit tests fail if a client component imports
  the CMS or Supabase, or if a `NEXT_PUBLIC_SUPABASE…` variable appears.
- Every CMS mutation (event save / restore, media actions, cleanup, `expireEventContent`) calls
  `requireAdmin()` first. There is no public API route for the CMS.
- The database repeats the validation (constraints, RLS), so a bug in the app cannot store an unsafe
  registration link or file type.

### Inventory corrections (owner-approved only)

Identity is never created in the CMS. An official inventory change (e.g. INV-01, decisions log) is made in
`src/data/events/inventory.ts` (appended at the end of its vertical so no other event's order or card art
changes), with the identity snapshot and count tests updated in the same change. The database then needs
one content row for the new slug: `npm run cms:seed` inserts rows **only for slugs that have none** — all
NULL / "not-open", no source — and never overwrites or deletes existing rows. No migration is needed (the
schema does not list slugs). Until the seed runs, the public site still shows the new event (all TBA,
from the repository) and its admin editor asks for the seed.

### Commands

| Command                                                              | What it does                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx supabase link --project-ref <ref>`, then `npx supabase db push` | Applies `supabase/migrations/*.sql` (schema, then buckets) to the project, in order.                                                                                                                                                            |
| `npm run cms:seed`                                                   | One `events_content` row per inventory event, from the repository details. Inserts missing slugs only — never overwrites or deletes; safe to repeat. Fails unless there is exactly one row per event.                                           |
| `npm test`                                                           | Unit tests, including the migrations on an in-process PostgreSQL (PGlite). No credentials needed.                                                                                                                                               |
| `npm run test:supabase`                                              | Live checks against a migrated **disposable** project only (`TEST_SUPABASE_*` in the shell; production refused; runbook §9): seed idempotency, constraints, no anonymous access, uploads, rate-limit concurrency and permissions. Fails closed. |

### Local setup

1. Without Supabase: nothing to do — `CMS_CONTENT_SOURCE` defaults to `repository`.
2. With a Supabase project (or `npx supabase start` locally, URL `http://127.0.0.1:54321`): put
   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`, apply the migrations, run
   `npm run cms:seed`, then set `CMS_CONTENT_SOURCE=database` to build from the database.

### Production setup

1. Create the Supabase project (with backups / point-in-time recovery on the plan used).
2. Apply the migrations with `npx supabase db push` — never from the running app.
3. Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CMS_CONTENT_SOURCE=database` and the admin variables
   in the host's server environment.
   - **`SUPABASE_URL` must also be available at build time** (`next build`): `next.config.ts` derives the
     image optimizer's `remotePatterns` from it, and the built configuration is what the server uses.
     Built without it, uploaded event images are not rendered (the abstract art shows) or, if the runtime
     has it, the optimizer refuses them with HTTP 400. It must be the plain `https://<project>.supabase.co`
     origin — an `http://` (local) URL is not accepted for images.
   - After a deployment, check `.next/images-manifest.json` (or the host's build output) lists exactly one
     remote pattern: that host and `/storage/v1/object/public/ashwamedh-images/events/**`.
4. Run `npm run cms:seed` once (from a trusted machine or CI), then deploy.
5. Later schema changes are new migration files, reviewed and applied the same way.

### Known limitations

- The sign-in throttle is still per instance (it moves to the database later).
- Storage images are not rendered until 10.4 (see above).
- The seed fills missing rows only; it does not copy later repository edits into existing rows. Once
  seeded, the database is the source of truth for content.

## 10.3 — Event editor (implemented)

### Routes

| Route                  | What it does                                                                                                                                 |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `/admin/events`        | The 39 frozen events (INV-03) by vertical: content entered or all TBA, registration status, last update (IST).                               |
| `/admin/events/[slug]` | Editor for one event. Identity (name, vertical, department, slug) is shown read-only. Unknown slugs 404; there is no way to create an event. |

Both call `requireAdmin()`; the proxy also redirects signed-out requests. A notice says when the public site
reads repository content (`CMS_CONTENT_SOURCE` ≠ `database`), because saves are then not published.

### Editable vs fixed

| Editable (content)                                                                                                                                                                                                       | Fixed (identity / later phases)                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description, rules, eligibility, participation, team size, fee, date, time, venue, registration status / Google Form link / deadline, guidelines PDF link, coordinators (name, designation, phone, email, order), source | Slug, name, department, vertical, order (repository). Event image and uploaded files (10.4, shown read-only). No prize fields. No Cultural Night registration. |

An empty field is saved as `NULL` and the site shows TBA / Coming Soon.

### Save flow

```
editor form (client, useActionState) → editorAction (Server Action; intent save | restore)
  requireAdmin() → slug ∈ inventory → validateEventForm() (src/lib/cms/event-form.ts)
  → buildEvent() final check → rpc cms_save_event (one transaction) → expireEventContent(slug)
```

- **Validation** (server; the database repeats it): trim, blank → NULL; length limits; registration open
  only with an official Google Form (`registrationHref`); guidelines link `https://` or `/docs/…`
  (`pdfHref`); coordinator phone / email (`contactHref`); a complete source as soon as any content — or an
  image / uploaded file — exists; finally `buildEvent()` must accept the result.
- **`cms_save_event`** (`supabase/migrations/…_cms_event_editor.sql`): locks the row, compares
  `updated_at` with the version the editor loaded (optimistic concurrency), writes the previous content and
  coordinators to `events_content_revisions`, updates the editable columns only (image / file columns are
  untouched), replaces the coordinators — all or nothing. Executable by the service role only.
- **Outcomes in the UI:** field errors with a linked summary (focus moves to it, values are kept); saved /
  restored (with a link to the public page); conflict ("changed in another tab or session" — nothing saved,
  the edits stay in the form); database failure ("nothing was changed"); not seeded. An "Unsaved changes"
  indicator and a leave-page warning guard unsaved edits.
- **Revisions:** every save keeps the previous version; the editor lists the latest 20 and can restore one
  (after a confirmation). A restore is validated like an edit and is itself undoable. Since 10.4 it runs
  through `cms_restore_event`, which also restores media links (see 10.4).

### Event pages refresh after a save (proxy guard)

Event pages are prerendered and tagged `cms:event:<slug>`. With `dynamicParams = false`, Next.js 16 does
not re-render such a page once its tag is expired — it keeps serving the old page. `/events/[slug]`
therefore has `dynamicParams = true`, and `src/proxy.ts` lets only exact inventory / former slugs reach the
route; any other value (unknown, wrongly cased, encoded) is rewritten to the 404 page. Without the guard,
every unknown URL would be rendered and cached on disk, and on case-insensitive file systems a URL such
as `/events/Hackathon` (example from the former inventory; any live slug behaves the same) would overwrite the real page's cache entry. Verified: after a save, the next visit
to that event (and its listing) shows the new content; other event pages stay cached; unknown URLs return
404 and add nothing to the route cache.

## 10.4 — Event media (10.4.1–10.4.6 implemented)

Guidelines PDFs and event images, uploaded by the admin. Decisions D1–D8 are in the 10.4 audit; the
the cleanup (10.4.6) is described below.

### Database (`…_cms_media.sql`, `…_cms_trigger_function_grants.sql`)

- Private bucket `ashwamedh-staging` (10 MB; PDF, JPEG, PNG, WebP), no storage policies.
- `cms_files.width` / `height` (images: both required, each ≤ 4096, product ≤ 16,000,000 — D6) and
  `detached_at` (when a file stopped being used; the cleanup grace counts from it).
- The event → file foreign keys are `ON DELETE RESTRICT`: a file in use cannot be deleted.
- `cms_upload_tickets`: one row per upload, bound to the event, the kind and a server-generated
  `events/<slug>/<uuid>.<ext>` path; valid 15 minutes (at most one hour); `issued → processing →
finalized | failed`; a processing claim older than 10 minutes may be taken over.
- RPCs (service role only): `cms_set_event_media` (attach / remove, versioned, with a revision; attaching
  replaces an `image_path` / `guidelines_url`, which stays in the revision — D2), `cms_finalize_upload`
  (file row + link + ticket in one transaction; a repeat returns the same file) and `cms_restore_event`
  (D5: restores links whose file still exists and reports the others as missing).
- The two trigger functions are no longer executable through `PUBLIC` (security fix); triggers still fire.

### Upload flow (server: `src/lib/cms/media-admin.ts`, actions: `src/app/admin/events/media-actions.ts`)

```
requestMediaUploadAction → requireAdmin → slug ∈ inventory → checkUploadRequest (kind, name, type, size)
  → event has a source (D3) and the editor's version → ticket row → signed upload URL (staging, no upsert)
browser → PUT the file to the signed URL (10.4.5)
finalizeMediaUploadAction → requireAdmin → claim the ticket (event + kind + unexpired, one winner)
  → download the staging object → size = requested size → validateUpload (type from bytes, extension,
    limits, image structure, D6) → full decode (images) → upload THESE bytes to the public bucket, same
    path, our content type → rpc cms_finalize_upload (version check, revision) → remove the staging copy
  → expireEventContent(slug)
```

- **Remove:** `cms_set_event_media(…, NULL)` — versioned, with a revision; the file is only detached.
- **Alt text:** for the event's current image only; trimmed, ≤ 300 characters, blank = none (decorative).
- **Nothing from the browser chooses a bucket, a path or a file id.** The signed upload URL is a secret for
  the signed-in admin's browser only; it is never logged or stored. Supabase signs upload URLs for two
  hours (not configurable); after the 15-minute ticket the server no longer accepts the upload, and the
  token can only write that one staging path (no overwrite), which the cleanup removes.

### Image verification

1. Header parser (`image-dimensions.ts`, pure): walks the whole PNG / JPEG / WebP structure; rejects
   damaged, truncated, animated, unsupported (lossless / arithmetic / 12-bit JPEG …) files and data after
   the image (polyglots); dimensions come from the bytes, never from the browser.
2. D6 limits (`upload-policy.ts`): each side ≤ 4096 and ≤ 16,000,000 pixels.
3. Full decode (`image-decode.ts`, sharp / libvips — installed by Next.js for its image optimizer):
   `limitInputPixels` 16,000,000, ≤ 4 channels, first frame only, `failOn: "warning"`, a 15-second
   timeout; `stats()` reads every pixel without keeping an output image. Format and dimensions must equal
   the parser's. If sharp cannot be loaded, images are refused (fails closed).

Limits: decoding proves the data decodes, not that it is the intended picture — some damage inside a
JPEG or lossy WebP scan decodes to wrong pixels without an error. Strict `failOn: "warning"` may refuse
unusual but viewable files (re-exporting fixes them). EXIF orientation is not applied; public rendering
must handle it (10.4.4).

### Failures and recovery (Storage and the database are not atomic)

| Failure                                       | Result                                                                                                                       |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Signed URL cannot be created                  | Ticket closed as failed                                                                                                      |
| Upload never arrives / Storage read fails     | Claim given back (`issued`); the admin can retry                                                                             |
| Bytes rejected                                | Ticket failed, staging copy removed; nothing public written                                                                  |
| Public write fails                            | Claim given back; staging copy kept for the retry                                                                            |
| RPC fails with a database error (rolled back) | Public copy removed, ticket failed, staging removed                                                                          |
| RPC outcome unknown (network)                 | Nothing deleted; if the ticket turns out finalized it is a success, otherwise it stays `processing` (retry after 10 minutes) |
| Finalize called again                         | Same file returned (idempotent)                                                                                              |
| Expired ticket                                | Closed as failed, staging copy removed                                                                                       |

Verified live once (10.4.3, generated test files, then removed by ID): a browser-style PUT to the signed URL
works without an API key; anonymous reads and listings of the staging bucket are refused (HTTP 400);
finalized files are served publicly (200, correct type); a repeated finalize returns the same file; a
replacement detaches the old file; an HTML payload declared as PNG is rejected and never reaches the
public bucket; removal unlinks both media.

A public copy is written under a path no row refers to until the transaction commits, so a public file is
never linked before it is fully validated. Leftovers (staging objects, unreferenced public objects) are for
the cleanup (10.4.6, below), which checks references, active tickets and the 24-hour grace first.

### Public rendering (10.4.4)

- **Data:** `recordToDetails` (`src/lib/cms/mapping.ts`) turns a linked file into its public URL only when it is
  exactly what the media service stores for that event — the right bucket and `events/<slug>/<uuid>.<ext>`
  (images jpg / png / webp, guidelines pdf). Anything else is ignored (abstract art / "Coming Soon").
  `EventRecord.imageAlt` carries the image's admin-entered alt text (`null` without one or without an
  image).
- **Allowlist:** `eventImageSrc(image, slug)` accepts repository images in `/images/events/` as before, and an
  uploaded image only as the exact text
  `<SUPABASE_URL origin>/storage/v1/object/public/ashwamedh-images/events/<this event's slug>/<uuid>.<jpg|png|webp>`
  — no normalising, so other hosts, schemes, ports, credentials, buckets, events, encoded or traversal
  paths, query strings, fragments and other names or extensions never match. Without `SUPABASE_URL` no
  uploaded image is shown.
- **Optimizer (D8):** `images.remotePatterns` is built from `SUPABASE_URL` (`src/lib/storage-images.ts`):
  https, that host, no port, `/storage/v1/object/public/ashwamedh-images/events/**`, no query. Redirects are
  not followed (`maximumRedirects: 0`) and source images are capped at 5 MB (`maximumResponseBody`). The
  optimizer applies EXIF orientation (sharp `rotate()`; verified with rotated JPEGs) and strips it.
- **Rendering:** `EventImage` (cards and the event-detail header, unchanged layout) uses the official alt
  text when there is one, otherwise `alt=""` (decorative — the event name is the adjacent heading). The
  guidelines PDF button links the mapped Storage URL, or an approved `guidelines_url`; otherwise "Coming
  Soon". Stored width / height are the encoded ones (before orientation); rendering does not use them.
- **Caching:** unchanged — event data stays tagged `cms:event:<slug>` / `cms:events` and is refreshed by the
  media actions through `expireEventContent(slug)`. Every upload has a new uuid URL, so a replaced image is
  never served from an old cache entry.

### Admin media panels (10.4.5)

`/admin/events/[slug]` has an **Event files** section between the text form and the version history, with
an **Event image** and a **Guidelines PDF** panel (`src/components/admin/media-panel.tsx`, inside
`event-editor.tsx`):

- Shows the current file (name, size, upload time; image preview, stored dimensions and alt text), or the
  linked path / URL an upload would replace (D2), or what the public site shows without one.
- Upload / Replace: client-side type and size check (guidance only), ticket, direct upload to staging with
  a progress bar, then server finalization; replacing asks for confirmation. Remove asks for confirmation
  and only unlinks. The image's alt text can be edited (≤ 300 characters, empty = decorative).
- Blocked, with the reason shown and linked to every control: until the content source is saved (D3),
  while the text form has unsaved changes (D7), while the page refreshes, or while the other panel works.
- After any successful change the page data is refreshed and the form re-created from it, so text saves
  and file changes never use a stale version; notices (including "the restored version used a file that
  no longer exists" — D5) survive the refresh. The guidelines link field refuses a link while an uploaded
  PDF is attached (server validation).
- Accessibility: labelled controls with hints, `role="progressbar"` with value, status in a polite live
  region, errors as `role="alert"` with an icon, all targets ≥ 44 px, one column on narrow screens.

**Known limitation — deleted files can stay reachable.** Removing or deleting a file stops the site from
linking it, but it does not purge copies that were already cached. Public media is stored with
`Cache-Control: max-age=86400` (one day; `PUBLIC_CACHE_MAX_AGE` in `media-admin.ts`, a year before the
10.4.4 review). That bounds normal freshness only:

- **Supabase CDN:** may keep serving a deleted public object until its cached copy expires; Storage
  deletion does not guarantee an immediate purge.
- **Next.js image optimizer:** an optimized copy is fresh for max(`minimumCacheTTL` 4 h, origin max-age)
  = one day (`Cache-Control: public, max-age=86400, must-revalidate` on `/_next/image`). After that it is
  served **stale** while Next.js revalidates in the background — and when revalidation fails because the
  source is gone, Next.js keeps the old copy (stale-on-error). Verified on `next start`: after the source
  image was deleted, the already-optimized width kept returning 200 (`HIT` / `STALE`); only widths never
  optimized before returned 400. There is no invalidation API: the copy stays until
  `<distDir>/cache/images` is deleted, the disk cache evicts it, or a new deployment starts with an empty
  cache (hosted optimizers have their own cache rules).

URLs are unguessable (uuid) and no longer linked from any page, but anyone who kept one may still load it.
For a file that must disappear at once, follow the runbook below.

### Cleanup of unused files (10.4.6)

`npm run cms:cleanup` (trusted machine, service key — dry run; add `-- --apply` to delete) and the admin
**Files** page (`/admin/files`: dry-run list, then "Delete N unused items" after a confirmation) run the same
code (`src/lib/cms/cleanup.ts`):

- **Deletes, within `events/` only:** file rows no event links, unused for ≥ 24 hours (since
  `detached_at`, or since upload for a row never attached) — row first, then its object; public objects
  without a row, older than 24 hours; staging objects older than 1 hour.
- **Never deletes:** anything an event links (checked when planning, and the database's
  `ON DELETE RESTRICT` refuses it at deletion); anything inside the grace; anything an active upload ticket
  (issued and unexpired, or processing — of any age) points to; anything outside `events/`.
- **Re-checked right before each deletion:** the row is deleted only if it is still unused for the whole
  grace (a re-attached file is skipped); objects are deleted only if no row and no active upload appeared.
  The browser never says what to delete; the server plans again.
- **Failures are recoverable:** a row whose object could not be removed leaves an orphan object that the
  next run removes. Running it again is safe. The CLI exits non-zero when anything failed.
- Revisions may still name a deleted file; restoring one leaves that slot empty and says so (D5).
- Upload tickets are never changed by a deletion: a finalized ticket keeps the purged file's id as history
  (10.6 follow-up below).
- Run it daily or after media work, dry run first.
- **Stuck `processing` tickets** (an upload whose finalization was interrupted and never retried) keep
  their objects protected indefinitely; the cleanup never forces them. Recovery, by a person with database
  access: (1) if a `cms_files` row exists at its `object_path` (the ticket's `file_id`, when set, names it)
  and an event links it, the upload actually completed — set the ticket to `finalized`; (2) otherwise, once it is
  older than an hour, set it to `failed` (`finished_at = now()`, `failure = 'Recovered manually'`). The
  next cleanup then removes its leftover objects after the usual grace. The admin simply uploads the file
  again.

### Runbook — a file must disappear now (e.g. published by mistake)

Deleting a Storage object does **not** immediately purge copies cached by the Supabase CDN or by the
Next.js image optimizer.

1. In the event's editor, **Remove** the file (or replace it). The site stops linking it on the next visit
   of the event page and listings.
2. Do not bypass the 24-hour grace in the cleanup. If the object must go before that, a person with
   project access deletes it deliberately: confirm in the database that no event links the file
   (`image_file_id` / `guidelines_file_id`), delete its `cms_files` row (the database refuses if it is still
   linked), then delete exactly that object in the Supabase dashboard. Record what was removed and why.
3. **Supabase CDN:** cached copies can be served until they expire (public media is stored with
   `max-age=86400`, one day). If the plan offers cache purging, purge that exact URL; otherwise allow up to a
   day.
4. **Next.js image optimizer:** an optimized copy keeps being served (stale copies are kept even when the
   source is gone). Self-hosted: delete `<distDir>/cache/images` (all optimized images are rebuilt on
   demand) or redeploy; a hosting provider's optimizer has its own cache — use its purge or redeploy.
5. Check: the Storage URL and `/_next/image?url=…` for that file no longer return the image (each width
   that was requested is a separate cached copy).

## 10.5 — Festival settings

- **Migration** `…_cms_settings.sql` (additive): one-row `festival_settings` (contact phone / WhatsApp /
  email, `social_links` — at most 8 https links, Cultural Night Day 1 / Day 2 dates, time and venue of the
  five fixed schedule rows, four vertical taglines, source), `festival_settings_revisions`, and
  `cms_save_settings(expected_version, content)` (lock, version check, revision, update). Same rules as
  event content: any value needs a complete source; RLS on; service role only.
- **Public:** `loadFestivalSettings()` (`src/lib/cms/settings.ts`) — repository mode returns the repository
  values (`src/lib/festival-settings.ts`); database mode reads the row, tagged `cms:settings`. Used by the
  footer (contact, social links), Contact page, schedule panel, Cultural Night band and the vertical
  taglines (cards, listings, Cultural Night band). Empty values keep today's TBA / placeholder output.
- **Admin:** `/admin/settings` (dashboard tiles Schedule, Cultural Night, Festival Settings, Contact /
  Footer). Save refreshes `cms:settings` only; since the footer is on every page, every page that read the
  settings is regenerated on its next visit.
- **Fixed in the repository:** schedule row titles and links, "What's On", the number of Cultural Night
  days. **Deferred:** schedule day tabs — not shown until the official days are confirmed (OD-04); they need
  a decision on per-day rows.

## 10.6 — Gallery and Team

- **Migration** `…_cms_collections.sql`: `gallery_items` (file → `cms_files` gallery-image, RESTRICT; caption;
  source; draft / published; order) and `team_members` (name, role, group; source; draft / published;
  order — **no photos**, no personal contact details). Upload tickets gain kind `gallery` (path
  `gallery/<uuid>.<ext>`, no event); event tickets keep exactly their rules. RPCs (service role only):
  `cms_finalize_gallery_upload` (ticket → file row → draft item, one transaction, idempotent),
  `cms_delete_gallery_item` (versioned; the file is only detached), `cms_reorder_gallery` / `cms_reorder_team`
  (the whole order at once). RLS on, nothing for anon / authenticated.
- **Uploads** reuse the 10.4 pipeline unchanged (signed staging upload, byte validation, D6, full decode,
  publish exactly the validated bytes, compensation, idempotent finalize); `media-admin.ts` shares its
  claim / publish / link steps between events and the gallery.
- **Public:** `/gallery` and `/team` show **published** items only (`cms:gallery` / `cms:team`); with none — or in
  repository mode, or before the migration — the exact Coming Soon state. Gallery: 3 / 2 / 1 columns, caption
  below, no lightbox; only exact `ashwamedh-images/gallery/<uuid>.<ext>` URLs (`galleryImageSrc`, optimizer
  pattern `gallery/*`). Team: a heading per group, name and role cards.
- **Admin:** `/admin/gallery` (upload as Draft with caption, alt text and source; edit, publish, reorder, delete)
  and `/admin/team` (add, edit, publish, reorder, delete). Every change is versioned and refreshes only that
  page's data.
- **Content rules:** official items only, each with its source. A previous edition's photo states its
  edition / year in the caption (OD 10.6-3). Team photos: superseded by the Leadership & Team Directory
  (below) — allowed only with a recorded official authorization per photo (TD-04).
- **Cleanup** also covers `gallery/`: a file a gallery item uses is in use; a deleted item's file goes after
  the 24-hour grace.
- **Ticket file ids are history (follow-up, `…_cms_ticket_file_history.sql`).** `cms_upload_tickets.file_id`
  is no longer a foreign key. It used to be `ON DELETE SET NULL`, so the cleanup rewrote every finalized
  ticket whose file it purged; a ticket is the audit record of an upload and now never changes after it
  finishes. The id is written only by the finalize RPCs, in the same transaction that creates the file, so it
  is valid when written; once the cleanup purges that file it points at no row — by design. Files in use stay
  protected by the unchanged `RESTRICT` keys from `events_content` and `gallery_items`. A repeated finalize of
  a purged upload still answers (`repeated: true`, the historical `file_id`; for the gallery `item_id: null`).
  Tests: `tests/unit/cms-ticket-file-history-schema.test.ts`. Rollback: see the runbook (one-way in practice).

## 10.7 — QA, security review and operations

- **Security headers** on every response: `X-Content-Type-Options: nosniff`, `Referrer-Policy:
strict-origin-when-cross-origin`, `X-Frame-Options: DENY` (`next.config.ts`). No CSP in this phase; HSTS
  only after the production host is confirmed HTTPS-only.
- **Security-invariant test** (`tests/unit/cms-security-invariants.test.ts`): all migrations on PGlite with
  Supabase-like default grants; every public table RLS on with no policies or client grants, no public
  function executable by anon / authenticated, no SECURITY DEFINER, every function pins `search_path`.
  Exceptions must be listed in the test with a reason (none today).
- **Operations:** deploy checklist, migrations and rollback, routine tasks, backup / restore and open
  decisions are in [docs/operations/runbook.md](../operations/runbook.md).
- **Open product decision:** the dashboard "Settings" tile stays "Not available yet".

## Sponsors & Partners (OD-17, 2026-12-09)

- **Migration** `20261209120000_cms_sponsors.sql` (additive): `sponsor_categories` (slug unique, name,
  description, `is_enabled` default **false**, `display_order`, `display_style` featured / large / medium /
  compact) and `sponsors` (category → RESTRICT, name, optional logo → `cms_files` category `logo`, RESTRICT,
  unique; website / Instagram / Facebook / LinkedIn / YouTube links checked as https on the right hosts;
  description; `display_order`; status draft / published / hidden; `light_plate`; source). `published`
  requires a logo (check constraint); a trigger requires the logo to be a `logo` file under
  `ashwamedh-images/logos/`. **Nothing is seeded.** Upload tickets gain kind `sponsor-logo` (path
  `logos/<uuid>.<ext>`, no event); event and gallery tickets keep exactly their rules. RPCs (service role only,
  SECURITY INVOKER, pinned `search_path`): `cms_finalize_sponsor_logo` (ticket → file row → logo replaced,
  version-checked, previous logo detached, idempotent), `cms_delete_sponsor` (versioned; logo detached),
  `cms_delete_sponsor_category` (versioned; refused with `cms_category_not_empty` while it has sponsors),
  `cms_reorder_sponsor_categories`, `cms_reorder_sponsors` (one category's whole order). RLS on, no policies,
  nothing for anon / authenticated. `cms_refresh_detached` (events only) is not used for logos.
- **Services** `src/lib/cms/sponsors.ts`, validation `sponsor-form.ts`, shared rules `src/lib/sponsors.ts`.
  Category and sponsor saves, toggles and deletes are version-checked (`updated_at`); every change expires
  `cms:sponsors`. Publishing is checked against the logo the **database** holds, never the form.
- **Public** (`loadPublishedSponsors`, `HomeSponsors`): one query of enabled categories with their published
  sponsors, then `groupPublicSponsors()` re-checks status, category, the exact `logos/<uuid>.<ext>` path in the
  images bucket and every link, and drops empty categories. Rendered only via `sponsorLogoSrc` (optimizer
  pattern `logos/*`). Repository mode or before the migration: no section.
- **Admin** `/admin/sponsors` (dashboard card "Sponsors & Partners"): categories (add, edit, ON / OFF,
  reorder, delete when empty, counts, OFF warning) and sponsors per category (add as Draft, edit all fields,
  move category, logo upload / replace with preview, light plate, Draft / Published / Hidden, reorder, delete).
- **Uploads** reuse the 10.4 pipeline (`requestSponsorLogoUpload` / `finalizeSponsorLogoUpload` in
  `media-admin.ts`): JPEG, PNG, WebP only (no SVG), 5 MB, D6 limits, full decode.
- **Cleanup** also scans `logos/`, but only server-generated `logos/<uuid>.<ext>` names; any other object
  there is never touched. A logo a sponsor (any status) references is in use; a replaced or deleted sponsor's
  logo goes after the 24-hour grace.
- Tests: `cms-sponsors-schema.test.ts` (PGlite), `cms-sponsors.test.tsx`, `admin-sponsors-ui.test.tsx`.

## Leadership & Team Directory (2026-12-09, decisions TD-01 … TD-07)

- **Status (2026-12-09):** implemented locally; production schema applied; application deployment pending.
- **Migration** `20261211120000_cms_team_directory.sql` (additive; **applied to the production database**). `team_members` gains
  `profile_type` (`authority` / `team`, default `team` — existing rows keep their content as team profiles),
  `authority_tier` (`principal`, `vice-principal`, `hod`, `faculty-coordinator`, `other`; required for
  authorities, NULL for the team — check constraint), `description` (≤ 300), `photo_file_id` (→ `cms_files`
  category `team-image`, unique, RESTRICT; a trigger requires `ashwamedh-images/team/<uuid>.<jpg|png|webp>`)
  and `photo_authorization` (≤ 200; a photo and its authorization are always set and cleared together).
  New single-row table `team_directory_settings` (`is_visible`, default **true**; seeded row id 1). Upload
  tickets gain kind `team-photo` (path `team/<uuid>.<ext>`, no event); all other kinds keep their rules. RPCs
  (service role only, SECURITY INVOKER, pinned `search_path`): `cms_finalize_team_photo` (ticket → file row →
  photo + authorization, version-checked, previous photo detached, idempotent; refuses a blank
  authorization), `cms_remove_team_photo` and `cms_delete_team_member` (versioned; the photo is only
  detached). The 10.6 `cms_reorder_team` (whole list) is reused. RLS on, nothing for anon / authenticated.
- **Code:** shared rules `src/lib/team-directory.ts` (types, tiers, labels, `directoryOrder`, monogram),
  validation `validateTeamMember` / `photoAuthorization` in `collection-form.ts`, services
  `src/lib/cms/team-directory.ts` (the team part of `collections.ts` moved there), uploads
  `requestTeamPhotoUpload` / `finalizeTeamPhotoUpload` in `media-admin.ts` (the 10.4 pipeline: JPEG, PNG, WebP,
  5 MB, D6, full decode), actions `src/app/admin/team/actions.ts`, UI `team-manager.tsx`.
- **Public** (`loadTeamDirectory`, `TeamDirectory`): directory hidden → `null` (the profiles are not read);
  otherwise published rows only (filtered in the query and again in `buildDirectory`), authorities by
  hierarchy then order, team grouped by category in the order of each category's first profile. Photos
  only via `teamPhotoSrc` (optimizer pattern `team/*`), in a 4 : 5 frame; none → monogram. Hidden, empty,
  repository mode or before the migration → the exact Coming Soon state. Before the directory migration
  only (10.6 table, no new columns) the old list still shows as team profiles without photos. Loading:
  `src/app/team/loading.tsx` (neutral outlines); errors: `src/app/error.tsx`. Cache tag `cms:team`.
- **Admin** `/admin/team`: visibility switch (version-checked), add profile (type, position for authorities,
  name, designation, department / category, description, enabled / disabled, source — new profiles start
  disabled), per profile: photo upload / replace with required authorization and optional alt text, remove
  photo, edit, reorder (authorities only within their position), delete. Before the migration the page asks
  for it.
- **Cleanup** also scans `team/`, but only server-generated `team/<uuid>.<ext>` names. A photo a profile (any
  status) references is in use; a replaced, removed or deleted profile's photo goes after the 24-hour grace.
  The missing column before the migration is tolerated.
- Tests: `cms-team-directory-schema.test.ts` (PGlite), `cms-team-directory.test.tsx`.

## Emergency Contacts (2026-12-09, decisions EC-01 … EC-07)

- **Status (2026-12-09):** implemented locally; production schema applied; application deployment pending.
- **Migration** `20261212120000_cms_emergency_contacts.sql` (additive; **applied to the production database**). Table
  `emergency_contacts`: `contact_type` (`festival` / `national`), `category` (a check constraint ties the
  allowed categories to the type), `name` (≤ 120), `designation` (optional, ≤ 120), `phone` (≤ 30 characters;
  digits with an optional leading +, spaces, hyphens, brackets; 3 – 15 digits, a leading + needs ≥ 8),
  `description` (optional, ≤ 300), `sort_order`, `is_enabled` (default **false**), `source_kind`
  (`official-pdf`, `official-form`, `official-website`, `owner-confirmed`), `source_reference` (≤ 300),
  `source_date`, timestamps (touch trigger = the admin's version). Single-row `emergency_settings`
  (`is_visible`, default **true**). Seeds only the five verified national helplines (112, 100, 101, 102, 108) with their sources — the same values as `src/data/emergency.ts` (a test keeps both in step). RPC
  `cms_reorder_emergency_contacts(type, ids)` (whole list of one type; service role only, SECURITY
  INVOKER, pinned `search_path`). RLS on, no policies, nothing for anon / authenticated.
- **Code:** shared rules `src/lib/emergency.ts` (types, categories, `normalizePhone`, `emergencyTelHref`,
  `contactOrder`), verified fallback `src/data/emergency.ts`, validation `src/lib/cms/emergency-form.ts`,
  services `src/lib/cms/emergency.ts`, actions `src/app/admin/emergency-contacts/actions.ts`, UI
  `src/components/admin/emergency-manager.tsx`, public `src/components/sections/emergency-contacts.tsx`.
- **Public** (`loadEmergencyContacts`, cache tag `cms:emergency`): section hidden → `null` (contacts not read;
  the page shows a short notice); otherwise enabled rows only (filtered in the query and again in
  `buildEmergency`, which also drops unknown categories and invalid numbers), national first, by category
  then the admin's order. The public query never reads source kinds or dates. Repository mode or before the
  migration → the verified national list from `src/data/emergency.ts`, no festival contacts. A read error →
  the same verified list plus a notice (logged). No festival contacts → "Festival emergency contacts will be
  announced." Loading: `src/app/emergency/loading.tsx` (neutral outlines, no numbers).
- **Admin** `/admin/emergency-contacts`: visibility switch, add contact (type → category, name, designation,
  phone, description, enabled / disabled, source), per contact: enable / disable, edit, move up / down
  (within its category only), delete (confirmed). Every change is version-checked and re-validated on the
  server. Before the migration the page asks for it.
- Tests: `cms-emergency-schema.test.ts` (PGlite), `cms-emergency.test.tsx`.

## Leaderboard (2026-12-10, decisions LB-01 … LB-08)

- **Status (2026-12-10):** implemented locally; migration **not applied to production**; application
  deployment pending.
- **Migration** `20261213120000_cms_leaderboard.sql` (additive). Single-row `leaderboard_settings`
  (`is_visible`, default **false**). `leaderboard_entrants`: `entrant_type` (`individual` / `team`), `name`
  (trimmed, ≤ 120), `affiliation` (optional, ≤ 120), `is_published` (default **false**), timestamps; unique on
  type + normalised name + normalised affiliation (generated `name_key` / `affiliation_key`: lower case,
  single spaces). `leaderboard_results`: `entrant_id` → entrants and `event_slug` → `events_content` (both
  **ON DELETE RESTRICT**), `points` (integer 0 – 100000), `note` (admin-only, ≤ 200), `is_published`
  (default **false**), source kind / reference / date; unique on entrant + event. Touch triggers = the
  admin's version. No total or rank columns. RLS on, no policies, nothing for anon / authenticated.
- **Code:** pure rules `src/lib/leaderboard.ts` (`rankEntrants`, `parsePoints`, scopes, search), validation
  `src/lib/cms/leaderboard-form.ts`, services `src/lib/cms/leaderboard.ts`, actions
  `src/app/admin/leaderboard/actions.ts`, UI `src/components/admin/leaderboard-manager.tsx`, public
  `src/components/sections/leaderboard-board.tsx`, page `src/app/leaderboard/`.
- **Public** (`loadLeaderboard`, cache tag `cms:leaderboard`): repository mode, before the migration or page
  hidden → `null` (entrants and results not read; "will be published once official results are announced").
  Otherwise published rows only (filtered in the query and again in `buildPublicLeaderboard`, which also drops
  results of unpublished entrants, unknown events and invalid points). The public query reads only name,
  affiliation, type, event and points — never notes or sources. Nothing published → "No results have been
  published yet." A read error → an error notice (logged). The footer link uses `leaderboardVisible()`,
  which never throws.
- **Admin** `/admin/leaderboard`: visibility switch, ranking preview (all results, with the public rank /
  points beside each row), add / edit / publish / delete participants and teams, record / correct / publish /
  delete results (grouped by event). Every change is re-validated and version-checked on the server;
  duplicates and "still has results" come back as plain messages. Before the migration the page asks for it.
- Tests: `cms-leaderboard-schema.test.ts` (PGlite), `cms-leaderboard.test.tsx`.

## Help Desk (2026-12-10, decisions HD-01 … HD-09)

- **Status (2026-12-10):** implemented locally; migration **not applied to production**; application
  deployment pending. The public form is **closed** today: the privacy notice is not approved, so
  `publicWritesStatus()` is unavailable.
- **Migration** `20261214120000_cms_help_desk.sql` (additive). Single-row `help_desk_settings`
  (`accepting_requests`, default **false**). `help_requests` (personal data): `reference` (`HD-` + 8 Crockford
  characters, unique), `category` (6 fixed topics), `name` (trimmed, ≤ 100), `contact_email` / `contact_phone`
  (at least one; format-checked), `event_slug` (optional → `events_content`, ON DELETE SET NULL), `message`
  (10 – 2000), `status` (`new`, `in-progress`, `resolved`, `closed`), `response` (admin-only, ≤ 2000),
  `consent_version` + `consented_at`, timestamps, `closed_at`. A trigger keeps `closed_at` in step with the
  status (set on closing, kept between resolved / closed, cleared on reopening — clients cannot backdate
  it). **No IP address or other tracking column.** Retention RPCs `cms_count_expired_help_requests()` and
  `cms_purge_help_requests(batch)` (closed > 90 days ago, oldest first, `skip locked`, 1 – 10000). RLS on,
  no policies; anon / authenticated get nothing; service role exactly select / insert / update / delete
  (settings: select / update); functions service role only, SECURITY INVOKER, empty `search_path`.
- **Code:** rules `src/lib/help-desk.ts` (topics, statuses, `validateHelpRequest`, `validateHelpUpdate`,
  references, `replyMailto`), services `src/lib/cms/help-desk.ts`, admin view `src/lib/cms/help-desk-view.ts`,
  public action `src/app/help-desk/actions.ts`, admin actions `src/app/admin/help-desk/actions.ts`, UI
  `src/components/sections/help-desk-form.tsx`, `src/components/admin/help-desk-manager.tsx`.
- **Public** `/help-desk` (rendered per request — `connection()` — because the prerequisites are runtime
  settings): links to the existing Emergency, Contact, Events, Venue and Schedule pages, then the form. The
  form is shown only when `publicWritesStatus()` is available **and** the switch is on; otherwise "not open
  yet". The page reads only the switch (cached, tag `cms:help-desk`); no request is ever read publicly.
- **Submission** (`submitHelpRequest`): prerequisites → field validation (no network, nothing counted) →
  `guardPublicWrite` (honeypot, ≤ 20 000 characters of text, consent to the current notice version, client
  address, Turnstile action `help-desk`, database rate limit: 5 per IP / 200 overall per 10 minutes, bucket
  `help-desk`) → the switch, read fresh → insert. Only the reference is returned. A reference collision is
  retried (3 attempts). Logs carry error codes only, never form contents. The Turnstile widget is remounted
  after every attempt (tokens are single-use).
- **Admin** `/admin/help-desk`: the switch, the list of unmet prerequisites (setting names only), every
  request (filter by status / topic, search by reference, name, e-mail or phone), status + reply / notes
  (version-checked), "Reply by e-mail" (`mailto:` with the saved reply — the site sends no e-mail), "Call",
  delete (confirmed). Before the migration the page asks for it.
- **Retention:** the Help Desk policy is registered in `src/lib/cms/retention.ts` (Data retention page,
  `npm run cms:purge`); before the migration it counts 0 and deletes nothing.
- Tests: `cms-help-desk-schema.test.ts` (PGlite), `cms-help-desk.test.tsx`, `cms-retention.test.tsx`.

## Feedback (2026-12-10, decisions FB-01 … FB-10)

- **Status (2026-12-10):** implemented locally; migration **not applied to production**; application
  deployment pending. The public form is **closed** today (no approved privacy notice).
- **Migration** `20261215120000_cms_feedback.sql` (additive). Single-row `feedback_settings`
  (`accepting_submissions`, default **false**). `feedback_entries`: `rating` (1 – 5), `event_slug` (optional →
  `events_content`, ON DELETE SET NULL), `comment` (optional, trimmed, ≤ 1000), `publish_consent` (the
  author's separate permission), `status` (`new`, `reviewed`, `flagged`), `is_published`, `published_at`,
  `admin_note` (admin-only, ≤ 500), `consent_version` + `consented_at`, timestamps. **No name, contact
  details or IP address.** Check `feedback_entries_publishable`: published ⇒ permission + comment +
  `reviewed`. Trigger `cms_feedback_guard`: rating, event, comment, permission and consent can never change
  after insert (clearing the event by the foreign key is allowed); `published_at` set on publishing, kept,
  cleared on unpublishing. RLS on, no policies; anon / authenticated get nothing; service role exactly
  select / insert / update / delete (settings: select / update). No purge functions (retention undecided).
- **Code:** rules `src/lib/feedback.ts` (ratings, statuses, `validateFeedback`, `validateModeration`,
  `canPublish`), services `src/lib/cms/feedback.ts`, admin view `src/lib/cms/feedback-view.ts`, public
  action `src/app/feedback/actions.ts`, admin actions `src/app/admin/feedback/actions.ts`, UI
  `src/components/sections/feedback-form.tsx`, `src/components/admin/feedback-manager.tsx`. Reuses the Help
  Desk's honeypot name, event grouping, `cleanMultiline` and prerequisite labels.
- **Public** `/feedback` (per request — `connection()`): purpose and a Help Desk link, the form (only when
  `publicWritesStatus()` is available **and** the switch is on; otherwise "not open right now"), then
  "What participants said" — at most 30 published entries, newest first: stars (`aria-label` "Rated N out
  of 5"), the comment, the event or "The festival", the publication date. Reads only `rating, event_slug,
comment, published_at, is_published` with `is_published = true` (cached, tag `cms:feedback`), checked
  again in `buildPublicFeedback`. A read error leaves the section out (logged).
- **Submission** (`submitFeedback`): prerequisites → field validation → `guardPublicWrite` (bucket and
  Turnstile action `feedback`: 5 per IP / 1000 overall per 10 minutes) → the switch, read fresh → insert
  (always private: status `new`, not published). Nothing is echoed back; logs carry error codes only.
- **Admin** `/admin/feedback`: the switch and unmet prerequisites, a summary (count, average rating —
  admin only, published count), filters (status, rating, publication), per entry: Publish (enabled only
  when publishable; confirmation reminds to check for personal data) / Unpublish, status + note
  (version-checked), delete (confirmed). Comments are never edited. Every change refreshes `/feedback`.
- **Retention:** undecided (FB-09) — listed on the Data retention page as pending; nothing is purged.
- Tests: `cms-feedback-schema.test.ts` (PGlite), `cms-feedback.test.tsx`.

## Lost & Found (2026-12-10, decisions LF-01 … LF-14)

- **Status (2026-12-10):** implemented locally; migration **not applied to production**; application
  deployment pending. Public reports and claims are **closed** today (no approved privacy notice; switch off).
- **Migration** `20261217120000_cms_lost_found.sql` (additive). Single-row `lost_found_settings`
  (`accepting_submissions`, default **false**). `lost_found_items`: `reference` (`LF-` + 8, private),
  `report_type` (lost / found), `category` (8 values), `item_date`, the reporter's private `title`,
  `location`, `description`, `reporter_name`, `contact_email` / `contact_phone` (at least one), the
  administrator's `public_title`, `public_location`, `public_description`, `moderation` (pending / approved /
  rejected), `status` (open / claimed / returned), `approved_at`, `admin_note` (≤ 1000), consent, timestamps.
  `lost_found_claims`: item (cascade), `reference` (`LC-` + 8), name, e-mail / phone, `message`, `status`
  (new / verified / rejected / handed-over), `handed_over_at`, `admin_note`, consent, timestamps.
  `lost_found_history`: item, claim, `change`, from / to value, `changed_at` — written by triggers only.
  Triggers: `cms_lost_found_item_guard`, `cms_lost_found_claim_guard` (insert defaults, immutability,
  claim lifecycle, database-set times; the report's category and date are immutable too),
  `cms_lost_found_claim_apply` (verified → item Claimed, handover → Returned, verified → rejected, or a verified claim deleted → a Claimed item back to Open when no other claim is verified / handed over — never a Returned one, never a status set by hand; locks the item row first, so claim changes on one item are serialized), unique index
  `lost_found_claims_one_active` (at most one verified or handed-over claim per item; rejected → new
  stays possible), `cms_lost_found_item_history` / `cms_lost_found_claim_history`. Retention:
  `cms_count_expired_lost_found()`, `cms_purge_lost_found(batch)` (SF-09). RLS on, no policies; anon /
  authenticated get nothing; service role: settings select / update, items and claims select / insert /
  update / delete, history **select / insert only**; trigger functions not executable by anyone.
  **No photo, file or IP columns.**
- **Code:** rules `src/lib/lost-found.ts` (types, categories, statuses, claim lifecycle, validation,
  personal-information check, references, public filters — no CMS imports), services
  `src/lib/cms/lost-found.ts`, admin view `src/lib/cms/lost-found-view.ts`, public actions
  `src/app/lost-found/actions.ts`, admin actions `src/app/admin/lost-found/actions.ts`, UI
  `src/components/sections/lost-found-forms.tsx`, `src/components/admin/lost-found-manager.tsx`, types
  `src/types/admin-lost-found.ts`. Cache tag `cms:lost-found` (switch + approved public columns only).
- **Public** `/lost-found` (per request, `noindex`): search / filter GET form (`q`, `type`, `category`,
  `status`), "Lost items" and "Found items", `?claim=<id>` → the claim form for that listed item (not
  returned), the report form — forms only when `publicWritesStatus()` is available **and** the switch is
  on. Reads `PUBLIC_SELECT` with `moderation = approved` (≤ 300, newest approval first), re-checked in
  `buildPublicItems`. A read error shows "not available right now" (code logged).
- **Submission** (`submitLostFoundReport` / `submitLostFoundClaim`): prerequisites → validation →
  `guardPublicWrite` (`lost-report` / `lost-claim`) → the switch, read fresh → (claims) the item must be
  approved and not returned → insert with a random reference (collisions retried). Only the reference
  comes back; logs carry error codes only.
- **Admin** `/admin/lost-found`: see LF-07. The public listing form sets only the public title,
  location and description; the reporter's category and date are listed as submitted (immutable).
  The database's refusals (lifecycle, immutability, missing public text, a second verified /
  handed-over claim) are shown in plain words.
- **Retention:** SF-09 — 30 days after the festival ends; manual purge in `/admin/retention`.
- Tests: `cms-lost-found-schema.test.ts` (PGlite, incl. as `service_role`), `cms-lost-found.test.tsx`;
  `cms-security-invariants.test.ts` covers the four tables.

## Digital certificates (2026-12-10, decisions CE-01 … CE-12)

- **Status (2026-12-10):** implemented locally; migration **not applied to production**; application
  deployment pending. Public verification is **unavailable** today (no approved privacy notice; switch off).
- **Migration** `20261216120000_cms_certificates.sql` (additive). Single-row `certificate_settings`
  (`verification_enabled`, default **false**). `certificates`: `certificate_code` (unique, format
  `ASH-XXXX-XXXX-XXXX-XXXX`, Crockford base-32), `participant_name` (trimmed, 1 – 120),
  `certificate_type` (7 values), `event_slug` (→ `events_content`, ON DELETE RESTRICT; required except for
  Volunteer / Organising committee), `issue_date`, `status` (`draft`, `issued`, `revoked`), `issued_at`,
  `revoked_at`, `admin_note` (≤ 500), source fields, timestamps. **No contact details, no files.** Trigger
  `cms_certificate_guard`: inserts are drafts; code and creation time never change; after issue the
  details and source are frozen; only draft → issued → revoked; the database sets the issue / revoke
  times. `cms_certificate_delete_guard`: only drafts can be deleted. RLS on, no policies; anon /
  authenticated get nothing; service role exactly select / insert / update / delete (settings: select /
  update); the trigger functions are not executable by anyone.
- **Code:** rules `src/lib/certificates.ts` (types, statuses, `newCertificateCode`,
  `normalizeCertificateCode`, result type), validation `src/lib/cms/certificate-form.ts`, services
  `src/lib/cms/certificates.ts` (`verifyCertificate`, `verificationAvailable`, admin services), admin view
  `src/lib/cms/certificate-view.ts`, admin actions `src/app/admin/certificates/actions.ts`, UI
  `src/components/admin/certificates-manager.tsx`, public page `src/app/verify-certificate/page.tsx`.
  Limits `CERTIFICATE_VERIFY_LIMITS` in `src/lib/security/limits.ts`; cache tag `cms:certificates`.
- **Public** `/verify-certificate` (per request, `noindex`): unavailable → a notice, no form. Available → a
  GET form (`code`) and the result. `verifyCertificate`: prerequisites (database,
  `RATE_LIMIT_HASH_SECRET`, approved privacy notice) → ID format (no database call if malformed) → client
  IP → rate limit (`certificate-verify`: 20 per IP / 200 trusted / 2000 overall per 10 minutes; errors fail
  closed) → the switch, read fresh → an uncached lookup of `certificate_code, participant_name,
certificate_type, event_slug, issue_date, status` with `status in (issued, revoked)`. Issued → ID, name,
  type, event, issue date; revoked → only the ID and "revoked"; drafts and unknown IDs → "no issued
  certificate matches". Logs carry error codes only.
- **Admin** `/admin/certificates`: the switch and unmet prerequisites, "Add a certificate" (always a
  draft, fresh random ID; a collision is retried), filters and search, per record: edit (drafts), Issue /
  Revoke / Delete draft (confirmed, version-checked), the note, the verification link, a possible-duplicate
  warning. The database's lifecycle refusals are shown in plain words.
- **No files** (CE-10): the storage buckets that serve files are public-read; certificate PDFs would be
  publicly fetchable. Retention undecided (CE-11).
- Tests: `cms-certificates-schema.test.ts` (PGlite), `cms-certificates.test.tsx`.

## Security and data foundation (2026-12-09, decisions SF-01 … SF-11)

Groundwork for the public forms of later phases. The first one is the Help Desk form (Feature 5, below; not deployed), and public writes
stay off (`publicWritesStatus()`) until every variable is set and the privacy notice is approved.

### Migrations

Both are **applied to the production database** (2026-12-09, verified read-only). Production secrets and
application deployment are tracked separately in runbook §8.

**`20261210120000_cms_event_timestamps.sql`**

- New columns:
  - `events_content.starts_at` / `ends_at`
  - `festival_settings.festival_starts_at` / `festival_ends_at` (all `timestamptz`, nullable)
- Range checks: an end requires a start and must be after it.
- Both `*_needs_source` constraints now count the new columns.
- `cms_save_event`, `cms_restore_event` and `cms_save_settings` are the previous bodies verbatim plus
  guarded lines. A missing key keeps the stored value; an explicit JSON null clears it.
- PGlite before/after test: signatures, results, ACLs and constraint text are unchanged apart from the
  additions.

**`20261210130000_cms_rate_limits.sql`**

- `cms_rate_limits` stores fixed windows. Primary key: bucket, scope (`ip` | `global`), subject,
  window start.
- Subjects: a 64-hex HMAC for `ip`, or the literal `global`. Raw addresses are never stored.
  - The HMAC input is the full IPv4 address, or the client's **IPv6 /64 network**
    (`rateLimitIpKey` in `cidr.ts`). This stops one IPv6 client from rotating addresses inside its
    /64 to get a fresh budget.
  - Trade-off: every device in one /64 shares one per-IP budget. That can be a household, or a
    campus or carrier network that gives one /64 to many users.
  - The global limit, the trusted-network check and Turnstile's `remoteip` all use the full address
    and are unchanged.
  - A keyed hash is pseudonymisation, not anonymisation: whoever holds the secret can recompute it
    for a candidate address.
- Six functions, all service role only, `SECURITY INVOKER`, with `search_path=''`:
  - `cms_rate_limit_hit`: one atomic upsert, no deletes.
  - `cms_public_write_hit`: counts the IP first, then the global counter only if the IP hit was
    allowed.
  - `_status` and `_clear` (ip scope only).
  - `cms_count_expired_rate_limits` and `cms_purge_rate_limits` (bounded, `skip locked`).
- RLS on with no policies. anon and authenticated get nothing; truncate is denied.

### Event and festival times

- Entered in the admin as IST `datetime-local` values (`src/lib/format-ist.ts`, a fixed +05:30
  offset). Valid years run from one year before to three years after today.
- The free-text date and time remain what the public pages show. The timestamps are admin-only until
  a later phase uses them.
- `checkEventTimeText` shows a **non-blocking** warning when the text and the timestamp disagree.
  Numeric dates are ambiguous, so they are not checked.
- Restoring a revision that has no timestamp keys keeps the current timestamps.

### Security library (`src/lib/security/`)

- `client-ip.ts`: production reads `cf-connecting-ip` only; `x-real-ip` is never read.
- `cidr.ts`: strict trusted-network parsing. Any invalid entry disables the whole list.
- `turnstile.ts`: siteverify fails closed, with:
  - an exact hostname allowlist
  - a 5 s timeout
  - a maximum token age of 300 s
  - an action check
- `rate-limit.ts`: the HMAC subject and typed RPC wrappers.
- `public-write.ts`: `guardPublicWrite` runs these checks in order:
  1. availability
  2. honeypot
  3. payload (text only, ≤ 20 000 characters)
  4. consent to the current notice
  5. client address
  6. Turnstile
  7. the database limit

  Nothing is counted for a request that fails an earlier check. A database error rejects the request.

- `limits.ts`: all the numbers.

### Admin sign-in (`src/lib/admin/login-limiter.ts`)

- The database counters work on top of the 10.1 in-memory throttle: the account is locked if either
  one says so.
- The in-memory throttle always records. Every database failure is logged and falls back to it.
- `probeLoginLimiter` drives the dashboard notice.
- The client key is the IPv4 address or the IPv6 /64 network.
- **Known limitation, both counters:** the per-client and the global counter both use
  check-then-record. Nothing is reserved atomically before the password check.
  - A concurrent burst can exceed both thresholds (more than 5 per client, more than 50 overall)
    before any of its failures is recorded. Only the next request is blocked.
  - The size of the burst is bounded only by the attacker's concurrency and platform capacity.
  - `admin-login-limiter.test.ts` shows this for both counters.
- **Known limitation, memory fallback:** the in-memory throttle is isolate-local on Cloudflare
  Workers. It is not shared between isolates or locations, and is reset when an isolate is recycled.
  In memory-only mode the deployment-wide limit can therefore be much higher than 5 / 50. Only the
  database counters are shared.

### Retention

- `src/lib/cms/retention.ts` (registry and bounded purge), `/admin/retention` (the only way to purge
  production), and `npm run cms:purge` (**disposable test projects only**; refuses production, reads no
  `.env`, see runbook §9; a dry run by default, `--live` deletes).
- Manual only.
- Reports "complete" only when the remaining count is measured as 0; otherwise "incomplete", with a
  "Continue purge" option.

### Privacy

- `src/data/privacy.ts` is `null`, so `/privacy` shows a placeholder and no consent is possible.
- The footer has a separate "Legal" list.
- The review draft is `docs/privacy/privacy-notice-draft.md`. It is never published.

### Tests

- `cms-event-timestamps-schema`, `cms-rate-limits-schema`, `cms-rate-limits-permissions` (PGlite)
- `event-timestamps`
- `security-network`, `security-turnstile`, `security-public-write`
- `admin-login-limiter`, `cms-retention`, `privacy-page`
- `tests/supabase/rate-limit-concurrency.test.ts`: runs only against a disposable project and refuses
  production.

## Environment

| Variable                             | Needed for                  | Notes                                                                          |
| ------------------------------------ | --------------------------- | ------------------------------------------------------------------------------ |
| `ADMIN_USERNAME`                     | 10.1 sign-in                | Server-only.                                                                   |
| `ADMIN_PASSWORD_HASH`                | 10.1 sign-in                | Server-only. Output of `npm run admin:hash`.                                   |
| `ADMIN_SESSION_SECRET`               | 10.1 sign-in                | Server-only, ≥ 32 characters, random.                                          |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | Multi-instance self-hosting | Stable key shared by all instances (Next.js Server Actions).                   |
| `CMS_CONTENT_SOURCE`                 | 10.2 public content         | `repository` (default) or `database`.                                          |
| `SUPABASE_URL`                       | 10.2 database / storage     | `https://<project>.supabase.co` (http only for a local Supabase). Server-only. |
| `SUPABASE_SERVICE_ROLE_KEY`          | 10.2 database / storage     | Service-role (secret) key. **Server-only — never `NEXT_PUBLIC_`.**             |
| Security foundation variables        | Rate limits, Turnstile      | See [runbook §1](../operations/runbook.md#1-configuration).                    |

## Next milestones

| Milestone | Scope                                                                                                                                                                                                                                    |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10.2      | Done — Supabase schema and storage, idempotent seed, database-backed data layer through `buildEvent()`, targeted revalidation helper.                                                                                                    |
| 10.3      | Done — event editor with server-side validation, atomic save (`cms_save_event`), optimistic concurrency, revisions with restore, targeted refresh (proxy slug guard).                                                                    |
| 10.4      | Done — committed `4e381a0` (2026-10-10): schema, validation, media service, public rendering, admin panels, cleanup; final QA 10.4.7 passed.                                                                                             |
| 10.5      | Done — committed `205ffcf` (2026-10-10; migration applied 2026-10-10): festival settings — contact, social links, Cultural Night dates, schedule times / venues, taglines. Schedule day tabs deferred (OD-04).                           |
| 10.6      | Done — committed `79d11a2` (2026-10-11; migration applied 2026-10-10): Gallery (official images via the 10.4 pipeline) and Team (names, roles, groups; no photos), draft / published, ordered.                                           |
| 10.7      | Done (2026-10-11) — QA, security review (headers, invariants test, secret scan, live permissions, audit), restore drill, runbook ([docs/operations/runbook.md](../operations/runbook.md)).                                               |
| Team dir. | Implemented locally (TD-01 … TD-07). Database: `20261211120000` applied to production (2026-12-09). Application: deployment pending.                                                                                                     |
| Emergency | Implemented locally (EC-01 … EC-07). Database: `20261212120000` applied to production (2026-12-09). Application: deployment pending.                                                                                                     |
| Leaderb.  | Implemented locally (LB-01 … LB-08). Database: `20261213120000` **not applied** (needs approval). Application: deployment pending.                                                                                                       |
| Help Desk | Implemented locally (HD-01 … HD-09). Database: `20261214120000` **not applied** (needs approval). Public form closed until every security prerequisite is met. Application: deployment pending.                                          |
| Feedback  | Implemented locally (FB-01 … FB-10). Database: `20261215120000` **not applied** (needs approval). Public form closed until every security prerequisite is met; retention period pending (FB-09). Application: deployment pending.        |
| Certif.   | Implemented locally (CE-01 … CE-12). Database: `20261216120000` **not applied** (needs approval). Public verification unavailable until the prerequisites are met and the admin turns it on. Application: deployment pending.            |
| Lost & F. | Implemented locally (LF-01 … LF-14). Database: `20261217120000` **not applied** (needs approval). Public reports and claims closed until every security prerequisite is met and the admin enables them. Application: deployment pending. |
