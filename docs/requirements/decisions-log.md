# Decisions Log

Clarifications and corrections from the project owner. These take precedence over
[master-prompt-v1.md](./master-prompt-v1.md) where they conflict. Newest first.

## 2026-12-19 — Rescheduled dates; Skyspark (INV-06)

| #      | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| INV-06 | Official rescheduled event sheets (2026-12-19). The Aeronautical Technomedh event "Rocketry" is renamed **Skyspark**, and "Ultimate Sociotechnocart" is corrected to **Ultimate Sociotechnocrat**. Names only: both keep their slugs (`rocketry`, `ultimate-sociotechnocart`), URLs, CMS rows, results and history — documented exceptions to the slug rule, like INV-03d, INV-04 and INV-05. The dates of all 14 Technomedh (21 / 22 Dec 2026) and 14 Cultural (23 / 24 Dec 2026) events were updated in the CMS from the same sheets (source `official-pdf`, "Ashwamedh 2026-27 Rescheduled Event sheets", 2026-12-19). |

## 2026-12-17 — Team category order

Owner request. On `/team`, the Ashwamedh Team category sections follow a fixed order:
Overall Management Committee, President, Technical, Core Team (`src/data/team.ts`, matched
ignoring case and extra spaces); any other category follows in the admin's order. Profiles and
their order inside each category are unchanged.

## 2026-12-17 — Gallery caption optional; bulk upload

Owner request. The gallery caption is optional in `/admin/gallery`: an empty caption is saved as
`galleryDefaultCaption` ("ASHWAMEDH 2026", `src/data/festival.ts`), so the database rule
(non-empty caption) is unchanged and no migration is needed. Images from a previous edition still
need a typed caption naming that edition / year (OD 10.6-3). `scripts/gallery-bulk-upload.mjs`
converts a local folder to WebP (longest side 1600 px, metadata stripped) and, only with
`--upload`, copies the files to `ashwamedh-images/gallery/` and inserts every `cms_files` +
`gallery_items` row in one transaction (source `owner-confirmed`; Draft unless `--status published`).

## 2026-12-17 — Registration modes and "Contact Dept. President to Register"

Owner direction: registration for events is handled internally by the department presidents.

- **Modes** (`/admin/registration`): `open` (the event's own registration status and official form
  link, as before), `opening_soon`, `contact_president`, `closed`. One global default
  (**`contact_president`**) plus optional per-event modes. Stored in `registration_settings` and
  `event_registration_modes` (migration `20261219120000_cms_registration.sql`); `events_content`
  is unchanged.
- **Contact Dept. President to Register:** the event page's primary CTA opens a dialog with the
  department, the president's name and number, and Call (`tel:+91…`) / WhatsApp
  (`https://wa.me/91…`) buttons.
- **Directory:** `department_presidents`, one per department of `src/data/departments.ts`, edited
  in `/admin/registration`. Nothing is seeded — names and numbers come only from the admin — and an
  entry shows only once Published. Until then the event shows the label as a status with "The
  department president's contact details will be added soon."
- Events without a department (Sports, some Cultural events) cannot use the contact mode: they
  keep their own registration status.

## 2026-12-16 — Privacy notice v1.0 approved (public forms)

Owner approval of the privacy notice in `src/data/privacy.ts` (version 1.0, effective 2026-12-16),
covering Help Desk, Feedback, Lost & Found and Certificate verification. Retention, as approved:

- Help Desk queries: deleted within 90 days after the query is closed (existing retention tool).
- Feedback, and Lost & Found reports and claims: deleted within 30 days after the festival ends.
  Feedback cleanup was added to `/admin/retention` (and `npm run cms:purge`) with the same rule as
  Lost & Found; no database change.
- Certificate records: remain active while certificate verification is offered.
- Deletion is manual: an administrator runs `/admin/retention`.

The approved text supersedes the open items of `docs/privacy/privacy-notice-draft.md`.

## 2026-12-16 — Live CTAs (OD-12 resolved)

Owner decision: ASHWAMEDH 2026 is live, so the pre-launch "Coming Soon" status CTAs are replaced by
active links, as OD-12 foresaw. The navbar CTA (desktop and mobile menu) is **Leaderboard** →
`/leaderboard`; the hero CTA is **Explore Events →** → `/events`. Labels and links live in
`src/data/navigation.ts` (`headerCta`, `heroCta`). Visual style unchanged; hover/focus added.

## 2026-12-11 — Event renames (INV-04, INV-05)

Owner correction. Repository change only; no database change, no seed, no deployment.

| #      | Decision                                                                                                                                                                                                                                                                                                                                                                                          |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| INV-04 | The Technomedh event "Project Competition" (Electrical Engineering) is renamed **TECH-AUCTION** (exact official spelling). Name only: it keeps the slug `project-competition` (same URL, same CMS row and history), its department, vertical and position. Like INV-03d, the slug is a documented exception to the slug rule; no legacy slug is needed. Supersedes the name in OD-02 and INV-03a. |
| INV-05 | The Cultural event "Sketching" (Electronics and Communication) is renamed **PENCIL PLUS** (exact official spelling). Name only: it keeps the slug `sketching` (same URL, same CMS row and history), its department, vertical and position. A documented exception to the slug rule, like INV-03d and INV-04; no legacy slug is needed. Supersedes the name in INV-03b.                            |

## 2026-12-10 — Final event inventory (INV-03)

Owner correction from the official 2026-27 registration forms (Technomedh and Cultural). It takes
precedence over master prompt §6, INV-01 and INV-02. Status: repository change only (inventory, tests,
docs). No database change, no seed run, no deployment.

| #       | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| INV-03  | The live inventory is **14 Technomedh, 14 Cultural, 11 Sports — 39 events**. Technomedh and Cultural follow the order of the official forms; Sports are unchanged (slugs and order).                                                                                                                                                                                                                                                                     |
| INV-03a | Technomedh: Ultimate Sociotechnocart (Mechanical), Project Competition (Electrical), Green-ovation (Chemical), Technical AD-MAD Show (Biotechnology), Bridge Battle (Civil), Mock Placement (Computer Technology), Blind-C (CSE), Zero Code (IT), Technical Quiz (E&TC), Bread Board Competition (E&C), Business Ideathon (Industrial IOT), Robo-Craft (Robotics and AI), Departmental Short Film Making Competition (AI & DS), Rocketry (Aeronautical). |
| INV-03b | Cultural: Extempore (AI & DS), Tattoo Making (IT), Mime (CSE), Mimicry (Civil), On Spot Painting (Mechanical), On Spot Poster Making (Industrial IOT), Instant Anecdotes (Biotechnology), Sand Art (Chemical), Skit Competition (Aeronautical), Mono Acting (Electrical), On Spot Photography (Robotics and AI), Face Painting (E&TC), Film Making (Computer Technology), Sketching (E&C).                                                               |
| INV-03c | New events with new slugs and no redirects: `ultimate-sociotechnocart`, `green-ovation`, `bridge-battle`, `zero-code`, `extempore`, `instant-anecdotes`, `sand-art`. Bridge Battle is a **new** event, not a rename of Bridge Modelling (owner decision Q2). Zero Code, Extempore, Instant Anecdotes and Sand Art are not treated as renames of Hackathon, Debate, On Spot Prop Story or Crafted Cuts.                                                   |
| INV-03d | Renamed in place, slug kept (same event, same URL, same CMS row): "Short Film Making" → **Departmental Short Film Making Competition** (`short-film-making`); "Breadboard Competition" → **Bread Board Competition** (`breadboard-competition`). These two are the only documented exceptions to the slug rule; no legacy slugs are needed.                                                                                                              |
| INV-03e | Removed from the live inventory, no redirects (old URLs 404): Paper Presentation, SDGineer (Poster Presentation), Bridge Modelling, Hackathon, Brand Manthan, Crafted Cuts, On Spot Prop Story, Mehendi, Debate. Their database rows (content, revisions, coordinators, media) are **kept, never deleted**; the seed reports them as `unknownSlugs`. New submissions can no longer choose them.                                                          |
| INV-03f | The Electrical department label is **Electrical Engineering** (no "/ E&P"). The former value stays in the `Department` type for compatibility; no live event uses it.                                                                                                                                                                                                                                                                                    |
| INV-03g | No event details are added: every event stays TBA / "Registration Opening Soon" until official content exists.                                                                                                                                                                                                                                                                                                                                           |
| INV-03h | **Pending, needs approval:** the seven new events have no `events_content` row in production until the insert-only seed (`scripts/cms-seed.mts`) is run. Until then their public pages show TBA (repository fallback) and the admin editor reports them as missing.                                                                                                                                                                                      |

## 2026-12-10 — Lost & Found (Feature 8)

Owner direction. A public page `/lost-found` and the admin section `/admin/lost-found`. Status:
implemented locally; migration `20261217120000_cms_lost_found.sql` written and tested locally — **NOT
applied to production**; application deployment pending. Public reports and claims stay **closed** until
every security prerequisite is met (today: the privacy notice is not approved) and the admin enables them.

**Integrity correction (2026-12-14, review of the unapplied migration; implements LF-08 as written).**
The migration was corrected in place (never applied anywhere in production): (1) the report's
`category` and `item_date` are immutable like the rest of what the reporter submitted — the admin's
public-listing form no longer edits them; (2) rejecting a **verified** claim returns a Claimed item to
Open when no other claim is verified or handed over (a Returned item is never changed); (3) at most
**one verified or handed-over claim per item** (partial unique index `lost_found_claims_one_active`,
replacing the handover-only index); a rejected claim can still be reopened as New. (4) Deleting a
verified claim reopens a Claimed item the same way (no other active claim; Returned and hand-set
statuses untouched; the deletion is still recorded in the history; deleting the item still cascades). No owner decision
changed; correcting a reporter's category or date would need a new decision (separate public columns).

| #     | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LF-01 | Public `/lost-found` (per request, `noindex`): approved items in separate **Lost items** and **Found items** lists with search and filters by type, category and status (a plain GET form; filtered on the server over the public fields only). Each card: public title, status (Open / Claimed / Returned), category, approximate location, date, optional safe description.                                                                                                                       |
| LF-02 | **Two layers of text.** What a reporter types (item, exact location, description, name, e-mail / phone) is private. Approving a report means an administrator writes a separate public title, an approximate location and an optional safe description. The public listing reads only those columns plus type, category, date and status (`PUBLIC_SELECT`), only for approved rows, and drops anything else defensively. The reporter's reference is never shown publicly.                          |
| LF-03 | Public text the administrator approves is checked for e-mail addresses, runs of 7+ digits (phone, roll, ID, card numbers) and links. The admin UI asks to keep identifying details back so claimants can prove ownership.                                                                                                                                                                                                                                                                           |
| LF-04 | Reporting: a public form (lost / found, item, category, location, approximate date, description, name, e-mail or phone, privacy consent). Claims: "This is mine" (found items) / "I found this" (lost items) on a listed, not returned item — name, e-mail or phone, identifying details. Nobody's contact details are shown to anyone but the administrator; the organisers make contact.                                                                                                          |
| LF-05 | Both forms reuse `guardPublicWrite` unchanged: honeypot, 20 000-character limit, no files, consent to the approved notice, client address, Turnstile (actions `lost-report` / `lost-claim`), database rate limits with the buckets reserved in Phase 0 (5 per IP / 60 trusted / 200 overall per 10 minutes each). Links are refused in submitted text (spam).                                                                                                                                       |
| LF-06 | **Closed until every prerequisite is met and the admin enables it**: `publicWritesStatus()` (incl. an approved privacy notice) **and** the admin's "Accept reports and claims" switch (default off), both re-checked on every submission. Today: closed. Approved items stay listed when the switch is off.                                                                                                                                                                                         |
| LF-07 | Admin `/admin/lost-found`: the switch with unmet prerequisites and the retention date; per report: private details (contact links), the public listing form (Approve and list / Save public listing), Reject / Remove from listing / Back to review, item status, admin note, claims (verify, reject, reopen, hand over — with notes), the history, delete. Destructive and final steps ask for confirmation; every change is version-checked and refreshes `/lost-found`.                          |
| LF-08 | Database rules: new reports are always pending / open with no public text; new claims always New and only for approved, not returned items; submitted words and contact details are unchangeable; approved ⇒ public title + location; claim lifecycle New → Verified / Rejected, Verified → Handed over / Rejected, Rejected → New, Handed over final, one handover per item; verifying marks the item Claimed, a handover marks it Returned; `approved_at` / `handed_over_at` set by the database. |
| LF-09 | **Audit** (project convention: database-written history, as the event and settings revisions): `lost_found_history` records report received, moderation and status changes, claim received / status changes / deletions, with times — no personal data. Triggers write it; the app may read and insert but never edit or delete it. Deleting a report removes its history with it (it contains the report's id).                                                                                    |
| LF-10 | **No photos.** Storage was inspected: the only buckets that serve files are public-read, with no storage policies or signed URLs — unsuitable for item photos (they can show names, ID cards, faces). Not implemented; a private bucket with signed URLs would be a later, approved phase.                                                                                                                                                                                                          |
| LF-11 | **Retention: the approved SF-09 rule, not a new one** — reports and claims become eligible for deletion 30 days after the festival ends (`festival_settings.festival_ends_at`); nothing is eligible while it is not set. Manual, bounded purge in `/admin/retention` (`cms_count_expired_lost_found`, `cms_purge_lost_found`); claims and history go with their item. The privacy notice draft already states it.                                                                                   |
| LF-12 | Access: a "Lost & Found" link in the footer's Contact column (after Feedback) and on the Contact page. Navbar, Quick Links (OD-09) and homepage unchanged. The page is not indexed by search engines.                                                                                                                                                                                                                                                                                               |
| LF-13 | **Owner decisions pending:** (a) the category list (Phones and electronics; Bags and wallets; ID cards and documents; Keys; Clothing; Jewellery and watches; Books, bottles and stationery; Something else) is a working list; (b) where found items are physically kept and how handovers happen (the site only tracks them); (c) the privacy notice's Lost & Found wording (updated draft, for review).                                                                                           |
| LF-14 | Status: implemented locally; migration `20261217120000_cms_lost_found.sql` written and tested locally (PGlite, including as the service role) — **NOT applied to production**; application deployment pending.                                                                                                                                                                                                                                                                                      |

## 2026-12-10 — Digital certificates (Feature 7)

Owner direction. The admin section `/admin/certificates` and a public verification page
`/verify-certificate`. Status: implemented locally; migration `20261216120000_cms_certificates.sql`
written and tested locally — **NOT applied to production**; application deployment pending. Public
verification stays **unavailable** until every prerequisite is met (today: the privacy notice is not
approved) and the admin turns it on.

| #     | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CE-01 | Admin-issued records only (`/admin/certificates`): participant name, certificate type, event (required for event types; none for Volunteer / Organising committee), issue date (not in the future), and the official source (official PDF / form / owner-confirmed, reference, date) — the same source rule as every other official record. No certificate, signatory, approval or result is invented; nothing is pre-filled. A possible duplicate (same name, type and event) is flagged to the admin. |
| CE-02 | Lifecycle Draft → Issued → Revoked, enforced by the database (`cms_certificate_guard`): every record starts as a draft; once issued, name, type, event, date and source can never change (a mistake = revoke and issue a new one); revoked is final; only drafts can be deleted. `issued_at` / `revoked_at` are set by the database. The admin-only note stays editable.                                                                                                                                |
| CE-03 | Certificate ID `ASH-XXXX-XXXX-XXXX-XXXX`: 16 Crockford base-32 characters from a CSPRNG (80 random bits), generated at creation and unchangeable. Never sequential, never derived from the name or event, so IDs cannot be guessed or enumerated. Typed IDs are normalised (case, spaces, hyphens, O→0, I/L→1).                                                                                                                                                                                         |
| CE-04 | Public `/verify-certificate?code=…` (plain GET form, `noindex`, per request) reveals only: the ID, the participant name, the certificate type, the event and the issue date — and only for **issued** certificates. Revoked → only "this certificate has been revoked" (no name). Drafts and unknown IDs give the same "no issued certificate matches" answer. Never shown: note, source, internal id, timestamps, status of drafts, anything else. No contact details are collected at all.            |
| CE-05 | Every lookup is rate-limited in the database (`cms_public_write_hit`, bucket `certificate-verify`: 20 per keyed-hash IP / 200 on trusted campus networks, 2000 overall, per 10 minutes) **before** the database is read; a limiter or switch error fails closed ("unavailable"). Malformed IDs are answered without any database call. Logs carry error codes only, never the ID or a name. No Turnstile: it is a read, not a write.                                                                    |
| CE-06 | Lookups are not cached, so a revocation applies at once. Only the public columns are selected, filtered to issued / revoked.                                                                                                                                                                                                                                                                                                                                                                            |
| CE-07 | **Publicly disabled until official data and configuration exist.** Verification is available only when the CMS database, `RATE_LIMIT_HASH_SECRET` and an **approved privacy notice** (verification discloses names) are all present **and** the admin's "Public verification" switch is on (default off). Otherwise the page says "Certificate verification is not available yet." and shows no form. Today: unavailable (no approved notice; migration not applied).                                   |
| CE-08 | Only the signed-in administrator can create, edit, issue, revoke or delete records or change the switch (`requireAdmin` on every action and service). The tables have RLS on, no policies, nothing for anon / authenticated; service role only.                                                                                                                                                                                                                                                         |
| CE-09 | Access: a "Verify a certificate" link in the footer's Events column (next to Leaderboard), **only while verification is available**. Navbar, Quick Links (OD-09) and homepage unchanged.                                                                                                                                                                                                                                                                                                                |
| CE-10 | **No certificate files.** Storage was inspected: the only buckets that serve files (`ashwamedh-documents`, `ashwamedh-images`) are public-read, and there are no storage policies or signed-URL path. Certificate PDFs carry personal names, so uploading them there would make them publicly fetchable — not secure. Verification is by record only; certificates are printed / distributed outside the website. Adding files needs a private bucket and signed URLs in a later, approved phase.       |
| CE-11 | **Owner decisions pending:** (a) the certificate type list (Participation; 1st / 2nd / 3rd place; Special mention; Volunteer; Organising committee) is a working list — confirm or correct it; (b) how long certificate records are kept (no purge implemented; deliberately not invented); (c) the privacy notice must mention verification (draft paragraph added for review).                                                                                                                        |
| CE-12 | Status: implemented locally; migration `20261216120000_cms_certificates.sql` written and tested locally (PGlite) — **NOT applied to production**; application deployment pending.                                                                                                                                                                                                                                                                                                                       |

## 2026-12-10 — Feedback (Feature 6)

Owner direction. A public page `/feedback` and the admin section `/admin/feedback`. Status: implemented
locally; migration `20261215120000_cms_feedback.sql` written and tested locally — **NOT applied to
production**; application deployment pending. The public form stays **closed** until every security
prerequisite is met (today: the privacy notice is not approved).

| #     | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| FB-01 | Collected, as the privacy notice draft says: a rating (1 – 5), an optional event and an optional comment (≤ 1000). **No name, contact details or IP address** — so nothing personal can be exposed by design.                                                                                                                                                                                                                                                            |
| FB-02 | Private by default: every entry starts as New and unpublished. The public site never shows unpublished feedback, totals or averages (the average is admin-only).                                                                                                                                                                                                                                                                                                         |
| FB-03 | A comment can be published only if its author ticked a **separate, optional** "may be shown on this website (without any name)" box, it has a comment, and an administrator marked it Reviewed and then published it. The database enforces the same rule.                                                                                                                                                                                                               |
| FB-04 | The author's words are never edited: rating, event, comment and permissions are unchangeable after submission (database trigger). Moderation = status (New, Reviewed, Flagged), an admin-only note, publish / unpublish, delete.                                                                                                                                                                                                                                         |
| FB-05 | The form opens only when `publicWritesStatus()` is available **and** the admin's "Accept feedback" switch is on (default off); both are checked again on every submission.                                                                                                                                                                                                                                                                                               |
| FB-06 | Every submission goes through the existing `guardPublicWrite` with the existing `feedback` limits (5 per IP / 1000 overall per 10 minutes; Turnstile action `feedback`). Nothing is weakened.                                                                                                                                                                                                                                                                            |
| FB-07 | `/feedback` shows published feedback under "What participants said" (at most 30, newest first): stars, comment, event or "The festival", publication date.                                                                                                                                                                                                                                                                                                               |
| FB-08 | Access: a "Feedback" link in the footer's Contact column (under Help Desk) and on the Contact page. Navbar and Quick Links unchanged (OD-09); no homepage section.                                                                                                                                                                                                                                                                                                       |
| FB-09 | **Retention: not decided — deliberately not invented.** The privacy notice draft says "Feedback: [owner to decide]" and its checklist lists it. Since the notice cannot be approved without it, and no public form opens before approval, no feedback can be collected before the decision. Until then nothing is purged automatically; the admin can delete entries one by one. When decided: a retention policy and purge functions in a new migration (as Help Desk). |
| FB-10 | The privacy notice draft now mentions the optional publication of comments, for owner / legal review.                                                                                                                                                                                                                                                                                                                                                                    |

## 2026-12-10 — Help Desk (Feature 5)

Owner direction. A public page `/help-desk` and the admin section `/admin/help-desk`. Status: implemented
locally; migration `20261214120000_cms_help_desk.sql` written and tested locally — **NOT applied to
production**; application deployment pending. The public form stays **closed** until every security
prerequisite of SF-01 … SF-07 is met (today: the privacy notice is not approved).

| #     | Decision                                                                                                                                                                                                                                                            |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HD-01 | `/help-desk` first points to the site's existing help (Emergency Contacts with "call 112", Contact, Events, Venue, Schedule) — no new official information is written for it. Then the request form.                                                                |
| HD-02 | Topics: Registration and participation; Event rules and details; Schedule, venue and directions; Problem with this website; Accessibility support; Something else. Lost & Found stays a separate later phase.                                                       |
| HD-03 | Collected (as the privacy notice draft): name, an e-mail address or phone number (at least one), the event (optional), the message (10 – 2000 characters), plus the consent version and time. Never the IP address.                                                 |
| HD-04 | The form opens only when `publicWritesStatus()` is available (approved notice, Turnstile, rate-limit secret, database, `PUBLIC_WRITES_ENABLED`) **and** the admin's "Accept requests" switch is on (default off). The server checks both again on every submission. |
| HD-05 | Every submission goes through the existing `guardPublicWrite` (honeypot, size, consent, client address, Turnstile, database rate limit `help-desk`: 5 per IP / 200 overall per 10 minutes). No new limits; nothing is weakened.                                     |
| HD-06 | After submitting, the person sees only a reference (`HD-` + 8 characters). There is no public status page or lookup; requests are never shown publicly.                                                                                                             |
| HD-07 | Statuses: New, In progress, Resolved, Closed. The admin keeps a reply / notes field (admin-only) and replies from their own e-mail or phone (`mailto:` / `tel:` links); the site sends no e-mail.                                                                   |
| HD-08 | Retention (SF-09): a request becomes eligible for deletion 90 days after it is resolved or closed; purged manually from Data retention. The admin can also delete a request at once (e.g. spam, or a deletion request).                                             |
| HD-09 | Access: a "Help Desk" link in the footer's Contact column (under Emergency Contacts) and on the Contact page. Quick Links and the navbar stay unchanged (OD-09); no homepage section.                                                                               |

## 2026-12-10 — Leaderboard (Feature 4)

Owner direction. A public page `/leaderboard` and the admin section `/admin/leaderboard`. Status:
implemented locally; migration `20261213120000_cms_leaderboard.sql` written and tested locally — **NOT applied
to production** (needs separate approval); application deployment pending.

| #     | Decision                                                                                                                                                                                                         |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LB-01 | Two separate rankings: individuals and teams. An entrant has a type, a name and an optional affiliation (department / college) — no contact details, no photos.                                                  |
| LB-02 | Points are recorded per entrant **per event** (one result per entrant and event; whole numbers 0 – 100000, each with its official source). Totals and ranks are **calculated**, never stored or set by hand.     |
| LB-03 | Ties use standard competition ranking (1, 2, 2, 4) and are marked "=". Tied rows are listed by name (case-insensitive), then by record id — the order never depends on input order.                              |
| LB-04 | Views: overall, one vertical, or one event (only those with published results); search by name or affiliation keeps the real ranks. Top three are highlighted above the full table (not while searching).        |
| LB-05 | Everything starts hidden: the page switch defaults to off, new entrants and results are drafts. Only published results of published entrants are shown; the admin sees a preview with the public rank beside it. |
| LB-06 | "Results last updated" is the latest change among the rows shown — never a made-up date; nothing shown → no date. Deleting a result does not advance it (known limitation).                                      |
| LB-07 | An entrant with results cannot be deleted (database RESTRICT); results go first. Duplicate entrants (same type, name and affiliation, ignoring case and spacing) and duplicate results are refused.              |
| LB-08 | Access: a "Leaderboard" link in the footer's Events column, only while the page is visible. Quick Links and the navbar stay unchanged (OD-09); no homepage section.                                              |

## 2026-12-10 — Event Countdown (Feature 3)

Owner direction. It implements the countdown recorded as a future requirement (runbook §7,
homepage.md). Status: implemented locally; **no migration** — it reuses
`20261210120000_cms_event_timestamps.sql` (already applied to production); application deployment pending.

| #     | Decision                                                                                                                                                                                                                              |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CD-01 | Festival countdown in the homepage hero, under the tagline rule (no new section). Event countdowns inside the existing event-detail header, under the chips (no new section; not on cards).                                           |
| CD-02 | Driven only by the structured timestamps entered in IST in the admin (Festival Settings → Festival start and end; event editor → Starts / Ends). Never derived from the free-text date / time, which stays the official wording.      |
| CD-03 | No valid start → no countdown (nothing rendered). The repository has no festival date, so repository mode shows none. An unreadable or inverted range is treated as unset.                                                            |
| CD-04 | States: before the start "begins in" / "Starts in" with Days · Hours · Minutes · Seconds; between start and end "is live — ends in" with the remaining time; at / after the end "has concluded" / "This event has ended".             |
| CD-05 | Start without an end: after the start it shows "is live" / "This event has started" without a remaining time, and never "ended" — no end is invented.                                                                                 |
| CD-06 | All times shown in Asia/Kolkata (IST), independent of the visitor's zone. The word "Upcoming" is not used. No entrance animation; the numbers are hidden from screen readers, which get a per-minute summary and the IST start / end. |
| CD-07 | The hero's "Coming Soon →" status (OD-12) is unchanged and stays next to the countdown; replacing it once official launch information exists remains a separate owner decision.                                                       |

## 2026-12-09 — Emergency Contacts

Owner direction (Feature 2). A dedicated public page `/emergency` and the admin section
`/admin/emergency-contacts`. Status (2026-12-09): implemented locally; **production schema applied** —
`20261212120000_cms_emergency_contacts.sql` is applied to the production database and verified read-only;
**application deployment pending** (needs separate approval).

| #     | Decision                                                                                                                                                                                                                                 |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EC-01 | `/emergency` shows **National Emergency Helplines** first (accent frame, "National helpline" badge), then **Festival Emergency Contacts** (neutral frame, "Festival" badge) — the two are never mixed. Each type is grouped by category. |
| EC-02 | Categories — festival: Organising Committee, Security, Medical / First Aid, Help Desk, Venue Emergency Contact, Other; national: National Emergency Response, Police, Fire, Ambulance, Other verified helplines. Fixed order.            |
| EC-03 | Card: category, name / service name, optional designation, phone, optional short description, a large **Call Now** `tel:` link built from the digits only, and an "Official source" link when the source has an https address.           |
| EC-04 | Every contact needs its official source (kind, reference, date). National numbers only from official Government of India sources. Festival numbers only once officially confirmed — none are seeded or assumed.                          |
| EC-05 | Seeded (verified 2026-12-09): 112 National Emergency Number, 100 Police, 101 Fire, 102 Ambulance (NCDC, MoHFW — Emergency Preparedness Checklist) and 108 Emergency Ambulance (National Health Mission, ERS).                            |
| EC-06 | Enable / disable per contact (new contacts start disabled); disabled contacts are never shown. One switch hides the whole section (default: visible). No e-mail addresses; no personal numbers unless officially authorized.             |
| EC-07 | Access: a link in the footer's Contact column (every page) and on the Contact page. Quick Links stay unchanged (OD-09); no new nav item or homepage section.                                                                             |

## 2026-12-09 — Leadership & Team Directory

Owner direction (Priority 1). It extends the OD-09 Team page and replaces the 10.6 rule "no team
photos" (admin-cms.md §10.6). Status (2026-12-09): implemented locally; **production schema applied** —
`20261211120000_cms_team_directory.sql` is applied to the production database and verified read-only;
**application deployment pending** (needs separate approval).

| #     | Decision                                                                                                                                                                                                 |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TD-01 | `/team` shows two visually distinct sections: **Higher Authorities**, always first, then **Ashwamedh Team**. A section without enabled profiles is left out.                                             |
| TD-02 | Authorities follow the hierarchy Principal → Vice Principal → HOD → Faculty Coordinators → other institutional authorities; within one position, the admin's order. The team is grouped by its category. |
| TD-03 | Fields: photo, full name, designation (/ responsibility), department / institution (authorities) or team / department category (team), optional short description (≤ 300), display order.                |
| TD-04 | Photos are allowed **only with a recorded official authorization** per photo (required by the admin form and the database). JPEG / PNG / WebP through the existing media pipeline; 4 : 5 portrait frame. |
| TD-05 | Without a photo the site shows a neutral monogram (initials) — never a stock or placeholder face.                                                                                                        |
| TD-06 | Enable / disable per profile = Published / Draft; disabled profiles are never shown. One switch hides the whole directory (default: visible, as before).                                                 |
| TD-07 | No invented or placeholder people; every profile keeps its official source. No personal phone numbers or email addresses.                                                                                |

## 2026-12-09 — Security and data foundation ("Phase 0" of the seven-feature programme)

Approved owner direction for the foundation the later public forms build on. Not to be confused
with the 2026-10-06 "Phase 0 technical decisions" below. Implemented locally. Status (2026-12-09): its
two migrations (`20261210120000_cms_event_timestamps`, `20261210130000_cms_rate_limits`) are **applied to
the production database** and verified read-only; production secrets and application deployment still
each need separate approval (see runbook §8).

| #     | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SF-01 | Privacy notice: the draft in `docs/privacy/` is for owner and legal review only. `src/data/privacy.ts` stays `null` until it is approved. Until then `/privacy` shows a placeholder and public writes stay off.                                                                                                                                                                                                                                                                                                          |
| SF-02 | Privacy link in the footer (a separate "Legal" list; Quick Links unchanged, OD-09) and, later, on every form.                                                                                                                                                                                                                                                                                                                                                                                                            |
| SF-03 | The notice must not claim that only the website admin can technically access data. The required Hinglish sentence names the administrator interface _and_ the infrastructure operators.                                                                                                                                                                                                                                                                                                                                  |
| SF-04 | Turnstile on every public form; it fails closed; exact hostname allowlist. Production secrets wait for approval.                                                                                                                                                                                                                                                                                                                                                                                                         |
| SF-05 | Rate limits are counted in the database (`cms_rate_limits`), using keyed-hash IP subjects (HMAC with `RATE_LIMIT_HASH_SECRET`; pseudonymised, not anonymous). The key is the full IPv4 address or the IPv6 /64 network, so every device in one /64 shares a budget. Public forms: 5 per 10 minutes per IP and 200 overall per form (feedback: 1000). Configurable in `src/lib/security/limits.ts`.                                                                                                                       |
| SF-06 | Trusted campus networks (`RATE_LIMIT_HIGH_TRUST_NETWORKS`) raise only the per-IP form limit, to 60 (proposed; **D-1 open**). Turnstile, consent and the global limit still apply. Never for admin sign-in. Any invalid entry disables the whole list.                                                                                                                                                                                                                                                                    |
| SF-07 | Client address: `cf-connecting-ip` only in production; `x-real-ip` is never read.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| SF-08 | Admin sign-in: the database limiter on top of the in-memory throttle (union). If the database is unavailable, the in-memory throttle applies alone and `/admin` shows a notice. Known limitations: (1) both the per-client and the global counter use check-then-record, with no atomic reservation, so a concurrent burst can exceed both thresholds before the next request is blocked; (2) the in-memory fallback is isolate-local on Cloudflare Workers, not shared globally. Authentication behaviour is unchanged. |
| SF-09 | Retention is manual only (production: `/admin/retention` only; `npm run cms:purge` is for disposable test projects and refuses production), in bounded batches. A purge reports "complete" only when the measured remaining count is 0. Help Desk: 90 days after closing. Lost & Found: 30 days after the festival.                                                                                                                                                                                                      |
| SF-10 | Event and festival times are entered as IST `datetime-local` values and stored as `timestamptz`. Free-text date and time remain the display source. The admin sees a non-blocking warning when they conflict.                                                                                                                                                                                                                                                                                                            |
| SF-11 | A restore whose revision has no timestamp keys keeps the current timestamps. Concurrency tests run only against a disposable project, never production. Every live test and `cms:purge` go through one fail-closed guard (`TEST_SUPABASE_*` from the shell only, an explicit project ref, production refused).                                                                                                                                                                                                           |

## 2026-12-09 — Sponsors & Partners (OD-17)

Owner decision. It extends OD-11 (homepage composition) and replaces "Sponsors ON HOLD" for the
_system_ only: sponsors themselves still appear only once official sponsors are entered. Full wording:
[docs/ux/owner-decisions.md](../ux/owner-decisions.md) (OD-17).

| #     | Decision                                                                                                                       |
| ----- | ------------------------------------------------------------------------------------------------------------------------------ |
| SP-01 | Public placement: a homepage section after the Venue / Campus Map preview and before the Footer. No Sponsors page or nav link. |
| SP-02 | Categories are fully dynamic: the admin creates, edits, reorders, enables / disables and deletes them. None are seeded.        |
| SP-03 | Optional light logo plate per sponsor, controlled from the admin.                                                              |
| SP-04 | Logo formats: JPEG, PNG and WebP only. No SVG.                                                                                 |
| SP-05 | No fake, placeholder or invented sponsor records. Every sponsor needs its official source.                                     |

Unchanged: the rest of the OD-11 order; master prompt §7 "DO NOT create fake sponsors".

## 2026-12-09 — OD-06 Campus Navigator embed

Owner decision. It extends the OD-06 exception; the rest of OD-06 is unchanged. Full wording:
[docs/ux/owner-decisions.md](../ux/owner-decisions.md).

| Date       | Decision                                                                                                                                                                                                                                                                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-10-10 | Exception approved: `/venue` links out to the existing PCE Campus Navigator (`src/data/venue.ts`) in a new tab.                                                                                                                                                                                                                                                        |
| 2026-12-09 | The Navigator is **embedded** in the shared Campus Map section on the homepage and `/venue`. It stays a separate, independently hosted application — not merged into or rebuilt inside Ashwamedh. "Open Campus Navigator" (new tab) remains available as the fallback and full-app experience. Embedding depends on the Navigator's response headers allowing framing. |

Unchanged: Ashwamedh adds no invented campus locations, event pins, labels or legend.

## 2026-10-10 — Inventory correction (AI & DS)

Owner correction. It takes precedence over master prompt §6 and replaces D3 below.

| #      | Decision                                                                                                                                                                                                                                               |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| INV-01 | Technomedh adds **Short Film Making** (`short-film-making`, department AI & DS), last in the Technomedh order — 15 Technomedh, 15 Cultural, 11 Sports, 41 in total. No details are entered for it: everything TBA, registration "not-open", no source. |
| INV-02 | The AI & DS Cultural event stays **Debate** (`debate`), unchanged — the owner confirmed it is the "Debate Competition" referred to; no second event is added.                                                                                          |

## 2026-10-08 — Phase 7.6 (Official content / registration workflow correction)

Owner corrections after the Phase 7 checkpoint (8714fb1). They take precedence over master prompt §6 and
over the earlier entries below where they conflict.

| #      | Decision                                                                                                                                                                                                                                                                                                                                                              |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C7.6-1 | Actual registration workflow: Google Forms are not publicly open. Students read the event page (details, guidelines PDF, coordinator); each department/HOD shortlists about 2–5 students, who complete the controlled Google Form. The detail page shows a fixed "Registration process" note about departmental shortlisting while registration is not publicly open. |
| C7.6-2 | The primary CTA keeps "Registration Opening Soon" by default. "Register Now" still needs `status: "open"` plus a valid Google Form link (D7-1, D7-3), and `"open"` is set only when the official source says the event takes public registration. Phase 7 URL validation is unchanged.                                                                                |
| C7.6-3 | The event PDF is presented as the guidelines PDF: "View Guidelines PDF" / "Guidelines PDF Coming Soon" (rules unchanged, D7-8). Coordinator details only as officially supplied.                                                                                                                                                                                      |
| C7.6-4 | No ASHWAMEDH 2026 event has prize information: `prizePool` and `prizeDetails` are removed from the data model, the "Prize Pool" chip and the "Prizes" tab are removed from event detail (five chips, five tabs).                                                                                                                                                      |
| C7.6-5 | Sports adds **Tug of War** (`tug-of-war`, no department), last in the Sports order — 11 Sports events, 40 in total. No details are entered for it.                                                                                                                                                                                                                    |

## 2026-10-08 — Phase 7 (Registration Integration) — owner decisions

Approved after the Phase 7.1 registration architecture audit:

| #    | Decision                                                                                                                                 |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| D7-1 | Registration links: HTTPS only, and only official Google Forms — `https://docs.google.com/forms/…` or `https://forms.gle/…`.             |
| D7-2 | Invalid or inconsistent registration data fails the build; the display layer also falls back defensively to "Registration Opening Soon". |
| D7-3 | Registration is open only when `status` is `"open"` **and** a valid registration link exists.                                            |
| D7-4 | No "Completed" state in Phase 7; conflicting documentation is corrected.                                                                 |
| D7-5 | Registration deadline is free text, shown only while registration is open; no automatic closing.                                         |
| D7-6 | Provenance stays the existing entry-level `ContentSource`; no separate registration source field.                                        |
| D7-7 | Cultural Night registration stays out of Phase 7 (OD-14).                                                                                |
| D7-8 | Event PDF links use the same safe-URL pattern: HTTPS URLs, or site paths under `/docs/` (files in `public/docs/`).                       |
| D7-9 | Registration and PDF values are trimmed; blank values become `null`.                                                                     |

Implementation notes:

| #   | Note                                                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | `buildEvent()` validates registration and PDF data (`src/lib/safe-url.ts`): a disallowed `registrationLink` or `pdf`, or `status: "open"` without a valid link, fails the build. Supersedes Phase 6 note E4. |
| R2  | `registrationState()` / `pdfState()` re-check links before rendering; anything unsafe falls back to "Registration Opening Soon" / "Event PDF Coming Soon".                                                   |
| R3  | Listing pages pass only `{ slug, name }` to the client "Jump to event" menu, so registration and PDF data are never serialised into listing pages.                                                           |
| R4  | No registration URLs are in the data yet; `details.ts` stays empty until official forms arrive. Authoring rules: `docs/content/event-data.md` §3.                                                            |

## 2026-10-07 — Phase 6 (Event/Data Architecture)

Owner-approved decisions (P6-1 … P6-7, as recommended in the Phase 6 plan):

| #    | Decision                                                                                                                                                            |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P6-1 | The event key is an explicit `slug` (replaces the derived `id`).                                                                                                    |
| P6-2 | `eligibility` is a list of paragraphs (`string[]`), like `description`.                                                                                             |
| P6-3 | `participation` (`individual` / `team` / `individual-or-team`) is an explicit field, stated by the official source. It is never derived from the team-size wording. |
| P6-4 | Every official details entry records its source (`ContentSource`: kind, reference, date). Enforced by type, at compile time and at build time.                      |
| P6-5 | Legacy-slug redirect mechanism is implemented now with zero entries; a former slug is added only after an official rename.                                          |
| P6-6 | Dates and times stay free-text official wording; structured dates wait for the official schedule.                                                                   |
| P6-7 | No schedule day tabs (`scheduleDays`) in Phase 6 — no UI without official data.                                                                                     |

Implementation notes:

| #   | Note                                                                                                                                                                                                                                                                                   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | Event data lives in `src/data/events/`: `inventory.ts` (39 frozen identities, explicit slugs, fixed order), `details.ts` (official details by slug — empty), `build.ts` (`buildEvent()`), `slugs.ts` (slug index and redirects), `index.ts` (public API, import path `@/data/events`). |
| E2  | All 39 slugs equal the slug rule applied to the official names (unchanged URLs). A frozen snapshot test locks slug, name, vertical, department and order.                                                                                                                              |
| E3  | `prize` split into `prizePool` (Prize Pool chip) and `prizeDetails` (Prizes tab); `coordinator` renamed `coordinators`. The UI reads `EventRecord`; the old `FestEvent` type is removed.                                                                                               |
| E4  | Registration fields (`registrationLink`, `registrationDeadline`, `status`) pass through unchanged and are not validated — Phase 7.                                                                                                                                                     |
| E5  | Redirects: a former slug is prerendered and answers **308** with `location: /events/<slug>` (verified on `next start`). The static HTML also carries Next's client-side redirect marker for static hosting. Re-verify on the final host once hosting is decided (D6).                  |
| E6  | Authoring guide: [docs/content/event-data.md](../content/event-data.md).                                                                                                                                                                                                               |

## 2026-10-07 — Phase 4 (High-fidelity UI) — implementation notes, pending review

| #   | Note                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I1  | Tokens implemented centrally in `src/styles/tokens.css` (Tailwind v4 `@theme`); context accent via `data-vertical`.                                                                                                                                                                                                                                                                                                   |
| I2  | DS-05: `public/logos/ashwamedh-logo-trimmed.png` created by removing only alpha = 0 pixels (450 × 450 → 406 × 197; verified 0 non-transparent pixels removed, 0 pixel mismatches). Original file unchanged.                                                                                                                                                                                                           |
| I3  | DS-06: the Ashwamedh logo is never rendered wider than 203 CSS px; the hero reserves the reference logo area. Logos are served `unoptimized` (no server-side resizing).                                                                                                                                                                                                                                               |
| I4  | App icon `src/app/icon.png` is a byte-identical copy of the original Ashwamedh logo.                                                                                                                                                                                                                                                                                                                                  |
| I5  | Motion uses CSS only (hero entrance once, hover/focus, logo crossfade, menu, tab indicator); no Motion library dependency was needed.                                                                                                                                                                                                                                                                                 |
| I6  | Only new runtime dependency: `lucide-react` (icons).                                                                                                                                                                                                                                                                                                                                                                  |
| I7  | Visual review fixes (owner-approved): desktop navbar from 1280 px (`xl`) instead of 1024 px; varied hero skyline with grounded window lights; schedule in a surface panel with "Releasing Soon" in brand accent; stronger Cultural Night title tint and beams; calmer plan-view venue map (dot grid + contour rings, no geography); more event-art variety; quieter listing header motif; brighter Cultural card art. |

## 2026-10-06 — Phase 3 owner decisions (DS-01 … DS-08)

Full wording: [docs/design-system/owner-review.md](../design-system/owner-review.md).

| ID    | Status              | Decision                                                                                                                                                                                                                                      |
| ----- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DS-01 | LOCKED              | Rajdhani + Inter                                                                                                                                                                                                                              |
| DS-02 | PROVISIONAL         | Ember `#F08A3C` is a provisional, reference-derived accent, not the official brand colour                                                                                                                                                     |
| DS-03 | LOCKED (functional) | Four vertical accents kept for differentiation; may be superseded by official 2026 branding                                                                                                                                                   |
| DS-04 | LOCKED              | PCE logo completely unmodified; light plate approved                                                                                                                                                                                          |
| DS-05 | APPROVED            | Transparent whitespace around the Ashwamedh logo may be trimmed; artwork never altered                                                                                                                                                        |
| DS-06 | REQUIRED DEPENDENCY | No upscaling, tracing, vectorising or artificial enlargement; official high-res logo (SVG preferred) required for the final large hero logo. Phase 4 is not blocked: current logo usable within native sharpness limits (≤ 203 CSS px on 2×). |
| DS-07 | LOCKED              | Field-based multi-colour chip system (three tokenised tones), following the reference                                                                                                                                                         |
| DS-08 | LOCKED              | Hero side word stacks hidden on mobile                                                                                                                                                                                                        |

Standing rule: the reference image is not simplified for system consistency when it uses intentional variation.

**Phase 3 is LOCKED (2026-10-06).**

## 2026-10-06 — Phase 3 (Design System) — documentation (locked)

| #   | Decision                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | Design system documented in [docs/design-system/](../design-system/README.md); implemented in Phase 5 as one central token file.              |
| S2  | Palette measured from the locked reference image, **not** derived from the Ashwamedh logo. Brand accent (ember) is provisional and swappable. |
| S3  | Context-accent model: components use `accent.*`, resolving to brand globally or to the vertical via `data-vertical`.                          |
| S4  | Text on accent fills is always dark (white fails contrast on every accent).                                                                   |
| S5  | Owner decisions DS-01 … DS-08 — see above.                                                                                                    |

## 2026-10-06 — Phase 2 owner decisions LOCKED

All 16 decisions (OD-01 … OD-16) are locked and authoritative. Full wording: [docs/ux/owner-decisions.md](../ux/owner-decisions.md).

| ID    | Locked decision (summary)                                                                                                          |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------- |
| OD-01 | Official name "Business Ideathon"                                                                                                  |
| OD-02 | Official name "Project Competition"                                                                                                |
| OD-03 | Hackathon description / team format stay `null` / Coming Soon                                                                      |
| OD-04 | Schedule day count TBA; no day tabs                                                                                                |
| OD-05 | Schedule venues TBA; reference venue names never used                                                                              |
| OD-06 | Abstract map allowed; no invented pins, locations, labels or legend (Campus Navigator exception: see 2026-12-09 entry)             |
| OD-07 | Reference taglines are not official copy; copy areas stay placeholders / Coming Soon                                               |
| OD-08 | Social icons hidden until official handles                                                                                         |
| OD-09 | Gallery and Team kept in navbar; Coming Soon pages                                                                                 |
| OD-10 | Campus Map not a navbar item; `/venue` is the access point                                                                         |
| OD-11 | Homepage keeps Schedule, Cultural Night and Venue previews                                                                         |
| OD-12 | "Coming Soon" CTA non-clickable / disabled until official launch info                                                              |
| OD-13 | Logo transition approved: PCE (hero) → Ashwamedh (sticky / inner pages); logos unmodified                                          |
| OD-14 | Cultural Night "What's On": Group Dance, Singing, Solo Dance, Inauguration / Stage Performances; no public registration by default |
| OD-15 | "Events" = plain link to `/events`, no dropdown                                                                                    |
| OD-16 | Listing cards show department                                                                                                      |

OD-12 clarification (locked): the hero "Coming Soon →" follows the same rule as the navbar "Coming Soon". Both are
disabled and non-clickable, "Scroll to explore" stays functional, and there are no fake redirects or placeholder
destinations.

**Phase 2 is LOCKED (2026-10-06).**

## 2026-10-06 — Phase 2 (UX / IA) documentation

| #   | Decision                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | Reference image stored as `docs/ux/reference/ashwamedh-final-ui-reference.jpg` (renamed from `.png.jpg`; it is a JPEG). D1 resolved.                                                                          |
| P2  | Reference image = source of truth for UX structure and visual hierarchy only, **not** for official content.                                                                                                   |
| P3  | Routes: `/`, `/events`, `/technomedh`, `/cultural`, `/sports`, `/events/[slug]`, `/cultural-night`, `/schedule`, `/venue`, `/gallery`, `/team`, `/about`, `/contact`. Supersedes `/events/[vertical]/[slug]`. |
| P4  | Placeholder vocabulary limited to TBA (facts), Coming Soon (content blocks), Registration Opening Soon (registration CTA only).                                                                               |
| P5  | Owner decisions OD-01 … OD-16 — locked, see above.                                                                                                                                                            |

## 2026-10-06 — Pre-Phase 0 corrections

| #   | Decision                                                                                                                                                                                                          |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | The locked UI/UX reference image is the visual source of truth. It must be stored at `docs/ux/reference/` so it is available to every contributor and tool. **Status: not yet in the repository.**                |
| D2  | No generic or invented event descriptions. Until official information arrives, `description` and every other unavailable field stays `null` and renders as an appropriate TBA / Coming Soon state.                |
| D3  | ~~No AI & DS Technomedh event.~~ **Superseded by INV-01 (2026-10-10):** the official update added Short Film Making (AI & DS).                                                                                    |
| D4  | Event dates are not finalized, so nothing is labelled "Upcoming". Use "Featured Events" only if needed, with currently known official event names only. Schedule shows "Schedule Releasing Soon".                 |
| D5  | No stock photography presented as real Ashwamedh events. Until official imagery arrives, only intentional abstract/graphic placeholders are used.                                                                 |
| D6  | `NEXT_PUBLIC_SITE_URL` stays configurable; hosting and domain are not decided.                                                                                                                                    |
| D7  | The "7 homepage sections" list is not an absolute rule. The locked reference image and its composition are the source of truth: no unnecessary sections, but no distorting the design to satisfy a section count. |

## 2026-10-06 — Phase 0 technical decisions

| #   | Decision                                                                                                   | Reason                                                                                                                                               |
| --- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | Next.js 16 App Router, all pages statically generated                                                      | Fast, SEO-friendly, no server needed for current scope.                                                                                              |
| T2  | Tailwind CSS v4 with tokens in one CSS file (Phase 3)                                                      | Branding is not final; rebrand must be a one-file change.                                                                                            |
| T3  | Unknown content is `null` in data, never a `"TBA"` string                                                  | One display helper decides the placeholder wording; data can never contain fake values.                                                              |
| T4  | `@types/node` pinned to v24                                                                                | Matches the Node 24 runtime; required by Vitest 5.                                                                                                   |
| T5  | `motion` and `lucide-react` installed when first used (Phase 5)                                            | No unused dependencies.                                                                                                                              |
| T6  | Testing Library / jsdom / Playwright added when component and E2E tests begin                              | Phase 0 only tests pure TypeScript helpers.                                                                                                          |
| T7  | `npm audit` reports 5 high-severity issues in the ESLint dev toolchain (`braces` via `eslint-config-next`) | Dev-only, not shipped to users. `npm audit fix --force` would downgrade to Next 14, so it is not applied; revisit when `eslint-config-next` updates. |
