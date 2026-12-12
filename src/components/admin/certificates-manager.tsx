"use client";

import { useId, useMemo, useState } from "react";
import {
  createCertificateAction,
  deleteCertificateAction,
  saveCertificateAction,
  saveCertificateNoteAction,
  setCertificateStatusAction,
  setVerificationEnabledAction,
} from "@/app/admin/certificates/actions";
import {
  ResultMessage,
  SourceInputs,
  formObject,
  primaryButton,
  secondaryButton,
  useCollectionAction,
} from "@/components/admin/collection-ui";
import { Section, SelectField, TextAreaField, TextField } from "@/components/admin/fields";
import {
  CERTIFICATE_LIMITS,
  CERTIFICATE_STATUSES,
  CERTIFICATE_TYPES,
  certificateStatusLabel,
  certificateTypeLabel,
  verificationPath,
} from "@/lib/certificates";
import type {
  AdminCertificateSettingsView,
  AdminCertificateView,
} from "@/types/admin-certificates";

/**
 * Certificates admin (Feature 7): the verification switch (and the prerequisites it depends on),
 * "Add a certificate" (a draft with a random ID), then every record — filter, search, edit drafts,
 * issue, revoke, note, delete drafts. Issued certificates cannot be edited (the database refuses).
 */

export interface CertificateEventOption {
  value: string;
  label: string;
}

export function CertificatesManager({
  settings,
  certificates,
  events,
}: {
  settings: AdminCertificateSettingsView;
  certificates: AdminCertificateView[];
  events: readonly CertificateEventOption[];
}) {
  return (
    <>
      <VerificationSwitch settings={settings} />
      <CreateCertificate events={events} />
      <Certificates certificates={certificates} events={events} />
    </>
  );
}

function VerificationSwitch({ settings }: { settings: AdminCertificateSettingsView }) {
  const { pending, result, run } = useCollectionAction();
  const ready = settings.missing.length === 0;
  return (
    <Section
      title="Public verification"
      description={
        settings.enabled
          ? ready
            ? "On: /verify-certificate checks issued certificates, and the footer links to it."
            : "On, but verification stays unavailable until the set-up below is complete."
          : "Off: /verify-certificate shows a notice and checks nothing; no footer link."
      }
    >
      {!ready && (
        <div role="note" className="rounded-md border border-line-control bg-surface-2 px-4 py-3">
          <p className="type-body-sm text-fg">
            Public verification is unavailable until every prerequisite is met:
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
          The certificate setting is missing in the database. Re-apply the certificates migration.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(() => setVerificationEnabledAction(!settings.enabled, settings.version))
            }
            className={settings.enabled ? secondaryButton : primaryButton}
          >
            {settings.enabled ? "Turn verification off" : "Turn verification on"}
          </button>
          <ResultMessage result={result} success="Saved." />
        </div>
      )}
    </Section>
  );
}

const EMPTY = {
  participantName: "",
  certificateType: "",
  eventSlug: "",
  issueDate: "",
  note: "",
  sourceKind: "",
  sourceReference: "",
  sourceDate: "",
};

function CertificateFields({
  prefix,
  values,
  errors,
  events,
}: {
  prefix: string;
  values: typeof EMPTY;
  errors: Record<string, string>;
  events: readonly CertificateEventOption[];
}) {
  return (
    <>
      <TextField
        id={`${prefix}-participantName`}
        name="participantName"
        label="Participant's name (exactly as printed)"
        maxLength={CERTIFICATE_LIMITS.name}
        defaultValue={values.participantName}
        error={errors.participantName}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          id={`${prefix}-certificateType`}
          name="certificateType"
          label="Certificate type"
          options={[{ value: "", label: "Choose…" }, ...CERTIFICATE_TYPES]}
          defaultValue={values.certificateType}
          error={errors.certificateType}
        />
        <SelectField
          id={`${prefix}-eventSlug`}
          name="eventSlug"
          label="Event"
          hint="Required except for Volunteer and Organising committee."
          options={[{ value: "", label: "No event" }, ...events]}
          defaultValue={values.eventSlug}
          error={errors.eventSlug}
        />
        <TextField
          id={`${prefix}-issueDate`}
          name="issueDate"
          type="date"
          label="Issue date (as printed)"
          defaultValue={values.issueDate}
          error={errors.issueDate}
        />
      </div>
      <TextAreaField
        id={`${prefix}-note`}
        name="note"
        label="Note (admin only)"
        rows={2}
        defaultValue={values.note}
        error={errors.note}
        hint={`Never shown publicly. At most ${CERTIFICATE_LIMITS.note} characters.`}
      />
      <SourceInputs idPrefix={prefix} values={values} errors={errors} />
    </>
  );
}

function CreateCertificate({ events }: { events: readonly CertificateEventOption[] }) {
  const { pending, result, run, errors } = useCollectionAction();
  const [formKey, setFormKey] = useState(0);
  return (
    <Section
      title="Add a certificate"
      description="Only for certificates the organisers have officially awarded — with the official source (result sheet, participant list or written confirmation). It is saved as a draft with a new random certificate ID; nothing is verifiable until you issue it."
    >
      <form
        key={formKey}
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          const input = formObject(e.currentTarget);
          run(
            () => createCertificateAction(input),
            () => setFormKey((k) => k + 1),
          );
        }}
      >
        <CertificateFields
          prefix="new-certificate"
          values={EMPTY}
          errors={errors}
          events={events}
        />
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button type="submit" disabled={pending} className={primaryButton}>
            Save as draft
          </button>
          <ResultMessage result={result} success="Draft saved with a new certificate ID." />
        </div>
      </form>
    </Section>
  );
}

function Certificates({
  certificates,
  events,
}: {
  certificates: AdminCertificateView[];
  events: readonly CertificateEventOption[];
}) {
  const ids = useId();
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return certificates.filter(
      (c) =>
        (!status || c.status === status) &&
        (!type || c.certificateType === type) &&
        (!q ||
          [c.participantName, c.code, c.eventName ?? ""].some((v) => v.toLowerCase().includes(q))),
    );
  }, [certificates, status, type, query]);
  const counts = CERTIFICATE_STATUSES.map(
    (s) => `${certificates.filter((c) => c.status === s.value).length} ${s.value}`,
  ).join(", ");

  return (
    <section aria-labelledby={`${ids}-title`} className="mt-10">
      <h2 id={`${ids}-title`} className="type-title text-fg">
        Certificates
      </h2>
      <p className="mt-1 type-body-sm text-fg-muted">
        {certificates.length === 0
          ? "No certificates yet."
          : `${certificates.length} in total: ${counts}.`}
      </p>
      {certificates.length > 0 && (
        <>
          <div className="mt-4 grid gap-4 rounded-xl border border-line bg-surface p-4 sm:grid-cols-3">
            <Filter
              id={`${ids}-status`}
              label="Status"
              value={status}
              onChange={setStatus}
              options={[{ value: "", label: "All statuses" }, ...CERTIFICATE_STATUSES]}
            />
            <Filter
              id={`${ids}-type`}
              label="Type"
              value={type}
              onChange={setType}
              options={[{ value: "", label: "All types" }, ...CERTIFICATE_TYPES]}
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
                placeholder="Name, certificate ID or event"
                className="mt-1.5 block h-11 w-full rounded-md border border-line-control bg-base px-3 type-body text-fg"
              />
            </div>
          </div>
          <p role="status" className="mt-3 type-meta text-fg-muted">
            Showing {shown.length} of {certificates.length}.
          </p>
        </>
      )}
      <ul className="mt-4 flex flex-col gap-4">
        {shown.map((c) => (
          <CertificateCard key={c.id} certificate={c} events={events} />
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

function CertificateCard({
  certificate: c,
  events,
}: {
  certificate: AdminCertificateView;
  events: readonly CertificateEventOption[];
}) {
  const edit = useCollectionAction();
  const note = useCollectionAction();
  const lifecycle = useCollectionAction();
  const prefix = `cert-${c.id}`;
  const draft = c.status === "draft";

  return (
    <li
      aria-labelledby={`${prefix}-title`}
      className={`rounded-xl border bg-surface p-5 ${c.status === "issued" ? "border-accent" : "border-line"}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`${prefix}-title`} className="type-title break-words text-fg">
          {c.participantName} — {certificateTypeLabel(c.certificateType)}
          {c.eventName && `, ${c.eventName}`}
        </h3>
        <span className="rounded-full border border-line-control px-2.5 py-0.5 type-meta text-fg">
          {certificateStatusLabel(c.status)}
        </span>
      </div>
      <p className="mt-1 type-body-sm font-mono text-fg">{c.code}</p>
      <p className="mt-1 type-meta text-fg-muted">
        Issue date {c.issueDate} · created {c.createdAt}
        {c.issuedAt && ` · issued ${c.issuedAt}`}
        {c.revokedAt && ` · revoked ${c.revokedAt}`}
      </p>
      <p className="mt-1 type-meta text-fg-muted">
        Source: {c.sourceReference} ({c.sourceKind}, {c.sourceDate})
      </p>
      {c.possibleDuplicate && (
        <p role="note" className="mt-2 type-body-sm text-fg">
          Possible duplicate: another certificate has the same name, type and event. Check before
          issuing.
        </p>
      )}
      {c.status === "issued" && (
        <p className="mt-2 type-body-sm text-fg-secondary">
          Verification link: <code className="break-all">{verificationPath(c.code)}</code>
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3" aria-live="polite">
        {draft && (
          <>
            <button
              type="button"
              disabled={lifecycle.pending}
              onClick={() => {
                if (
                  !window.confirm(
                    `Issue certificate ${c.code} to ${c.participantName}? After issuing, its details can no longer be changed — only revoked.`,
                  )
                )
                  return;
                lifecycle.run(() => setCertificateStatusAction(c.id, c.version, "issued"));
              }}
              className={primaryButton}
            >
              Issue
            </button>
            <button
              type="button"
              disabled={lifecycle.pending}
              onClick={() => {
                if (!window.confirm(`Delete the draft ${c.code}? This cannot be undone.`)) return;
                lifecycle.run(() => deleteCertificateAction(c.id, c.version));
              }}
              className={secondaryButton}
            >
              Delete draft
            </button>
          </>
        )}
        {c.status === "issued" && (
          <button
            type="button"
            disabled={lifecycle.pending}
            onClick={() => {
              if (
                !window.confirm(
                  `Revoke certificate ${c.code}? Verification will then say it is revoked. This cannot be undone.`,
                )
              )
                return;
              lifecycle.run(() => setCertificateStatusAction(c.id, c.version, "revoked"));
            }}
            className={secondaryButton}
          >
            Revoke
          </button>
        )}
        <ResultMessage result={lifecycle.result} success="Saved." />
      </div>

      {draft ? (
        <details className="mt-5 border-t border-line-subtle pt-4">
          <summary className="cursor-pointer type-body-sm text-fg">Edit draft</summary>
          <form
            className="mt-4 flex flex-col gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              const input = formObject(e.currentTarget);
              edit.run(() => saveCertificateAction(c.id, c.version, input));
            }}
          >
            <CertificateFields
              prefix={prefix}
              values={{
                participantName: c.participantName,
                certificateType: c.certificateType,
                eventSlug: c.eventSlug,
                issueDate: c.issueDate,
                note: c.note ?? "",
                sourceKind: c.sourceKind,
                sourceReference: c.sourceReference,
                sourceDate: c.sourceDate,
              }}
              errors={edit.errors}
              events={events}
            />
            <div className="flex flex-wrap items-center gap-4" aria-live="polite">
              <button type="submit" disabled={edit.pending} className={primaryButton}>
                Save draft
              </button>
              <ResultMessage result={edit.result} success="Saved." />
            </div>
          </form>
        </details>
      ) : (
        <form
          className="mt-5 flex flex-col gap-4 border-t border-line-subtle pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            const input = formObject(e.currentTarget);
            note.run(() => saveCertificateNoteAction(c.id, c.version, input.note));
          }}
        >
          <TextAreaField
            id={`${prefix}-note`}
            name="note"
            label="Note (admin only)"
            rows={2}
            defaultValue={c.note ?? ""}
            error={note.errors.note}
            hint="E.g. the reason for a revocation. Never shown publicly. The certificate itself cannot be changed."
          />
          <div className="flex flex-wrap items-center gap-4" aria-live="polite">
            <button type="submit" disabled={note.pending} className={secondaryButton}>
              Save note
            </button>
            <ResultMessage result={note.result} success="Saved." />
          </div>
        </form>
      )}
    </li>
  );
}
