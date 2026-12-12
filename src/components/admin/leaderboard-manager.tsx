"use client";

import { useState } from "react";
import {
  createEntrantAction,
  createResultAction,
  deleteEntrantAction,
  deleteResultAction,
  saveEntrantAction,
  saveResultAction,
  setEntrantPublishedAction,
  setLeaderboardVisibleAction,
  setResultPublishedAction,
} from "@/app/admin/leaderboard/actions";
import { getVertical } from "@/data/verticals";
import {
  ENTRANT_TYPE_LABELS,
  ENTRANT_TYPES,
  POINTS_MAX,
  type EntrantType,
} from "@/lib/leaderboard";
import type { EventVertical } from "@/types/festival";
import type {
  AdminEntrantView,
  AdminLeaderboardSettingsView,
  AdminPreviewRow,
  AdminResultView,
} from "@/types/admin-leaderboard";
import {
  ResultMessage,
  SourceInputs,
  formObject,
  primaryButton,
  secondaryButton,
  useCollectionAction,
} from "./collection-ui";
import { Section, SelectField, TextField } from "./fields";

/**
 * Leaderboard manager: participants / teams, event results (points with their official source),
 * publication and the page's visibility, plus a ranking preview. Ranks are calculated from the
 * points, never entered. Everything new starts as a draft.
 */

interface EventOption {
  slug: string;
  name: string;
  vertical: EventVertical;
}

const LIMITS = { name: 120, affiliation: 120, note: 200 };
const EMPTY_SOURCE = { sourceKind: "", sourceReference: "", sourceDate: "" };
const TYPE_OPTIONS = ENTRANT_TYPES.map((t) => ({ value: t, label: ENTRANT_TYPE_LABELS[t] }));
const STATUS_OPTIONS = [
  { value: "draft", label: "Draft — not shown on the site" },
  { value: "published", label: "Published — shown while the page is visible" },
] as const;

/* ---------- visibility ---------- */

function VisibilitySwitch({ settings }: { settings: AdminLeaderboardSettingsView }) {
  const { pending, result, run } = useCollectionAction();
  return (
    <Section
      title="Page visibility"
      description={
        settings.visible
          ? "Visible: /leaderboard shows the published results of published participants and teams, and the footer links to it."
          : "Hidden: /leaderboard shows no results (only a short notice) and the footer has no link. Check the preview below first."
      }
    >
      {settings.version === null ? (
        <p role="alert" className="type-body-sm text-fg">
          The visibility setting is missing in the database. Re-apply the leaderboard migration.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(() => setLeaderboardVisibleAction(!settings.visible, settings.version))
            }
            className={settings.visible ? secondaryButton : primaryButton}
          >
            {settings.visible ? "Hide the leaderboard" : "Show the leaderboard"}
          </button>
          <ResultMessage result={result} success="Saved." />
        </div>
      )}
    </Section>
  );
}

/* ---------- preview ---------- */

function PreviewTable({ type, rows }: { type: EntrantType; rows: AdminPreviewRow[] }) {
  const id = `preview-${type}`;
  return (
    <div>
      <h3 id={id} className="type-label text-fg-secondary">
        {ENTRANT_TYPE_LABELS[type]} ranking — overall
      </h3>
      {rows.length === 0 ? (
        <p className="mt-2 type-body-sm text-fg-muted">No results yet.</p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table aria-labelledby={id} className="w-full min-w-[32rem] text-left type-body-sm">
            <thead className="type-meta text-fg-muted">
              <tr className="border-b border-line">
                <th scope="col" className="py-2 pr-3">
                  Rank
                </th>
                <th scope="col" className="py-2 pr-3">
                  Name
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  Points (all)
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  Results
                </th>
                <th scope="col" className="py-2 text-right">
                  Public now
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={`${r.rank}-${r.name}-${r.affiliation}`}
                  className="border-b border-line-subtle"
                >
                  <td className="py-2 pr-3 text-fg tabular-nums">
                    {r.tied ? "=" : ""}
                    {r.rank}
                  </td>
                  <th scope="row" className="py-2 pr-3 font-normal text-fg">
                    {r.name}
                    {r.affiliation && <span className="text-fg-muted"> · {r.affiliation}</span>}
                  </th>
                  <td className="py-2 pr-3 text-right text-fg tabular-nums">{r.points}</td>
                  <td className="py-2 pr-3 text-right text-fg-muted tabular-nums">{r.events}</td>
                  <td className="py-2 text-right text-fg-muted tabular-nums">
                    {r.publicRank === null ? "Not shown" : `#${r.publicRank} · ${r.publicPoints}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ---------- entrants ---------- */

function EntrantFields({
  idPrefix,
  values,
  errors,
}: {
  idPrefix: string;
  values: { entrantType: EntrantType; name: string; affiliation: string; status: string };
  errors: Record<string, string>;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <SelectField
        id={`${idPrefix}-type`}
        name="entrantType"
        label="Type"
        options={TYPE_OPTIONS}
        defaultValue={values.entrantType}
        error={errors.entrantType}
      />
      <SelectField
        id={`${idPrefix}-status`}
        name="status"
        label="Publication"
        options={STATUS_OPTIONS}
        defaultValue={values.status}
        error={errors.status}
      />
      <TextField
        id={`${idPrefix}-name`}
        name="name"
        label="Name (participant or team)"
        maxLength={LIMITS.name}
        hint="As officially registered. The same name, type and affiliation cannot exist twice."
        defaultValue={values.name}
        error={errors.name}
      />
      <TextField
        id={`${idPrefix}-affiliation`}
        name="affiliation"
        label="Affiliation (optional, public)"
        maxLength={LIMITS.affiliation}
        hint="e.g. department or college. Never a phone number or e-mail."
        defaultValue={values.affiliation}
        error={errors.affiliation}
      />
    </div>
  );
}

function AddEntrant() {
  const { pending, result, run, errors } = useCollectionAction();
  const [formKey, setFormKey] = useState(0);
  return (
    <form
      key={formKey}
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        run(
          () => createEntrantAction(formObject(form)),
          () => setFormKey((k) => k + 1),
        );
      }}
      className="flex flex-col gap-4"
      noValidate
    >
      <EntrantFields
        idPrefix="new-entrant"
        values={{ entrantType: "individual", name: "", affiliation: "", status: "draft" }}
        errors={errors}
      />
      <div className="flex flex-wrap items-center gap-4" aria-live="polite">
        <button type="submit" disabled={pending} className={primaryButton}>
          {pending ? "Adding…" : "Add participant / team"}
        </button>
        <ResultMessage result={result} success="Added." />
      </div>
    </form>
  );
}

function EntrantRow({ entrant }: { entrant: AdminEntrantView }) {
  const { pending, result, run, errors } = useCollectionAction();
  const label = `${entrant.name} (${ENTRANT_TYPE_LABELS[entrant.entrantType]})`;
  return (
    <li className="rounded-lg border border-line-subtle p-4">
      <p className="type-body text-fg">
        {entrant.name}
        {entrant.affiliation && <span className="text-fg-muted"> · {entrant.affiliation}</span>}
      </p>
      <p className="type-meta text-fg-muted">
        {ENTRANT_TYPE_LABELS[entrant.entrantType]} ·{" "}
        {entrant.published ? "Published" : "Draft — not shown"} · {entrant.resultCount} result
        {entrant.resultCount === 1 ? "" : "s"}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2" aria-live="polite">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            run(() => setEntrantPublishedAction(entrant.id, entrant.version, !entrant.published))
          }
          className={primaryButton}
        >
          {entrant.published ? "Unpublish" : "Publish"}
          <span className="sr-only">: {label}</span>
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            // The database refuses it as well (RESTRICT); this explains why before trying.
            if (entrant.resultCount > 0) {
              window.alert(
                `${label} still has ${entrant.resultCount} result(s). Delete its results first, then the entry.`,
              );
              return;
            }
            if (window.confirm(`Delete ${label}? This cannot be undone.`))
              run(() => deleteEntrantAction(entrant.id, entrant.version));
          }}
          className={secondaryButton}
        >
          Delete<span className="sr-only">: {label}</span>
        </button>
      </div>
      <details className="mt-3">
        <summary className="inline-flex min-h-11 cursor-pointer items-center type-meta text-fg-secondary hover:text-fg">
          Edit details<span className="sr-only">: {label}</span>
        </summary>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            run(() => saveEntrantAction(entrant.id, entrant.version, formObject(form)));
          }}
          className="mt-3 flex flex-col gap-4"
          noValidate
        >
          <EntrantFields
            idPrefix={`e-${entrant.id}`}
            values={{ ...entrant, status: entrant.published ? "published" : "draft" }}
            errors={errors}
          />
          <div>
            <button type="submit" disabled={pending} className={primaryButton}>
              Save<span className="sr-only">: {label}</span>
            </button>
          </div>
        </form>
      </details>
      <div className="mt-2" aria-live="polite">
        <ResultMessage result={result} success="Saved." />
      </div>
    </li>
  );
}

/* ---------- results ---------- */

function ResultFields({
  idPrefix,
  values,
  errors,
  entrants,
  events,
}: {
  idPrefix: string;
  values: Pick<
    AdminResultView,
    "entrantId" | "eventSlug" | "note" | "sourceKind" | "sourceReference" | "sourceDate"
  > & { points: string; status: string };
  errors: Record<string, string>;
  entrants: AdminEntrantView[];
  events: EventOption[];
}) {
  const entrantOptions = [
    { value: "", label: "Choose…" },
    ...entrants.map((e) => ({
      value: e.id,
      label: `${e.name}${e.affiliation ? ` · ${e.affiliation}` : ""} (${ENTRANT_TYPE_LABELS[e.entrantType]})`,
    })),
  ];
  const eventOptions = [
    { value: "", label: "Choose…" },
    ...events.map((e) => ({
      value: e.slug,
      label: `${getVertical(e.vertical).shortName} — ${e.name}`,
    })),
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          id={`${idPrefix}-entrant`}
          name="entrantId"
          label="Participant / team"
          options={entrantOptions}
          defaultValue={values.entrantId}
          error={errors.entrantId}
        />
        <SelectField
          id={`${idPrefix}-event`}
          name="eventSlug"
          label="Event"
          options={eventOptions}
          defaultValue={values.eventSlug}
          error={errors.eventSlug}
        />
        <TextField
          id={`${idPrefix}-points`}
          name="points"
          label="Points"
          hint={`Whole points, 0 to ${POINTS_MAX}. One result per participant / team and event.`}
          maxLength={6}
          defaultValue={values.points}
          error={errors.points}
        />
        <SelectField
          id={`${idPrefix}-status`}
          name="status"
          label="Publication"
          options={STATUS_OPTIONS}
          defaultValue={values.status}
          error={errors.status}
        />
        <div className="sm:col-span-2">
          <TextField
            id={`${idPrefix}-note`}
            name="note"
            label="Internal note (optional, never shown publicly)"
            maxLength={LIMITS.note}
            defaultValue={values.note}
            error={errors.note}
          />
        </div>
      </div>
      <SourceInputs idPrefix={idPrefix} values={values} errors={errors} />
    </div>
  );
}

function AddResult({ entrants, events }: { entrants: AdminEntrantView[]; events: EventOption[] }) {
  const { pending, result, run, errors } = useCollectionAction();
  const [formKey, setFormKey] = useState(0);
  if (entrants.length === 0)
    return <p className="type-body-sm text-fg-muted">Add a participant or team first.</p>;
  return (
    <form
      key={formKey}
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        run(
          () => createResultAction(formObject(form)),
          () => setFormKey((k) => k + 1),
        );
      }}
      className="flex flex-col gap-4"
      noValidate
    >
      <ResultFields
        idPrefix="new-result"
        values={{
          entrantId: "",
          eventSlug: "",
          points: "",
          note: "",
          status: "draft",
          ...EMPTY_SOURCE,
        }}
        errors={errors}
        entrants={entrants}
        events={events}
      />
      <div className="flex flex-wrap items-center gap-4" aria-live="polite">
        <button type="submit" disabled={pending} className={primaryButton}>
          {pending ? "Recording…" : "Record result"}
        </button>
        <ResultMessage result={result} success="Result recorded." />
      </div>
    </form>
  );
}

function ResultRow({
  item,
  entrants,
  events,
}: {
  item: AdminResultView;
  entrants: AdminEntrantView[];
  events: EventOption[];
}) {
  const { pending, result, run, errors } = useCollectionAction();
  const entrant = entrants.find((e) => e.id === item.entrantId);
  const label = `${entrant?.name ?? "Unknown"} — ${item.points} points`;
  return (
    <li className="rounded-lg border border-line-subtle p-4">
      <p className="type-body text-fg">
        {entrant?.name ?? "Unknown participant"} —{" "}
        <span className="tabular-nums">{item.points}</span> points
      </p>
      <p className="type-meta text-fg-muted">
        {item.published ? "Published" : "Draft — not shown"}
        {entrant && !entrant.published && " · the participant / team is still a draft"}
      </p>
      <p className="mt-1 type-meta break-words text-fg-muted">
        Source: {item.sourceReference} ({item.sourceDate}){item.note && ` · Note: ${item.note}`}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2" aria-live="polite">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            run(() => setResultPublishedAction(item.id, item.version, !item.published))
          }
          className={primaryButton}
        >
          {item.published ? "Unpublish" : "Publish"}
          <span className="sr-only">: {label}</span>
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            if (window.confirm(`Delete the result ${label}? The totals update at once.`))
              run(() => deleteResultAction(item.id, item.version));
          }}
          className={secondaryButton}
        >
          Delete<span className="sr-only">: {label}</span>
        </button>
      </div>
      <details className="mt-3">
        <summary className="inline-flex min-h-11 cursor-pointer items-center type-meta text-fg-secondary hover:text-fg">
          Correct this result<span className="sr-only">: {label}</span>
        </summary>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            run(() => saveResultAction(item.id, item.version, formObject(form)));
          }}
          className="mt-3 flex flex-col gap-4"
          noValidate
        >
          <ResultFields
            idPrefix={`r-${item.id}`}
            values={{
              ...item,
              points: String(item.points),
              status: item.published ? "published" : "draft",
            }}
            errors={errors}
            entrants={entrants}
            events={events}
          />
          <div>
            <button type="submit" disabled={pending} className={primaryButton}>
              Save<span className="sr-only">: {label}</span>
            </button>
          </div>
        </form>
      </details>
      <div className="mt-2" aria-live="polite">
        <ResultMessage result={result} success="Saved." />
      </div>
    </li>
  );
}

/* ---------- manager ---------- */

export function LeaderboardManager({
  settings,
  entrants,
  results,
  events,
  preview,
}: {
  settings: AdminLeaderboardSettingsView;
  entrants: AdminEntrantView[];
  results: AdminResultView[];
  events: EventOption[];
  preview: Record<EntrantType, AdminPreviewRow[]>;
}) {
  const byEvent = events
    .map((e) => ({ event: e, items: results.filter((r) => r.eventSlug === e.slug) }))
    .filter((g) => g.items.length > 0);
  return (
    <div>
      <VisibilitySwitch settings={settings} />

      <Section
        title="Ranking preview"
        description="Calculated from every result, drafts included. “Public now” is what /leaderboard shows at the moment (published only, and only while the page is visible). Equal points share a rank (=)."
      >
        {ENTRANT_TYPES.map((type) => (
          <PreviewTable key={type} type={type} rows={preview[type]} />
        ))}
      </Section>

      <Section
        title="Add a participant or team"
        description="New entries start as drafts. No contact details."
      >
        <AddEntrant />
      </Section>

      <section aria-labelledby="entrants-title" className="mt-10">
        <h2 id="entrants-title" className="type-title text-fg">
          Participants and teams ({entrants.length})
        </h2>
        {entrants.length === 0 ? (
          <p className="mt-4 type-body-sm text-fg-muted">None yet.</p>
        ) : (
          <ul className="mt-4 flex flex-col gap-4">
            {entrants.map((e) => (
              <EntrantRow key={`${e.id}-${e.version}`} entrant={e} />
            ))}
          </ul>
        )}
      </section>

      <Section
        title="Record a result"
        description="The points one participant or team earned in one event, from the official result sheet. New results start as drafts."
      >
        <AddResult entrants={entrants} events={events} />
      </Section>

      <section aria-labelledby="results-title" className="mt-10">
        <h2 id="results-title" className="type-title text-fg">
          Results ({results.length})
        </h2>
        {byEvent.length === 0 ? (
          <p className="mt-4 type-body-sm text-fg-muted">None yet.</p>
        ) : (
          byEvent.map(({ event, items }) => (
            <div key={event.slug} className="mt-6">
              <h3 className="type-label text-fg-secondary">
                {getVertical(event.vertical).shortName} — {event.name}
              </h3>
              <ul className="mt-3 flex flex-col gap-4">
                {items
                  .slice()
                  .sort((a, b) => b.points - a.points)
                  .map((item) => (
                    <ResultRow
                      key={`${item.id}-${item.version}`}
                      item={item}
                      entrants={entrants}
                      events={events}
                    />
                  ))}
              </ul>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
