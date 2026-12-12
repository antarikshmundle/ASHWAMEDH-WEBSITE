# Inner Page Structures

Supports the sitemap ([sitemap-and-routes.md](sitemap-and-routes.md)) for pages not covered in
[event-discovery.md](event-discovery.md). Every page uses the shared sticky navbar and footer.
Tags: **[A]** reference · **[B]** confirmed · **[C]** TBA · **[OD-xx]** locked owner decision
([owner-decisions.md](owner-decisions.md)).

## `/events` — Events overview

Same content as homepage H2 (panel 03) as a standalone page: heading + four vertical cards. `h1` "Events".
Target of the plain "Events" nav link (OD-15). No additional sections.

## `/cultural-night` — Cultural Night (panel 07)

| Order | Block     | Content                                                                                                                                                      | Status                    |
| ----- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| 1     | Hero      | `h1` "Cultural Night" + tagline area (reference text not used)                                                                                               | [A], OD-07                |
| 2     | Day cards | Day 1 — TBA · Day 2 — TBA                                                                                                                                    | [B] two nights, [C] dates |
| 3     | What's On | Exactly these confirmed components: **Group Dance · Singing · Solo Dance · Inauguration / Stage Performances**. No performer names, times or day assignment. | [B], OD-14                |

- **No public registration** on this page (OD-14). A registration CTA is added only if organisers provide an
  official process/form.
- No other blocks.

## `/schedule` — Schedule (panel 06)

| Order | Block    | Content                                                                                                                                                | Status                       |
| ----- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| 1     | Header   | `h1` "Event Schedule", status line "Schedule Releasing Soon"                                                                                           | [A], D4                      |
| 2     | Day tabs | **Not shown** until the official number of days is confirmed                                                                                           | OD-04                        |
| 3     | Rows     | Icon · time · title · venue. Today: Inauguration Ceremony, Technomedh Events, Cultural Events, Sports Events, Cultural Night — time `TBA`, venue `TBA` | [B] titles, [C] times, OD-05 |

Rows link to the matching vertical page or `/cultural-night`. Reference venue names are never used (OD-05).

## `/venue` — Venue / Campus map (panel 08)

The access point for campus/venue information (OD-10). Reached from the homepage Venue preview, event
Venue tabs and the Contact page; not a navbar or footer item.

| Order | Block  | Content                                                                              | Status          |
| ----- | ------ | ------------------------------------------------------------------------------------ | --------------- |
| 1     | Header | `h1` "Campus Map" + sub-line area (reference text not used)                          | [A], OD-07      |
| 2     | Map    | Embedded PCE Campus Navigator (iframe); **no** own pins, locations, labels or legend | OD-06 exception |
| 3     | Action | "Open Campus Navigator" — primary CTA, external, new tab (`src/data/venue.ts`)       | OD-06 exception |

A location legend is added only when official locations are provided. The map area embeds the existing
PCE Campus Navigator (separate, independently hosted project), and the primary CTA opens it in full in a
new tab; event venues are not mapped to it. "View Campus Map" is not shown here (homepage only). There is
no status line or map-loading fallback message.

## `/about` — About

No reference panel. Minimal, confirmed-facts-only page:

- `h1` "About ASHWAMEDH" — ASHWAMEDH 2026 is the flagship annual college festival of Priyadarshini College of
  Engineering (PCE), Nagpur; the four verticals with links.
- About PCE — college name, Nagpur, PCE logo (unaltered).
- Any longer history/vision text requires official copy (Phase 1).

## `/contact` — Contact

- `h1` "Contact"; Phone · WhatsApp · Email — `TBA` (same items as footer).
- Link to `/venue` for campus/venue information (OD-10).
- No contact form (no backend). No social links until official handles exist (OD-08).

## `/gallery` — Gallery (OD-09)

- `h1` "Gallery" + "Gallery coming soon." No stock or reference imagery.

## `/team` — Organising committee (OD-09) / Leadership & Team Directory (TD-01 … TD-07)

- `h1` "Team" + "Organising committee will be announced." No placeholder people — while the directory is
  hidden or has no enabled profiles.
- Once profiles are enabled: `h2` "Higher Authorities" first (larger portrait cards, accent frame; by position:
  Principal, Vice Principal, HOD, Faculty Coordinators, others), then `h2` "Ashwamedh Team" with an `h3` per
  team / department category (compact cards). Each card: photo in a 4 : 5 frame (or a neutral monogram),
  name, designation, department / category (authorities), optional short description. A section without
  profiles is left out. No contact details.
- Loading: neutral card outlines (no names, no faces). Error: the site error page ("Something went wrong").

## `/emergency` — Emergency Contacts (EC-01 … EC-07)

- `h1` "Emergency Contacts". Reached from the footer's Contact column (every page) and the Contact page.
- `h2` "National Emergency Helplines" first (shield icon, accent-framed cards, "National helpline" badge),
  then `h2` "Festival Emergency Contacts" (neutral cards, "Festival" badge); an `h3` per category. Each card:
  category, name, optional designation, phone, optional description, a full-width **Call Now** button
  (`tel:`) and, where the source has an https address, an "Official source" link.
- No festival contacts yet → "Festival emergency contacts will be announced." (no placeholder contacts).
  Section hidden by the admin → "Emergency contacts will be published here." Contacts unreadable → the
  verified national helplines plus a notice to call 112 in a life-threatening emergency.
- Loading: neutral card outlines (no names, no numbers).

## `/leaderboard` — Leaderboard (LB-01 … LB-08)

- `h1` "Leaderboard". Reached from the footer's Events column, only while the admin has made it visible.
- "Results last updated …" (IST) from the data shown, then the controls: Individual / Team switch (only
  when both have results), "Show" (Overall, a vertical, or an event — only those with results), search.
- "Top three" cards (rank 1 accent-framed) when not searching, then the full table (caption, column
  headers: Rank, Participant / Team, Results (hidden on small screens), Points). Ties show "=" before the rank. Search keeps the real ranks; no
  match → a short message.
- Hidden or not set up → "The leaderboard will be published once official results are announced."
  Nothing published → "No results have been published yet." Unreadable → an error notice. No contact
  details, notes or sources are ever shown.
- Loading: neutral outlines (no names, ranks or points). No animation.

## `/help-desk` — Help Desk (HD-01 … HD-09)

- `h1` "Help Desk". Reached from the footer's Contact column and the Contact page.
- `h2` "Find help": link cards to Emergency Contacts (accent frame; "In a life-threatening emergency, call
  112."), Official contacts, Events, Venue and campus, Schedule.
- `h2` "Send a help request": while the form is closed (security prerequisites not met, or the admin's
  switch off) → "Online help requests are not open yet. Please use the official contacts on the Contact
  page." Open → topic, name, e-mail, phone (one of the two), optional event (grouped by vertical), message,
  consent checkbox (unticked) with the privacy link, Turnstile, "Send request". Errors appear per field and
  in an alert; values stay. Success → only the reference.
- No request or personal data is ever shown on the public site.

## `/feedback` — Feedback (FB-01 … FB-10)

- `h1` "Feedback". Reached from the footer's Contact column and the Contact page.
- `h2` "Share your feedback": what it is for, that it is private, a link to the Help Desk for questions.
  Closed → "Online feedback is not open right now. For questions or problems, please use the Help Desk."
  Open → rating (five labelled radio options), "About" (the festival in general or an event, grouped by
  vertical), optional comment, a separate optional "may be shown on this website" box (unticked), privacy
  consent (unticked), Turnstile, "Send feedback". Success → a thank-you only.
- `h2` "What participants said" — only when something is published: cards with stars (read as "Rated N
  out of 5"), the comment, the event or "The festival", the date. Never names (none are collected).

## `/lost-found` — Lost & Found (LF-01 … LF-14)

- `h1` "Lost & Found". Reached from the footer's Contact column and the Contact page; never indexed.
- Intro: listings show only a general description and area; claims are checked before handover.
- `?claim=<id>` (from a card): a highlighted section `h2` "Claim: …" / "I found: …" with the item's
  category, area and date, then the claim form (or the closed notice). Unknown / returned → "This item is
  not available".
- Search (`role="search"` GET form): text, Type, Category, Status, "Search", "Clear"; a count
  (`role="status"`).
- `h2` "Lost items" and `h2` "Found items" (one hidden by the Type filter): cards with title, status
  chip (text, not colour alone), category, approximate location, date, safe description, and — while
  submissions are open and the item is not returned — "This is mine" / "I found this". Empty → "No items
  are listed right now."
- `h2` "Report a lost or found item": the form (lost / found, item, category, location, date,
  description, name, e-mail / phone, consent, Turnstile) or the closed notice. Success → the reference only.

## `/verify-certificate` — Verify a certificate (CE-01 … CE-12)

- `h1` "Verify a certificate". Reached from the footer's Events column, only while verification is
  available; never indexed.
- Unavailable → "Certificate verification is not available yet." and no form.
- Available → a short explanation, a GET form ("Certificate ID", format hint, "Verify"), then the result
  (`role="status"`): genuine → ID, Awarded to, Certificate, Event (if any), Issued on; revoked → the ID and
  "revoked" only; no match / malformed / too many checks / unavailable → one plain sentence.

## 404

- Short message, links to Home and Events.
