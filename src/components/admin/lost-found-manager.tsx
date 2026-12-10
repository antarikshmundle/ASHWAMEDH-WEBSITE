"use client";

import { useId, useMemo, useState } from "react";
import {
  approveLostFoundItemAction,
  deleteLostFoundClaimAction,
  deleteLostFoundItemAction,
  saveLostFoundNoteAction,
  setLostFoundAcceptingAction,
  setLostFoundModerationAction,
  setLostFoundStatusAction,
  updateLostFoundClaimAction,
} from "@/app/admin/lost-found/actions";
import {
  ResultMessage,
  formObject,
  primaryButton,
  secondaryButton,
  useCollectionAction,
} from "@/components/admin/collection-ui";
import { Section, SelectField, TextAreaField, TextField } from "@/components/admin/fields";
import {
  CLAIM_STATUSES,
  CLAIM_TRANSITIONS,
  ITEM_STATUSES,
  LOST_FOUND_CATEGORIES,
  LOST_FOUND_LIMITS,
  MODERATION_STATES,
  REPORT_TYPES,
  claimStatusLabel,
  itemStatusLabel,
  lostFoundCategoryLabel,
  moderationLabel,
  reportTypeLabel,
} from "@/lib/lost-found";
import type {
  AdminLostFoundClaimView,
  AdminLostFoundItemView,
  AdminLostFoundSettingsView,
} from "@/types/admin-lost-found";

/**
 * Lost & Found admin (Feature 8): the switch (with the security prerequisites it depends on and the
 * retention rule), then every report — its private details, the public listing text, item status,
 * note, claims with verification and handover, the audit trail, delete. Destructive and final steps
 * ask for confirmation.
 */
export function LostFoundManager({
  settings,
  items,
}: {
  settings: AdminLostFoundSettingsView;
  items: AdminLostFoundItemView[];
}) {
  return (
    <>
      <AcceptingSwitch settings={settings} />
      <Items items={items} />
    </>
  );
}

function AcceptingSwitch({ settings }: { settings: AdminLostFoundSettingsView }) {
  const { pending, result, run } = useCollectionAction();
  const ready = settings.missing.length === 0;
  return (
    <Section
      title="Public reports and claims"
      description={
        settings.accepting
          ? ready
            ? "On: /lost-found accepts reports and claims."
            : "On, but the forms stay closed until the security set-up below is complete."
          : "Off: /lost-found shows a notice instead of the forms. Approved items stay listed."
      }
    >
      {!ready && (
        <div role="note" className="rounded-md border border-line-control bg-surface-2 px-4 py-3">
          <p className="type-body-sm text-fg">
            Public submissions are disabled until every security prerequisite is met:
          </p>
          <ul className="mt-2 list-disc pl-5 type-body-sm text-fg-secondary">
            {settings.missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="type-body-sm text-fg-muted">{settings.retention}</p>
      {settings.version === null ? (
        <p role="alert" className="type-body-sm text-fg">
          The Lost &amp; Found setting is missing in the database. Re-apply the Lost &amp; Found
          migration.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(() => setLostFoundAcceptingAction(!settings.accepting, settings.version))
            }
            className={settings.accepting ? secondaryButton : primaryButton}
          >
            {settings.accepting ? "Stop accepting reports and claims" : "Accept reports and claims"}
          </button>
          <ResultMessage result={result} success="Saved." />
        </div>
      )}
    </Section>
  );
}

const all = (label: string) => ({ value: "", label });
const MODERATION_FILTERS = [all("All reviews"), ...MODERATION_STATES];
const TYPE_FILTERS = [all("Lost and found"), ...REPORT_TYPES];
const STATUS_FILTERS = [all("All statuses"), ...ITEM_STATUSES];

function Items({ items }: { items: AdminLostFoundItemView[] }) {
  const ids = useId();
  const [moderation, setModeration] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter(
      (i) =>
        (!moderation || i.moderation === moderation) &&
        (!type || i.type === type) &&
        (!status || i.status === status) &&
        (!q ||
          [i.reference, i.title, i.publicTitle ?? "", i.reporterName, i.location]
            .join(" ")
            .toLowerCase()
            .includes(q)),
    );
  }, [items, moderation, type, status, query]);
  const count = (m: string) => items.filter((i) => i.moderation === m).length;
  const openClaims = items.reduce(
    (n, i) => n + i.claims.filter((c) => c.status === "new" || c.status === "verified").length,
    0,
  );

  return (
    <section aria-labelledby={`${ids}-title`} className="mt-10">
      <h2 id={`${ids}-title`} className="type-title text-fg">
        Reports
      </h2>
      <p className="mt-1 type-body-sm text-fg-muted">
        {items.length === 0
          ? "No reports yet."
          : `${items.length} in total: ${count("pending")} awaiting review, ${count("approved")} listed, ${count("rejected")} rejected. ${openClaims} open claim${openClaims === 1 ? "" : "s"}.`}
      </p>
      {items.length > 0 && (
        <div className="mt-4 grid gap-4 rounded-xl border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Filter
            id={`${ids}-m`}
            label="Review"
            value={moderation}
            onChange={setModeration}
            options={MODERATION_FILTERS}
          />
          <Filter
            id={`${ids}-t`}
            label="Type"
            value={type}
            onChange={setType}
            options={TYPE_FILTERS}
          />
          <Filter
            id={`${ids}-s`}
            label="Status"
            value={status}
            onChange={setStatus}
            options={STATUS_FILTERS}
          />
          <div>
            <label htmlFor={`${ids}-q`} className="type-label text-fg-secondary">
              Search
            </label>
            <input
              id={`${ids}-q`}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Reference, item or name"
              className="mt-1.5 block h-11 w-full rounded-md border border-line-control bg-base px-3 type-body text-fg"
            />
          </div>
        </div>
      )}
      {items.length > 0 && (
        <p role="status" className="mt-3 type-meta text-fg-muted">
          Showing {shown.length} of {items.length}.
        </p>
      )}
      <ul className="mt-4 flex flex-col gap-4">
        {shown.map((item) => (
          <ItemCard key={item.id} item={item} />
        ))}
      </ul>
    </section>
  );
}

function Filter({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <div>
      <label htmlFor={id} className="type-label text-fg-secondary">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 block h-11 w-full rounded-md border border-line-control bg-base px-3 type-body text-fg"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

const chip = "rounded-full border px-2.5 py-0.5 type-meta text-fg";

function Contact({
  email,
  phone,
  telHref,
}: {
  email: string | null;
  phone: string | null;
  telHref: string | null;
}) {
  return (
    <>
      {email && (
        <a
          href={`mailto:${email}`}
          className="text-fg underline underline-offset-4 hover:text-accent"
        >
          {email}
        </a>
      )}
      {email && phone && " · "}
      {phone &&
        (telHref ? (
          <a href={telHref} className="text-fg underline underline-offset-4 hover:text-accent">
            {phone}
          </a>
        ) : (
          phone
        ))}
    </>
  );
}

function ItemCard({ item: i }: { item: AdminLostFoundItemView }) {
  const listing = useCollectionAction();
  const review = useCollectionAction();
  const status = useCollectionAction();
  const note = useCollectionAction();
  const remove = useCollectionAction();
  const prefix = `lf-${i.id}`;
  const approved = i.moderation === "approved";

  return (
    <li
      aria-labelledby={`${prefix}-title`}
      className={`rounded-xl border bg-surface p-5 ${i.moderation === "pending" ? "border-accent" : "border-line"}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`${prefix}-title`} className="type-title text-fg">
          {reportTypeLabel(i.type)}: {i.title}{" "}
          <span className="type-meta font-mono text-fg-muted">{i.reference}</span>
        </h3>
        <span className="flex flex-wrap gap-2">
          <span
            className={`${chip} ${i.moderation === "pending" ? "border-accent" : "border-line-control"}`}
          >
            {moderationLabel(i.moderation)}
          </span>
          <span className={`${chip} border-line-control`}>{itemStatusLabel(i.status)}</span>
        </span>
      </div>
      <p className="mt-1 type-meta text-fg-muted">
        Received {i.receivedAt}
        {i.approvedAt && ` · listed ${i.approvedAt}`}
      </p>

      <div className="mt-4 rounded-md border border-line-subtle bg-surface-2 p-4">
        <h4 className="type-label text-fg-secondary">Submitted by the reporter (private)</h4>
        <dl className="mt-2 grid gap-x-6 gap-y-1 type-body-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-fg-muted">Reporter</dt>
          <dd className="break-words text-fg">
            {i.reporterName} — <Contact email={i.email} phone={i.phone} telHref={i.telHref} />
          </dd>
          <dt className="text-fg-muted">Where</dt>
          <dd className="break-words text-fg">{i.location}</dd>
          <dt className="text-fg-muted">When</dt>
          <dd className="text-fg">{i.itemDate}</dd>
          <dt className="text-fg-muted">Category</dt>
          <dd className="text-fg">{lostFoundCategoryLabel(i.category)}</dd>
        </dl>
        <p className="mt-2 type-body-sm break-words whitespace-pre-wrap text-fg">{i.description}</p>
      </div>

      <form
        className="mt-5 flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const values = formObject(event.currentTarget);
          if (
            !window.confirm(
              approved
                ? "Update the public listing? Check it contains no names, contact, roll or ID numbers and no detail only the owner would know."
                : "List this item publicly on /lost-found? Check it contains no names, contact, roll or ID numbers and no detail only the owner would know.",
            )
          )
            return;
          listing.run(() => approveLostFoundItemAction(i.id, i.version, values));
        }}
      >
        <h4 className="type-label text-fg-secondary">Public listing</h4>
        <TextField
          id={`${prefix}-pt`}
          name="publicTitle"
          label="Public title"
          required
          maxLength={LOST_FOUND_LIMITS.title}
          defaultValue={i.publicTitle ?? i.title}
          error={listing.errors.publicTitle}
          hint="Short and general, e.g. “Black wallet”."
        />
        <TextField
          id={`${prefix}-pl`}
          name="publicLocation"
          label="Approximate location"
          required
          maxLength={LOST_FOUND_LIMITS.location}
          defaultValue={i.publicLocation ?? ""}
          error={listing.errors.publicLocation}
          hint="General area only, e.g. “Main auditorium” — not the exact spot."
        />
        <TextAreaField
          id={`${prefix}-pd`}
          name="publicDescription"
          label="Safe description (optional)"
          rows={3}
          defaultValue={i.publicDescription ?? ""}
          error={listing.errors.publicDescription}
          hint={`At most ${LOST_FOUND_LIMITS.publicDescription} characters. Keep identifying details back for claim checks.`}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            id={`${prefix}-cat`}
            name="category"
            label="Category"
            options={LOST_FOUND_CATEGORIES}
            defaultValue={i.category}
            error={listing.errors.category}
          />
          <TextField
            id={`${prefix}-date`}
            name="itemDate"
            type="date"
            label="Date (approximate)"
            defaultValue={i.itemDate}
            error={listing.errors.itemDate}
          />
        </div>
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button type="submit" disabled={listing.pending} className={primaryButton}>
            {approved ? "Save public listing" : "Approve and list publicly"}
          </button>
          {i.moderation !== "rejected" ? (
            <button
              type="button"
              disabled={review.pending}
              onClick={() => {
                if (
                  !window.confirm(
                    approved
                      ? "Remove this item from the public listing (rejected)?"
                      : "Reject this report? It will not be listed.",
                  )
                )
                  return;
                review.run(() => setLostFoundModerationAction(i.id, i.version, "rejected"));
              }}
              className={secondaryButton}
            >
              {approved ? "Remove from listing" : "Reject"}
            </button>
          ) : (
            <button
              type="button"
              disabled={review.pending}
              onClick={() =>
                review.run(() => setLostFoundModerationAction(i.id, i.version, "pending"))
              }
              className={secondaryButton}
            >
              Back to review
            </button>
          )}
          <ResultMessage result={listing.result} success="Saved." />
          <ResultMessage result={review.result} success="Saved." />
        </div>
      </form>

      <div className="mt-5 grid gap-5 border-t border-line-subtle pt-5 lg:grid-cols-2">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const { status: next } = formObject(event.currentTarget);
            status.run(() => setLostFoundStatusAction(i.id, i.version, next));
          }}
        >
          <SelectField
            id={`${prefix}-status`}
            name="status"
            label="Item status"
            options={ITEM_STATUSES}
            defaultValue={i.status}
            error={status.errors.status}
            hint="Verifying a claim marks the item Claimed; recording a handover marks it Returned."
          />
          <div className="flex flex-wrap items-center gap-4" aria-live="polite">
            <button type="submit" disabled={status.pending} className={secondaryButton}>
              Save status
            </button>
            <ResultMessage result={status.result} success="Saved." />
          </div>
        </form>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const { note: text } = formObject(event.currentTarget);
            note.run(() => saveLostFoundNoteAction(i.id, i.version, text));
          }}
        >
          <TextAreaField
            id={`${prefix}-note`}
            name="note"
            label="Note (admin only)"
            rows={3}
            defaultValue={i.note ?? ""}
            error={note.errors.note}
            hint="Never shown on the website, e.g. where the item is kept."
          />
          <div className="flex flex-wrap items-center gap-4" aria-live="polite">
            <button type="submit" disabled={note.pending} className={secondaryButton}>
              Save note
            </button>
            <ResultMessage result={note.result} success="Saved." />
          </div>
        </form>
      </div>

      <section
        aria-labelledby={`${prefix}-claims`}
        className="mt-5 border-t border-line-subtle pt-5"
      >
        <h4 id={`${prefix}-claims`} className="type-label text-fg-secondary">
          {i.type === "found" ? "Claims from owners" : "Responses from finders"} ({i.claims.length})
        </h4>
        {i.claims.length === 0 ? (
          <p className="mt-2 type-body-sm text-fg-muted">None yet.</p>
        ) : (
          <ul className="mt-3 flex flex-col gap-3">
            {i.claims.map((c) => (
              <ClaimCard key={c.id} claim={c} />
            ))}
          </ul>
        )}
      </section>

      {i.history.length > 0 && (
        <details className="mt-5 border-t border-line-subtle pt-5">
          <summary className="min-h-11 cursor-pointer type-label text-fg-secondary">
            History ({i.history.length})
          </summary>
          <ol className="mt-2 flex flex-col gap-1 type-meta text-fg-muted">
            {i.history.map((h, n) => (
              <li key={n}>
                {h.at} — {h.label}
              </li>
            ))}
          </ol>
        </details>
      )}

      <div
        className="mt-5 flex flex-wrap items-center gap-4 border-t border-line-subtle pt-5"
        aria-live="polite"
      >
        <button
          type="button"
          disabled={remove.pending}
          onClick={() => {
            if (
              !window.confirm(
                "Delete this report permanently, with its claims and history? This cannot be undone.",
              )
            )
              return;
            remove.run(() => deleteLostFoundItemAction(i.id, i.version));
          }}
          className={secondaryButton}
        >
          Delete report
        </button>
        <ResultMessage result={remove.result} success="Deleted." />
      </div>
    </li>
  );
}

const CONFIRM: Partial<Record<string, string>> = {
  verified:
    "Mark this claim verified? Only if the claimant described identifying details correctly. The item becomes Claimed.",
  rejected: "Reject this claim?",
  "handed-over":
    "Record the handover? This is final and marks the item Returned. Check the person's identity in person; do not record ID numbers.",
};

function ClaimCard({ claim: c }: { claim: AdminLostFoundClaimView }) {
  const save = useCollectionAction();
  const remove = useCollectionAction();
  const prefix = `lc-${c.id}`;
  const options = CLAIM_STATUSES.filter(
    (s) => s.value === c.status || CLAIM_TRANSITIONS[c.status].includes(s.value),
  );
  return (
    <li aria-labelledby={`${prefix}-title`} className="rounded-md border border-line p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p id={`${prefix}-title`} className="type-body-sm text-fg">
          <span className="font-mono">{c.reference}</span> — {c.name}
        </p>
        <span className={`${chip} ${c.status === "new" ? "border-accent" : "border-line-control"}`}>
          {claimStatusLabel(c.status)}
        </span>
      </div>
      <p className="mt-1 type-meta text-fg-muted">
        Received {c.receivedAt}
        {c.handedOverAt && ` · handed over ${c.handedOverAt}`} ·{" "}
        <Contact email={c.email} phone={c.phone} telHref={c.telHref} />
      </p>
      <p className="mt-2 type-body-sm break-words whitespace-pre-wrap text-fg">{c.message}</p>
      <form
        className="mt-3 flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          const values = formObject(event.currentTarget);
          const ask = values.status !== c.status ? CONFIRM[String(values.status)] : undefined;
          if (ask && !window.confirm(ask)) return;
          save.run(() => updateLostFoundClaimAction(c.id, c.version, values));
        }}
      >
        <SelectField
          id={`${prefix}-status`}
          name="status"
          label="Claim status"
          options={options}
          defaultValue={c.status}
          error={save.errors.status}
          hint={c.status === "handed-over" ? "Handed over — final." : undefined}
        />
        <TextAreaField
          id={`${prefix}-note`}
          name="note"
          label="Verification and handover note (admin only)"
          rows={2}
          defaultValue={c.note ?? ""}
          error={save.errors.note}
          hint="How it was verified, who handed it over. Never record ID or card numbers."
        />
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button type="submit" disabled={save.pending} className={secondaryButton}>
            Save claim
          </button>
          <button
            type="button"
            disabled={remove.pending}
            onClick={() => {
              if (!window.confirm("Delete this claim permanently? This cannot be undone.")) return;
              remove.run(() => deleteLostFoundClaimAction(c.id, c.version));
            }}
            className={secondaryButton}
          >
            Delete claim
          </button>
          <ResultMessage result={save.result} success="Saved." />
          <ResultMessage result={remove.result} success="Deleted." />
        </div>
      </form>
    </li>
  );
}
