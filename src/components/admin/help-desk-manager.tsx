"use client";

import { useId, useMemo, useState } from "react";
import {
  deleteHelpRequestAction,
  setHelpDeskAcceptingAction,
  updateHelpRequestAction,
} from "@/app/admin/help-desk/actions";
import {
  ResultMessage,
  formObject,
  primaryButton,
  secondaryButton,
  useCollectionAction,
} from "@/components/admin/collection-ui";
import { Section, SelectField, TextAreaField } from "@/components/admin/fields";
import {
  CLOSED_STATUSES,
  HELP_CATEGORIES,
  HELP_LIMITS,
  HELP_STATUSES,
  categoryLabel,
  replyMailto,
  statusLabel,
  type HelpStatus,
} from "@/lib/help-desk";
import type { AdminHelpDeskSettingsView, AdminHelpRequestView } from "@/types/admin-help-desk";

/**
 * Help Desk admin (Feature 5): the "accepting requests" switch (with the security prerequisites
 * it depends on), then every request — filter, search, status, reply / notes, reply by e-mail or
 * phone, delete. Personal data is shown here only.
 */
export function HelpDeskManager({
  settings,
  requests,
}: {
  settings: AdminHelpDeskSettingsView;
  requests: AdminHelpRequestView[];
}) {
  return (
    <>
      <AcceptingSwitch settings={settings} />
      <Requests requests={requests} />
    </>
  );
}

function AcceptingSwitch({ settings }: { settings: AdminHelpDeskSettingsView }) {
  const { pending, result, run } = useCollectionAction();
  const ready = settings.missing.length === 0;
  return (
    <Section
      title="Public help request form"
      description={
        settings.accepting
          ? ready
            ? "On: /help-desk shows the form and accepts requests."
            : "On, but the form stays closed until the security set-up below is complete."
          : "Off: /help-desk shows where to find help and a notice instead of the form."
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
          The Help Desk setting is missing in the database. Re-apply the Help Desk migration.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(() => setHelpDeskAcceptingAction(!settings.accepting, settings.version))
            }
            className={settings.accepting ? secondaryButton : primaryButton}
          >
            {settings.accepting ? "Stop accepting requests" : "Accept requests"}
          </button>
          <ResultMessage result={result} success="Saved." />
        </div>
      )}
    </Section>
  );
}

const STATUS_FILTERS = [
  { value: "open", label: "Open (new and in progress)" },
  { value: "all", label: "All requests" },
  ...HELP_STATUSES,
] as const;

function Requests({ requests }: { requests: AdminHelpRequestView[] }) {
  const ids = useId();
  const [status, setStatus] = useState("open");
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return requests.filter(
      (r) =>
        (status === "all" ||
          (status === "open"
            ? !CLOSED_STATUSES.includes(r.status as HelpStatus)
            : r.status === status)) &&
        (!category || r.category === category) &&
        (!q ||
          [r.reference, r.name, r.email ?? "", r.phone ?? ""].some((v) =>
            v.toLowerCase().includes(q),
          )),
    );
  }, [requests, status, category, query]);
  const open = requests.filter((r) => !CLOSED_STATUSES.includes(r.status as HelpStatus)).length;

  return (
    <section aria-labelledby={`${ids}-title`} className="mt-10">
      <h2 id={`${ids}-title`} className="type-title text-fg">
        Requests
      </h2>
      <p className="mt-1 type-body-sm text-fg-muted">
        {requests.length === 0
          ? "No requests yet."
          : `${requests.length} in total, ${open} open. Closed requests become eligible for deletion 90 days after closing (Data retention).`}
      </p>

      {requests.length > 0 && (
        <div className="mt-4 grid gap-4 rounded-xl border border-line bg-surface p-4 sm:grid-cols-3">
          <FilterSelect
            id={`${ids}-status`}
            label="Status"
            value={status}
            onChange={setStatus}
            options={STATUS_FILTERS}
          />
          <FilterSelect
            id={`${ids}-category`}
            label="Topic"
            value={category}
            onChange={setCategory}
            options={[{ value: "", label: "All topics" }, ...HELP_CATEGORIES]}
          />
          <div>
            <label htmlFor={`${ids}-search`} className="type-label text-fg-secondary">
              Search
            </label>
            <input
              id={`${ids}-search`}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Reference, name, e-mail or phone"
              className="mt-1.5 block h-11 w-full rounded-md border border-line-control bg-base px-3 type-body text-fg"
            />
          </div>
        </div>
      )}

      {requests.length > 0 && (
        <p role="status" className="mt-3 type-meta text-fg-muted">
          Showing {shown.length} of {requests.length}.
        </p>
      )}
      <ul className="mt-4 flex flex-col gap-4">
        {shown.map((r) => (
          <RequestCard key={r.id} request={r} />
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

function RequestCard({ request: r }: { request: AdminHelpRequestView }) {
  const save = useCollectionAction();
  const remove = useCollectionAction();
  const prefix = `hr-${r.id}`;
  const mailto = replyMailto(r.email, r.reference, r.response);
  const closed = CLOSED_STATUSES.includes(r.status as HelpStatus);

  return (
    <li
      aria-labelledby={`${prefix}-title`}
      className={`rounded-xl border bg-surface p-5 ${r.status === "new" ? "border-accent" : "border-line"}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`${prefix}-title`} className="type-title text-fg">
          {r.reference} — {categoryLabel(r.category)}
        </h3>
        <span className="rounded-full border border-line-control px-2.5 py-0.5 type-meta text-fg">
          {statusLabel(r.status)}
        </span>
      </div>
      <p className="mt-1 type-meta text-fg-muted">
        Received {r.receivedAt}
        {r.closedAt && ` · closed ${r.closedAt}`}
        {r.eligibleFrom && ` · eligible for deletion from ${r.eligibleFrom}`}
      </p>

      <dl className="mt-4 grid gap-x-6 gap-y-2 type-body-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-fg-muted">Name</dt>
        <dd className="break-words text-fg">{r.name}</dd>
        <dt className="text-fg-muted">E-mail</dt>
        <dd className="break-all text-fg">{r.email ?? "—"}</dd>
        <dt className="text-fg-muted">Phone</dt>
        <dd className="text-fg">{r.phone ?? "—"}</dd>
        <dt className="text-fg-muted">Event</dt>
        <dd className="text-fg">{r.eventName ?? "Not about a specific event"}</dd>
        <dt className="text-fg-muted">Message</dt>
        <dd className="break-words whitespace-pre-wrap text-fg">{r.message}</dd>
      </dl>

      <div className="mt-4 flex flex-wrap gap-3">
        {mailto && (
          <a href={mailto} className={`${secondaryButton} inline-flex items-center`}>
            Reply by e-mail
          </a>
        )}
        {r.telHref && (
          <a href={r.telHref} className={`${secondaryButton} inline-flex items-center`}>
            Call {r.phone}
          </a>
        )}
      </div>

      <form
        className="mt-5 flex flex-col gap-4 border-t border-line-subtle pt-5"
        onSubmit={(e) => {
          e.preventDefault();
          const values = formObject(e.currentTarget);
          save.run(() => updateHelpRequestAction(r.id, r.version, values));
        }}
      >
        <SelectField
          id={`${prefix}-status`}
          name="status"
          label="Status"
          options={HELP_STATUSES}
          defaultValue={r.status}
          error={save.errors.status}
          hint={closed ? undefined : "Resolved or Closed starts the 90-day retention period."}
        />
        <TextAreaField
          id={`${prefix}-response`}
          name="response"
          label="Reply / notes (admin only)"
          rows={4}
          defaultValue={r.response ?? ""}
          error={save.errors.response}
          hint={`Never shown on the website. At most ${HELP_LIMITS.response} characters. "Reply by e-mail" uses the saved text.`}
        />
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button type="submit" disabled={save.pending} className={primaryButton}>
            Save
          </button>
          <button
            type="button"
            disabled={remove.pending}
            onClick={() => {
              if (
                !window.confirm(`Delete request ${r.reference} permanently? This cannot be undone.`)
              )
                return;
              remove.run(() => deleteHelpRequestAction(r.id, r.version));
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
