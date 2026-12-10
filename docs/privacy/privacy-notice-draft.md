# Privacy notice — DRAFT (FOR OWNER REVIEW)

> **DRAFT — FOR OWNER REVIEW. NOT APPROVED. NOT LEGAL ADVICE. NOT PUBLISHED.**
>
> - This text is a working draft prepared for the owner and for legal review (alignment with
>   India's Digital Personal Data Protection Act, 2023 must be checked by a qualified reviewer).
> - It is **not** shown on the website. `src/data/privacy.ts` keeps `privacyNotice = null`, so
>   `/privacy` says the notice is being finalised and **every public form stays disabled**.
> - Items in [square brackets] must be supplied by the owner. Nothing in brackets may be guessed.
> - Only the owner's approved, legally reviewed final text may be copied into `src/data/privacy.ts`.

---

**Privacy Notice — ASHWAMEDH 2026 website** (Version [draft-4], effective [date])

**Who we are.** This website is run by the ASHWAMEDH 2026 organising committee of [official
college name]. Privacy contact: [name / official email — owner to provide].

**What this notice covers.** The forms on this website: Help Desk queries, event feedback, and
Lost & Found reports and claims, and certificate verification. Event registration
uses external forms with their own terms and is not covered here.

**What we collect, and why.**

- _Help Desk:_ your name, an email address or phone number, the event (optional) and your
  message — only to answer your query.
- _Feedback:_ a rating, the event (optional) and an optional comment; no name or contact details
  are asked for — to improve events. Only if you tick a separate, optional box, the organisers may
  show your comment and rating on this website (without any name) after reviewing it; you can ask
  for it to be removed at any time. [Owner / legal reviewer: confirm this publication wording —
  added for Feature 6, 2026-12-10.]
- _Certificate verification:_ we keep a record of each certificate we issue — the participant's
  name, the certificate type, the event and the issue date, with a certificate ID. Anyone who enters a
  valid certificate ID on this website sees that name, certificate type, event and issue date, so that
  the certificate can be checked; nothing else is shown, and no contact details are collected. Revoked
  certificates show only that they were revoked. Each check is rate-limited as described below.
  [Owner / legal reviewer: confirm this wording and the basis for showing names — added for Feature
  7, 2026-12-10.]
- _Lost & Found:_ when you report an item — what it is, its category, where and when it was lost or
  found, a description, and your name and email address or phone number; when you claim an item or
  say you found one — your name, email address or phone number and the details you give. Used only
  to reunite items with their owners. Your name, contact details and exact description are **never**
  shown publicly: if the organisers list an item, the website shows only a short general description
  they write, the category, an approximate area, the date and whether it is open, claimed or
  returned. The organisers keep a record of status changes and handovers (without personal details).
  No photos are collected. [Owner / legal reviewer: confirm this wording — added for Feature 8,
  2026-12-10.]

**Abuse prevention and IP addresses.**

- To limit repeated submissions, this website's database stores a keyed hash (HMAC) of your IP
  address, never the raw address. For IPv6 the hash covers your network prefix (/64), not the full
  address.
- This is **pseudonymisation, not anonymisation**. Whoever holds the secret key could recompute the
  hash for a known address, so we treat it as personal data.
- Cloudflare, our hosting provider, processes your IP address to deliver the website. Cloudflare
  Turnstile, which blocks automated spam, also receives it: when you submit a form, we send your IP
  address to Cloudflare with the verification request.
- Cloudflare handles this data under its own terms and privacy policy, including how long it keeps
  it. [Owner / legal reviewer: confirm the applicable Cloudflare terms; do not state provider
  retention periods here unless verified.]

**Who can access it.** Website ke administrator interface ka access ek password-protected
administrator account tak restricted hai. Database aur hosting infrastructure ko authorised service
operators bhi technically process kar sakte hain.

_(English, for review:)_ Access to the website's administrator interface is restricted to a single
password-protected administrator account, held by [role — owner to confirm who holds it]. The
authorised operators of the database and hosting infrastructure — our service providers
Supabase (database) and Cloudflare (hosting and Turnstile) — can also technically process this
data on our behalf. We do not sell your data or use it for advertising.

**How long we keep it.**

- Help Desk queries: become eligible for deletion 90 days after the query is closed.
- Lost & Found reports and claims: become eligible for deletion 30 days after the festival ends.
- Feedback: [owner to decide].
- Certificate records: [owner to decide].
- Rate-limit records (keyed hashes): become **eligible for deletion** one hour after their time
  window ends. They are actually deleted only when an administrator manually runs the website's
  purge tool.

Deletion is **not automatic**. All deletions above are carried out manually by an administrator,
using the website's retention tools. Records can therefore remain stored for some time after they
become eligible, until the next purge is run. [Owner: decide how often the purge will be run, for
example weekly during the festival period, and state it here once decided.]

**Your choices.** Submitting a form is voluntary; you give consent by ticking the checkbox on each
form. To access, correct or delete your data, or to withdraw consent, contact [privacy contact].
We aim to respond within [timeframe].

**Changes.** If this notice changes, we will update the version and date above, and forms will ask
for consent to the new version.

---

## Review checklist (not part of the notice)

- [ ] Official college name
- [ ] Privacy contact (name / official email)
- [ ] Who holds the single administrator account
- [ ] Response timeframe
- [ ] Feedback retention period
- [ ] Certificate records: retention period and verification wording
- [ ] Lost & Found wording (public listing, claims, handover records)
- [ ] How often the manual purge will be run
- [ ] Cloudflare terms / data-processing wording checked (no unverified provider retention periods)
- [ ] Legal review completed (DPDP Act 2023 alignment)
- [ ] Owner approval recorded in `docs/requirements/decisions-log.md`
