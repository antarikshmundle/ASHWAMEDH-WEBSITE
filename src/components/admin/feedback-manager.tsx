"use client";

import { useId, useMemo, useState } from "react";
import {
  deleteFeedbackAction,
  moderateFeedbackAction,
  setFeedbackAcceptingAction,
  setFeedbackPublishedAction,
} from "@/app/admin/feedback/actions";
import {
  ResultMessage,
  formObject,
  primaryButton,
  secondaryButton,
  useCollectionAction,
} from "@/components/admin/collection-ui";
import { Section, SelectField, TextAreaField } from "@/components/admin/fields";
import {
  FEEDBACK_LIMITS,
  FEEDBACK_STATUSES,
  RATINGS,
  canPublish,
  feedbackStatusLabel,
  ratingLabel,
} from "@/lib/feedback";
import type { AdminFeedbackSettingsView, AdminFeedbackView } from "@/types/admin-feedback";

/**
 * Feedback admin (Feature 6): the "accepting feedback" switch (with the security prerequisites it
 * depends on), a summary, then every entry — filter, moderate (status, note), publish / unpublish
 * (only reviewed entries whose author allowed it), delete. The author's words are never edited.
 */
export function FeedbackManager({
  settings,
  entries,
}: {
  settings: AdminFeedbackSettingsView;
  entries: AdminFeedbackView[];
}) {
  return (
    <>
      <AcceptingSwitch settings={settings} />
      <Entries entries={entries} />
    </>
  );
}

function AcceptingSwitch({ settings }: { settings: AdminFeedbackSettingsView }) {
  const { pending, result, run } = useCollectionAction();
  const ready = settings.missing.length === 0;
  return (
    <Section
      title="Public feedback form"
      description={
        settings.accepting
          ? ready
            ? "On: /feedback shows the form and accepts feedback."
            : "On, but the form stays closed until the security set-up below is complete."
          : "Off: /feedback shows a notice instead of the form. Published feedback stays visible."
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
      {settings.version === null ? (
        <p role="alert" className="type-body-sm text-fg">
          The Feedback setting is missing in the database. Re-apply the Feedback migration.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(() => setFeedbackAcceptingAction(!settings.accepting, settings.version))
            }
            className={settings.accepting ? secondaryButton : primaryButton}
          >
            {settings.accepting ? "Stop accepting feedback" : "Accept feedback"}
          </button>
          <ResultMessage result={result} success="Saved." />
        </div>
      )}
    </Section>
  );
}

const STATUS_FILTERS = [{ value: "", label: "All statuses" }, ...FEEDBACK_STATUSES] as const;
const PUBLICATION_FILTERS = [
  { value: "", label: "All" },
  { value: "published", label: "Published" },
  { value: "publishable", label: "Allowed by the author, not published" },
  { value: "private", label: "Private (author did not allow publication)" },
] as const;
const RATING_FILTERS = [
  { value: "", label: "All ratings" },
  ...RATINGS.map((r) => ({ value: String(r.value), label: `${r.value} — ${r.label}` })),
];

function Entries({ entries }: { entries: AdminFeedbackView[] }) {
  const ids = useId();
  const [status, setStatus] = useState("");
  const [rating, setRating] = useState("");
  const [publication, setPublication] = useState("");

  const shown = useMemo(
    () =>
      entries.filter(
        (e) =>
          (!status || e.status === status) &&
          (!rating || String(e.rating) === rating) &&
          (!publication ||
            (publication === "published" && e.published) ||
            (publication === "publishable" && !e.published && e.publishConsent && !!e.comment) ||
            (publication === "private" && !e.publishConsent)),
      ),
    [entries, status, rating, publication],
  );
  const average = entries.length
    ? (entries.reduce((sum, e) => sum + e.rating, 0) / entries.length).toFixed(1)
    : null;
  const published = entries.filter((e) => e.published).length;

  return (
    <section aria-labelledby={`${ids}-title`} className="mt-10">
      <h2 id={`${ids}-title`} className="type-title text-fg">
        Feedback
      </h2>
      <p className="mt-1 type-body-sm text-fg-muted">
        {entries.length === 0
          ? "No feedback yet."
          : `${entries.length} in total, average rating ${average} of 5 (admin only — never shown publicly), ${published} published.`}
      </p>

      {entries.length > 0 && (
        <div className="mt-4 grid gap-4 rounded-xl border border-line bg-surface p-4 sm:grid-cols-3">
          <FilterSelect
            id={`${ids}-status`}
            label="Status"
            value={status}
            onChange={setStatus}
            options={STATUS_FILTERS}
          />
          <FilterSelect
            id={`${ids}-rating`}
            label="Rating"
            value={rating}
            onChange={setRating}
            options={RATING_FILTERS}
          />
          <FilterSelect
            id={`${ids}-publication`}
            label="Publication"
            value={publication}
            onChange={setPublication}
            options={PUBLICATION_FILTERS}
          />
        </div>
      )}
      {entries.length > 0 && (
        <p role="status" className="mt-3 type-meta text-fg-muted">
          Showing {shown.length} of {entries.length}.
        </p>
      )}
      <ul className="mt-4 flex flex-col gap-4">
        {shown.map((e) => (
          <EntryCard key={e.id} entry={e} />
        ))}
      </ul>
    </section>
  );
}

function FilterSelect({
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

function EntryCard({ entry: e }: { entry: AdminFeedbackView }) {
  const save = useCollectionAction();
  const publish = useCollectionAction();
  const remove = useCollectionAction();
  const prefix = `fb-${e.id}`;
  const publishable = canPublish(e);
  const why = !e.comment
    ? "No comment to publish."
    : !e.publishConsent
      ? "The author did not allow publication — this feedback stays private."
      : e.status !== "reviewed"
        ? "Mark it Reviewed (and save) before publishing."
        : null;

  return (
    <li
      aria-labelledby={`${prefix}-title`}
      className={`rounded-xl border bg-surface p-5 ${e.status === "new" ? "border-accent" : "border-line"}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`${prefix}-title`} className="type-title text-fg">
          {e.rating} of 5 ({ratingLabel(e.rating)}) — {e.eventName ?? "The festival in general"}
        </h3>
        <span className="flex flex-wrap gap-2">
          <span className="rounded-full border border-line-control px-2.5 py-0.5 type-meta text-fg">
            {feedbackStatusLabel(e.status)}
          </span>
          {e.published && (
            <span className="rounded-full border border-accent px-2.5 py-0.5 type-meta text-fg">
              Published
            </span>
          )}
        </span>
      </div>
      <p className="mt-1 type-meta text-fg-muted">
        Received {e.receivedAt}
        {e.publishedAt && ` · published ${e.publishedAt}`} ·{" "}
        {e.publishConsent
          ? "Author allowed publication"
          : "Private — author did not allow publication"}
      </p>
      <p className="mt-3 type-body break-words whitespace-pre-wrap text-fg">
        {e.comment ?? <span className="text-fg-muted">No comment (rating only).</span>}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-4" aria-live="polite">
        {e.published ? (
          <button
            type="button"
            disabled={publish.pending}
            onClick={() => publish.run(() => setFeedbackPublishedAction(e.id, e.version, false))}
            className={secondaryButton}
          >
            Unpublish
          </button>
        ) : (
          <button
            type="button"
            disabled={publish.pending || !publishable}
            aria-describedby={why ? `${prefix}-why` : undefined}
            onClick={() => {
              if (
                !window.confirm(
                  "Publish this comment and rating on /feedback? Check that it contains no names, contact details or other personal information.",
                )
              )
                return;
              publish.run(() => setFeedbackPublishedAction(e.id, e.version, true));
            }}
            className={primaryButton}
          >
            Publish
          </button>
        )}
        {!e.published && why && (
          <span id={`${prefix}-why`} className="type-meta text-fg-muted">
            {why}
          </span>
        )}
        <ResultMessage result={publish.result} success="Saved." />
      </div>

      <form
        className="mt-5 flex flex-col gap-4 border-t border-line-subtle pt-5"
        onSubmit={(event) => {
          event.preventDefault();
          const values = formObject(event.currentTarget);
          save.run(() => moderateFeedbackAction(e.id, e.version, values));
        }}
      >
        <SelectField
          id={`${prefix}-status`}
          name="status"
          label="Status"
          options={FEEDBACK_STATUSES}
          defaultValue={e.status}
          error={save.errors.status}
          hint={e.published ? "Unpublish before marking it New or Flagged." : undefined}
        />
        <TextAreaField
          id={`${prefix}-note`}
          name="note"
          label="Note (admin only)"
          rows={3}
          defaultValue={e.note ?? ""}
          error={save.errors.note}
          hint={`Never shown on the website. At most ${FEEDBACK_LIMITS.note} characters.`}
        />
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button type="submit" disabled={save.pending} className={primaryButton}>
            Save
          </button>
          <button
            type="button"
            disabled={remove.pending}
            onClick={() => {
              if (!window.confirm("Delete this feedback permanently? This cannot be undone."))
                return;
              remove.run(() => deleteFeedbackAction(e.id, e.version));
            }}
            className={secondaryButton}
          >
            Delete
          </button>
          <ResultMessage result={save.result} success="Saved." />
          <ResultMessage result={remove.result} success="Deleted." />
        </div>
      </form>
    </li>
  );
}
