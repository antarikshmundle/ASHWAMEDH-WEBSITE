"use client";

import { useState } from "react";
import {
  deletePresidentAction,
  saveDefaultModeAction,
  saveEventModesAction,
  savePresidentAction,
} from "@/app/admin/registration/actions";
import {
  REGISTRATION_MODES,
  REGISTRATION_MODE_LABELS,
  formatMobile,
  type RegistrationMode,
} from "@/lib/registration";
import {
  ResultMessage,
  formObject,
  primaryButton,
  secondaryButton,
  useCollectionAction,
} from "./collection-ui";
import { Section, SelectField, TextField } from "./fields";

/**
 * Registration manager (owner 2026-12-17): the global mode, per-event modes and the Department
 * President directory. A president is shown on the site only once Published, and only for events
 * whose mode is "Contact Dept. President to Register".
 */

const MODE_OPTIONS = REGISTRATION_MODES.map((m) => ({
  value: m,
  label: REGISTRATION_MODE_LABELS[m],
}));
const STATUS_OPTIONS = [
  { value: "draft", label: "Draft — not shown on the site" },
  { value: "published", label: "Published — shown on event pages" },
] as const;

export interface RegistrationEventView {
  slug: string;
  name: string;
  department: string | null;
}
export interface PresidentView {
  departmentId: string;
  departmentName: string;
  name: string;
  /** Stored 10 digits, or "" when there is no entry. */
  phone: string;
  published: boolean;
  /** null: no entry yet. */
  version: string | null;
}

function DefaultMode({ mode, version }: { mode: RegistrationMode; version: string | null }) {
  const { pending, result, run, errors } = useCollectionAction();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const value = new FormData(event.currentTarget).get("defaultMode");
        run(() => saveDefaultModeAction(value, version ?? ""));
      }}
      className="flex flex-col gap-4"
      noValidate
    >
      <SelectField
        id="registration-default"
        name="defaultMode"
        label="Default for every event"
        hint="Events with their own mode below keep it."
        options={MODE_OPTIONS}
        defaultValue={mode}
        error={errors.defaultMode}
      />
      <div className="flex flex-wrap items-center gap-4" aria-live="polite">
        <button type="submit" disabled={pending || !version} className={primaryButton}>
          {pending ? "Saving…" : "Save default"}
        </button>
        <ResultMessage result={result} success="Default registration mode saved." />
      </div>
    </form>
  );
}

function EventModes({
  defaultMode,
  eventModes,
  groups,
}: {
  defaultMode: RegistrationMode;
  eventModes: Partial<Record<string, RegistrationMode>>;
  groups: { vertical: string; events: RegistrationEventView[] }[];
}) {
  const { pending, result, run } = useCollectionAction();
  const options = [
    { value: "default", label: `Use default (${REGISTRATION_MODE_LABELS[defaultMode]})` },
    ...MODE_OPTIONS,
  ];
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        run(() => saveEventModesAction(formObject(form)));
      }}
      className="flex flex-col gap-6"
      noValidate
    >
      {groups.map((group) => (
        <div key={group.vertical}>
          <h3 className="type-label text-fg-secondary">{group.vertical}</h3>
          <div className="mt-2 grid gap-4 sm:grid-cols-2">
            {group.events.map((e) => (
              <SelectField
                key={e.slug}
                id={`mode-${e.slug}`}
                name={e.slug}
                label={e.name}
                hint={
                  e.department ??
                  "No department: “Contact Dept. President” falls back to the event's own registration status."
                }
                options={options}
                defaultValue={eventModes[e.slug] ?? "default"}
              />
            ))}
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-4" aria-live="polite">
        <button type="submit" disabled={pending} className={primaryButton}>
          {pending ? "Saving…" : "Save event modes"}
        </button>
        <ResultMessage result={result} success="Event registration modes saved." />
      </div>
    </form>
  );
}

function PresidentRow({ president }: { president: PresidentView }) {
  const { pending, result, run, errors } = useCollectionAction();
  const [formKey, setFormKey] = useState(0);
  const id = `president-${president.departmentId}`;
  return (
    <li className="rounded-lg border border-line-subtle p-4">
      <p className="type-body text-fg">{president.departmentName}</p>
      <p className="type-meta text-fg-muted">
        {president.version
          ? `${president.name} · ${formatMobile(president.phone)} · ${
              president.published ? "Published — shown" : "Draft — not shown"
            }`
          : "No president added yet."}
      </p>
      <form
        key={formKey}
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          run(() =>
            savePresidentAction(
              { ...formObject(form), departmentId: president.departmentId },
              president.version ?? "",
            ),
          );
        }}
        className="mt-3 grid gap-4 sm:grid-cols-3"
        noValidate
      >
        <TextField
          id={`${id}-name`}
          name="name"
          label="President name"
          maxLength={120}
          defaultValue={president.name}
          error={errors.name}
        />
        <TextField
          id={`${id}-phone`}
          name="phone"
          type="tel"
          label="Mobile number"
          maxLength={20}
          hint="10 digits; +91 is added for Call and WhatsApp."
          defaultValue={president.phone}
          error={errors.phone}
        />
        <SelectField
          id={`${id}-status`}
          name="status"
          label="Visibility"
          options={STATUS_OPTIONS}
          defaultValue={president.published ? "published" : "draft"}
          error={errors.status}
        />
        <div className="flex flex-wrap items-center gap-3 sm:col-span-3" aria-live="polite">
          <button type="submit" disabled={pending} className={primaryButton}>
            {pending ? "Saving…" : president.version ? "Save" : "Add president"}
          </button>
          {president.version && (
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                if (!window.confirm(`Remove the president of ${president.departmentName}?`)) return;
                run(
                  () => deletePresidentAction(president.departmentId, president.version),
                  () => setFormKey((k) => k + 1),
                );
              }}
              className={secondaryButton}
            >
              Remove<span className="sr-only">: {president.departmentName}</span>
            </button>
          )}
          <ResultMessage result={result} success="Saved." />
        </div>
      </form>
    </li>
  );
}

export function RegistrationManager({
  defaultMode,
  settingsVersion,
  eventModes,
  groups,
  presidents,
}: {
  defaultMode: RegistrationMode;
  settingsVersion: string | null;
  eventModes: Partial<Record<string, RegistrationMode>>;
  groups: { vertical: string; events: RegistrationEventView[] }[];
  presidents: PresidentView[];
}) {
  return (
    <>
      <Section
        title="Default registration mode"
        description="Applies to every event without its own mode. “Open” uses the event's own registration status and official form link (Events editor)."
      >
        <DefaultMode mode={defaultMode} version={settingsVersion} />
      </Section>
      <Section title="Per-event modes" description="Override the default for single events.">
        <EventModes defaultMode={defaultMode} eventModes={eventModes} groups={groups} />
      </Section>
      <Section
        title="Department presidents"
        description="Shown in the “Contact Dept. President to Register” window of the department's events, only once Published. Publish a personal number only with the president's consent."
      >
        <ul className="flex flex-col gap-3">
          {presidents.map((p) => (
            <PresidentRow key={`${p.departmentId}-${p.version ?? "new"}`} president={p} />
          ))}
        </ul>
      </Section>
    </>
  );
}
