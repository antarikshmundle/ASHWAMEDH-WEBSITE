"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  createDancePlacingAction,
  createDancePointsAction,
  createEventResultAction,
  createWinnerOnlyResultAction,
  saveDancePlacingAction,
  saveDancePointsAction,
  saveEventResultAction,
  saveWinnerOnlyResultAction,
  setDancePlacingPublishedAction,
  setDancePointsPublishedAction,
  setEventResultPublishedAction,
  setWinnerOnlyResultPublishedAction,
  voidDancePlacingAction,
  voidDancePointsAction,
  voidEventResultAction,
  voidWinnerOnlyResultAction,
} from "@/app/admin/results/actions";
import { formatIst } from "@/lib/format-ist";
import { RESULT_FIELDS, withFixedValues } from "@/lib/results-admin-forms";
import { RESULTS_TABS, type ResultsTab } from "@/lib/results-tabs";
import {
  DANCE_POINTS_MAX,
  DANCE_POINTS_MIN,
  DANCE_POSITIONS,
  DANCE_POSITION_LABELS,
  EVENT_POSITIONS,
  EVENT_POSITION_POINTS,
  TROPHY_LABELS,
  type DancePosition,
} from "@/lib/trophies";
import type {
  AdminDancePlacingView,
  AdminDancePointsView,
  AdminEventGroupView,
  AdminEventResultView,
  AdminResolvableTrophyView,
  AdminResultsView,
  AdminWinnerOnlyView,
} from "@/types/admin-results";
import { formObject, primaryButton, secondaryButton } from "./collection-ui";
import { Section, SelectField, TextField } from "./fields";
import {
  ActionMessage,
  Notice,
  NoteAndEvidence,
  OutcomeSummary,
  RowHistory,
  SettingSwitch,
  StandingsTable,
  StateBadge,
  TieDecisionPanel,
  VoidControl,
  usePanelFlash,
  useResultAction,
  type HistoryKind,
  type ResultOutcome,
} from "./results-ui";

/**
 * Results & Trophy admin screen (R2-5): six separate trophy dashboards (never a combined view),
 * the four independent visibility switches, results of removed events and the read-only history.
 * Labels are working labels (U-12 open). Every total, rank and holder shown here was calculated on
 * the server; labels and point values come from src/lib/trophies.ts.
 */

type EventTrophyId = "technomedh" | "cultural-events" | "sports";
type WinnerOnlyId = "marchpast" | "best-ambience-decoration";

const ORDINAL: Record<number, string> = { 1: "1st", 2: "2nd" };
const positionText = (p: number) => ORDINAL[p] ?? `#${p}`;
const danceLabel = (p: number) => DANCE_POSITION_LABELS[p as DancePosition] ?? `#${p}`;
const EVENT_POSITION_OPTIONS = EVENT_POSITIONS.map((p) => ({
  value: String(p),
  label: `${positionText(p)} — ${EVENT_POSITION_POINTS[p]} points`,
}));
const DANCE_POSITION_OPTIONS = DANCE_POSITIONS.map((p) => ({
  value: String(p),
  label: DANCE_POSITION_LABELS[p],
}));
const POINTS_LABEL = `Points (${DANCE_POINTS_MIN}–${DANCE_POINTS_MAX}, whole number)`;
const CREATE_STATUS_OPTIONS = [
  { value: "draft", label: "Draft — not public yet" },
  { value: "published", label: "Published — counts now" },
];

type Departments = AdminResultsView["departments"];
const departmentOptions = (departments: Departments) => [
  { value: "", label: "Choose a department…" },
  ...departments.map((d) => ({ value: d.id, label: d.name })),
];

/** A tab needs a decision only while its first place is tied right now (M2). */
const needsDecision = (s: AdminResolvableTrophyView) => s.outcome.kind === "tie-pending";

/* ---------- one stored result ---------- */

type Input = Record<string, unknown>;
const ACTIONS: Record<
  HistoryKind,
  {
    publish: (id: string, version: string, published: boolean) => Promise<ResultOutcome>;
    save: (id: string, version: string, input: Input) => Promise<ResultOutcome>;
    void: (id: string, version: string, reason: string) => Promise<ResultOutcome>;
  }
> = {
  event: {
    publish: setEventResultPublishedAction,
    save: saveEventResultAction,
    void: voidEventResultAction,
  },
  placing: {
    publish: setDancePlacingPublishedAction,
    save: saveDancePlacingAction,
    void: voidDancePlacingAction,
  },
  points: {
    publish: setDancePointsPublishedAction,
    save: saveDancePointsAction,
    void: voidDancePointsAction,
  },
  winner: {
    publish: setWinnerOnlyResultPublishedAction,
    save: saveWinnerOnlyResultAction,
    void: voidWinnerOnlyResultAction,
  },
};

type RowItem =
  AdminEventResultView | AdminDancePlacingView | AdminDancePointsView | AdminWinnerOnlyView;

type LastAction = "publish" | "unpublish" | "edit" | "void";

/**
 * One stored result. Callers key it by the record id (never the version), so after a change and
 * the page refresh the same component stays mounted: its message, its open panels and the focused
 * button survive (M1). Only the history widget is re-keyed by version, so it reloads.
 */
function ResultRow({
  kind,
  item,
  title,
  label,
  retireOnly = false,
  fixed = {},
  editFields,
  editNotice,
  onCorrect,
}: {
  kind: HistoryKind;
  item: RowItem;
  title: ReactNode;
  /** Plain-text name of the row for buttons and dialogs. */
  label: string;
  /** Removed events: only unpublish and void are possible (A-9). */
  retireOnly?: boolean;
  /** Values the edit always sends (e.g. the event, which can never change). */
  fixed?: Record<string, string>;
  editFields?: (errors: Record<string, string>) => ReactNode;
  /** Extra note shown in the edit form of a published record. */
  editNotice?: string;
  /** Voided rows: opens the add form prefilled for a new, corrected result (L9). */
  onCorrect?: () => void;
}) {
  const { pending, result, run, reject, errors } = useResultAction();
  const [last, setLast] = useState<{ action: LastAction; wasPublished: boolean } | null>(null);
  const headingRef = useRef<HTMLParagraphElement>(null);
  const actions = ACTIONS[kind];
  const voided = item.state === "voided";
  const published = item.state === "published";
  const success =
    last?.action === "edit" && last.wasPublished && item.state === "draft"
      ? "Saved. A result field changed, so this record was unpublished — check it and publish it again."
      : last?.action === "void"
        ? "Voided. It stays in the history and can never change."
        : last?.action === "publish"
          ? "Published."
          : last?.action === "unpublish"
            ? "Unpublished."
            : "Saved.";
  return (
    <li
      className={`rounded-lg border p-4 ${voided ? "border-line bg-surface-2" : "border-line-subtle"}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <p
          ref={headingRef}
          tabIndex={-1}
          className={`type-body outline-none ${voided ? "text-fg-muted line-through" : "text-fg"}`}
        >
          {title}
        </p>
        <StateBadge state={item.state} />
      </div>
      {voided && (
        <p className="mt-1 type-body-sm text-fg-secondary">
          Voided {formatIst(item.voidedAt)} — reason: {item.voidReason}. A voided result can never
          change.
        </p>
      )}
      {item.adminNote && (
        <p className="mt-1 type-meta whitespace-pre-line text-fg-muted">Note: {item.adminNote}</p>
      )}
      {item.sourceKind && (
        <p className="mt-1 type-meta break-words text-fg-muted">
          Evidence: {item.sourceReference}
          {item.sourceDate && ` (${item.sourceDate})`}
        </p>
      )}
      {voided && onCorrect && (
        <div className="mt-3">
          <button type="button" onClick={onCorrect} className={secondaryButton}>
            Enter corrected result<span className="sr-only">: {label}</span>
          </button>
        </div>
      )}
      {!voided && (published || !retireOnly) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {/* One button whose label changes, so keyboard focus stays on it after the refresh. */}
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setLast({ action: published ? "unpublish" : "publish", wasPublished: published });
              run(() => actions.publish(item.id, item.version, !published));
            }}
            className={published ? secondaryButton : primaryButton}
          >
            {published ? "Unpublish" : "Publish"}
            <span className="sr-only">: {label}</span>
          </button>
        </div>
      )}
      {!voided && !retireOnly && editFields && (
        <details className="mt-2">
          <summary className="inline-flex min-h-11 cursor-pointer items-center type-meta text-fg-secondary hover:text-fg">
            Edit<span className="sr-only">: {label}</span>
          </summary>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              setLast({ action: "edit", wasPublished: published });
              run(() =>
                actions.save(item.id, item.version, withFixedValues(formObject(form), fixed)),
              );
            }}
            className="mt-3 flex flex-col gap-4"
            noValidate
          >
            {editFields(errors)}
            <NoteAndEvidence idPrefix={`edit-${item.id}`} values={item} errors={errors} />
            <p className="type-meta text-fg-muted">
              {published && editNotice
                ? editNotice
                : `Saving keeps the current publication state (${published ? "published" : "draft"}).`}
            </p>
            <div>
              <button type="submit" disabled={pending} className={primaryButton}>
                Save changes<span className="sr-only">: {label}</span>
              </button>
            </div>
          </form>
        </details>
      )}
      {!voided && (
        <VoidControl
          label={label}
          idPrefix={`void-${item.id}`}
          pending={pending}
          error={errors.voidReason}
          onInvalid={reject}
          onVoid={(reason) => {
            setLast({ action: "void", wasPublished: published });
            run(
              () => actions.void(item.id, item.version, reason),
              // The void panel disappears with the row's actions: keep focus on the row (M1).
              () => headingRef.current?.focus(),
            );
          }}
        />
      )}
      <RowHistory key={item.version} kind={kind} recordId={item.id} />
      <div className="mt-2" aria-live="polite">
        <ActionMessage result={result} success={success} />
      </div>
    </li>
  );
}

/** Create form shared by the four kinds (new records start as drafts unless chosen otherwise). */
function AddForm({
  idPrefix,
  submit,
  create,
  fixed = {},
  children,
  success = "Saved.",
  onDone,
}: {
  idPrefix: string;
  submit: string;
  create: (input: Input) => Promise<ResultOutcome>;
  /** Values the form always sends; typed values of the same name never override them. */
  fixed?: Record<string, string>;
  children: (errors: Record<string, string>) => ReactNode;
  success?: string;
  /** Called after a success (e.g. when the form itself disappears afterwards). */
  onDone?: () => void;
}) {
  const { pending, result, run, errors } = useResultAction();
  const [formKey, setFormKey] = useState(0);
  return (
    <form
      key={formKey}
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        run(
          () => create(withFixedValues(formObject(form), fixed)),
          () => {
            setFormKey((k) => k + 1);
            onDone?.();
          },
        );
      }}
      className="flex flex-col gap-4"
      noValidate
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {children(errors)}
        <SelectField
          id={`${idPrefix}-status`}
          name={RESULT_FIELDS.status}
          label="Publication"
          options={CREATE_STATUS_OPTIONS}
          defaultValue="draft"
          error={errors.status}
        />
      </div>
      <NoteAndEvidence
        idPrefix={idPrefix}
        values={{ adminNote: "", sourceKind: "", sourceReference: "", sourceDate: "" }}
        errors={errors}
      />
      {errors.form && (
        <p role="alert" className="type-body-sm text-fg">
          {errors.form}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4" aria-live="polite">
        <button type="submit" disabled={pending} className={primaryButton}>
          {pending ? "Saving…" : submit}
        </button>
        <ActionMessage result={result} success={success} />
      </div>
    </form>
  );
}

const DepartmentSelect = ({
  id,
  departments,
  value = "",
  error,
}: {
  id: string;
  departments: Departments;
  value?: string;
  error?: string;
}) => (
  <SelectField
    id={id}
    name={RESULT_FIELDS.department}
    label="Department"
    options={departmentOptions(departments)}
    defaultValue={value}
    error={error}
  />
);

const FieldAlert = ({ message }: { message?: string }) =>
  message ? (
    <p role="alert" className="type-body-sm text-fg sm:col-span-2">
      {message}
    </p>
  ) : null;

/* ---------- shared trophy pieces ---------- */

function TrophyStatus({ state, basis }: { state: AdminResolvableTrophyView; basis: ReactNode }) {
  return (
    <Section title="Trophy status" description={basis}>
      <OutcomeSummary
        outcome={state.outcome}
        decisionPublished={state.current?.published === true && !state.current.stale}
      />
    </Section>
  );
}

function DecisionSection({
  trophy,
  state,
}: {
  trophy: EventTrophyId | "cultural-dance";
  state: AdminResolvableTrophyView;
}) {
  if (state.tieChoices.length < 2 && !state.current && state.superseded.length === 0) return null;
  return (
    <Section
      title="First-place decision"
      description="Only the shared admin account can decide a tied first place. A reason is required. If the results change afterwards, the decision becomes out of date and must be reviewed."
    >
      <TieDecisionPanel trophy={trophy} label={TROPHY_LABELS[trophy]} state={state} />
    </Section>
  );
}

/* ---------- event trophies (Technomedh, Cultural Events, Sports) ---------- */

/** Edit-form note of a published record: which fields unpublish it (U-25, U-26). */
const editNoticeFor = (fields: string) =>
  `This result is published. Changing its ${fields} unpublishes it — you then publish the corrected result again. Changing only the note or evidence keeps it published.`;
const EVENT_EDIT_NOTICE = editNoticeFor("department or position"); // U-25
const PLACING_EDIT_NOTICE = editNoticeFor("department or placing"); // U-26
const POINTS_EDIT_NOTICE = editNoticeFor("department or points"); // U-26
const WINNER_EDIT_NOTICE = editNoticeFor("department"); // U-26

function EventResultRow({
  item,
  eventName,
  departments,
  retireOnly = false,
  onCorrect,
}: {
  item: AdminEventResultView;
  eventName: string;
  departments: Departments;
  retireOnly?: boolean;
  onCorrect?: () => void;
}) {
  const label = `${eventName}, ${positionText(item.position)}: ${item.departmentName}`;
  return (
    <ResultRow
      kind="event"
      item={item}
      label={label}
      retireOnly={retireOnly}
      onCorrect={onCorrect}
      title={
        <>
          <span className="tabular-nums">{positionText(item.position)}</span> —{" "}
          {item.departmentName}
        </>
      }
      fixed={{ eventSlug: item.eventSlug }}
      editNotice={EVENT_EDIT_NOTICE}
      editFields={(errors) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            id={`edit-${item.id}-position`}
            name={RESULT_FIELDS.position}
            label="Position"
            options={EVENT_POSITION_OPTIONS}
            defaultValue={String(item.position)}
            error={errors.position}
          />
          <DepartmentSelect
            id={`edit-${item.id}-department`}
            departments={departments}
            value={item.departmentId}
            error={errors.departmentId}
          />
          <FieldAlert message={errors.eventSlug} />
        </div>
      )}
    />
  );
}

/** One inventory event: its results (stable order) and its add form. */
function EventGroup({
  event,
  departments,
}: {
  event: AdminEventGroupView;
  departments: Departments;
}) {
  const [open, setOpen] = useState(false);
  const [defaults, setDefaults] = useState({ position: "1", key: 0 });
  const focusTarget = useRef<string | null>(null);
  const departmentId = `add-${event.slug}-department`;
  useEffect(() => {
    if (!focusTarget.current) return;
    document.getElementById(focusTarget.current)?.focus();
    focusTarget.current = null;
  }, [defaults]);
  // Stable order (position, then entry order): rows never jump when their state changes (M1).
  const results = [...event.results].sort((a, b) => a.position - b.position);
  return (
    <div className="mt-6 rounded-xl border border-line bg-surface p-5">
      <h3 className="type-body text-fg">{event.name}</h3>
      {results.length === 0 ? (
        <p className="mt-1 type-body-sm text-fg-muted">No result entered yet.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-3">
          {results.map((r) => (
            <EventResultRow
              key={r.id}
              item={r}
              eventName={event.name}
              departments={departments}
              onCorrect={() => {
                // A NEW result for the same event and position; the voided record is untouched.
                focusTarget.current = departmentId;
                setOpen(true);
                setDefaults((d) => ({ position: String(r.position), key: d.key + 1 }));
              }}
            />
          ))}
        </ul>
      )}
      <details className="mt-3" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="inline-flex min-h-11 cursor-pointer items-center type-meta text-accent hover:text-fg">
          Add a result for {event.name}
        </summary>
        <div className="mt-3">
          <AddForm
            key={defaults.key}
            idPrefix={`add-${event.slug}`}
            submit="Add result"
            success="Result added as a new record."
            create={createEventResultAction}
            fixed={{ eventSlug: event.slug }}
          >
            {(errors) => (
              <>
                <SelectField
                  id={`add-${event.slug}-position`}
                  name={RESULT_FIELDS.position}
                  label="Position"
                  options={EVENT_POSITION_OPTIONS}
                  defaultValue={defaults.position}
                  error={errors.position}
                />
                <DepartmentSelect
                  id={departmentId}
                  departments={departments}
                  error={errors.departmentId}
                />
                <FieldAlert message={errors.eventSlug} />
              </>
            )}
          </AddForm>
        </div>
      </details>
    </div>
  );
}

function EventTrophyPanel({ trophy, view }: { trophy: EventTrophyId; view: AdminResultsView }) {
  const state = view.eventTrophies[trophy];
  return (
    <div>
      <TrophyStatus
        state={state}
        basis={`Calculated from published event results: 1st = ${EVENT_POSITION_POINTS[1]} points and 2nd = ${EVENT_POSITION_POINTS[2]} points for each department. Joint places each get the full points.`}
      />
      <DecisionSection trophy={trophy} state={state} />
      <Section
        title="Department standings"
        description="All 14 departments. Equal points share a rank (=). Only published results count; the last column shows what would change if every draft were published."
      >
        <StandingsTable caption={`${TROPHY_LABELS[trophy]} — standings`} rows={state.standings} />
      </Section>
      <section aria-labelledby={`${trophy}-events`} className="mt-10">
        <h2 id={`${trophy}-events`} className="type-title text-fg">
          Event results ({state.events.length} events)
        </h2>
        <p className="mt-1 type-body-sm text-fg-muted">
          Add each department that placed as its own result. Several departments may share 1st or
          2nd; a department can hold only one place per event. Once the public pages are live, a
          published result will also appear on its event page — no switch will apply there.
        </p>
        {state.events.map((event) => (
          <EventGroup key={event.slug} event={event} departments={view.departments} />
        ))}
      </section>
    </div>
  );
}

/** Results stored for events no longer in the inventory — shown once, on their own tab (L6). */
function RemovedEventsPanel({ view }: { view: AdminResultsView }) {
  return (
    <Section
      title="Results of removed events"
      description="These events are no longer in the event list, so their results never count. They can only be unpublished or voided; no new result can be entered for them."
    >
      {view.removedEventResults.length === 0 ? (
        <p className="type-body-sm text-fg-muted">There are no results of removed events.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {view.removedEventResults.map((r) => (
            <EventResultRow
              key={r.id}
              item={r}
              eventName={`${r.eventSlug} (removed event)`}
              departments={view.departments}
              retireOnly
            />
          ))}
        </ul>
      )}
    </Section>
  );
}

/* ---------- Cultural Dance ---------- */

function DanceSwitches({ view }: { view: AdminResultsView }) {
  const s = view.settings;
  return (
    <Section
      title="Dance settings"
      description="Two independent switches. Neither publishes, unpublishes or deletes a result."
    >
      <SettingSwitch
        setting="danceResults"
        label="Dance Results Visibility"
        on={s.danceResults}
        version={s.version}
        whenOn="Once the public pages are live, published Dance results will be shown on the public leaderboard and the homepage section (when those are on)."
        whenOff="Dance results will stay hidden everywhere public, including the homepage section. Nothing is deleted or unpublished."
      />
      <SettingSwitch
        setting="dancePoints"
        label="Dance Points System"
        on={s.dancePoints}
        version={s.version}
        whenOn="The Dance trophy goes to the highest published Dance points. A tie for the highest points needs your decision."
        whenOff="The Dance trophy goes to the department in the published Winner position. Points are kept but not used. All four placings are kept either way."
      />
    </Section>
  );
}

function DancePanel({ view }: { view: AdminResultsView }) {
  const dance = view.dance;
  const flash = usePanelFlash();
  const placingRow = (p: AdminDancePlacingView) => (
    <ResultRow
      key={p.id}
      kind="placing"
      editNotice={PLACING_EDIT_NOTICE}
      item={p}
      label={`Dance ${danceLabel(p.position)}: ${p.departmentName}`}
      title={
        <>
          {danceLabel(p.position)} — {p.departmentName}
        </>
      }
      editFields={(errors) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            id={`edit-${p.id}-position`}
            name={RESULT_FIELDS.position}
            label="Placing"
            options={DANCE_POSITION_OPTIONS}
            defaultValue={String(p.position)}
            error={errors.position}
          />
          <DepartmentSelect
            id={`edit-${p.id}-department`}
            departments={view.departments}
            value={p.departmentId}
            error={errors.departmentId}
          />
        </div>
      )}
    />
  );
  return (
    <div>
      <DanceSwitches view={view} />
      <TrophyStatus
        state={dance}
        basis={
          view.settings.dancePoints
            ? "Dance Points System is ON: the trophy goes to the highest published Dance points."
            : "Dance Points System is OFF: the trophy goes to the department in the published Winner position."
        }
      />
      <DecisionSection trophy="cultural-dance" state={dance} />
      <Section
        title="Placings"
        description="Four placings. Each placing has exactly one department, and a department can hold only one placing. Each placing is published on its own; empty placings are never filled in automatically."
      >
        {flash.node}
        {DANCE_POSITIONS.map((position) => {
          const all = dance.placings.filter((p) => p.position === position);
          const empty = all.every((p) => p.state === "voided");
          return (
            <div key={position} className="rounded-lg border border-line-subtle p-4">
              <h3 className="type-label text-fg-secondary">{DANCE_POSITION_LABELS[position]}</h3>
              {all.length > 0 && (
                <ul className="mt-2 flex flex-col gap-3">{all.map(placingRow)}</ul>
              )}
              {empty && (
                <div className="mt-2">
                  <p className="type-body-sm text-fg-muted">
                    {all.length ? "No active entry." : "Empty."}
                  </p>
                  <details className="mt-1">
                    <summary className="inline-flex min-h-11 cursor-pointer items-center type-meta text-accent hover:text-fg">
                      Enter the {DANCE_POSITION_LABELS[position]}
                    </summary>
                    <div className="mt-3">
                      <AddForm
                        idPrefix={`add-dance-${position}`}
                        submit="Save placing"
                        create={createDancePlacingAction}
                        fixed={{ position: String(position) }}
                        onDone={() => flash.show(`${DANCE_POSITION_LABELS[position]} saved.`)}
                      >
                        {(errors) => (
                          <>
                            <DepartmentSelect
                              id={`add-dance-${position}-department`}
                              departments={view.departments}
                              error={errors.departmentId}
                            />
                            <FieldAlert message={errors.position} />
                          </>
                        )}
                      </AddForm>
                    </div>
                  </details>
                </div>
              )}
            </div>
          );
        })}
      </Section>
      <Section
        title="Dance points"
        description={`Manual points, whole numbers from ${DANCE_POINTS_MIN} to ${DANCE_POINTS_MAX}, at most one entry per department. Each entry is published on its own. ${
          view.settings.dancePoints
            ? "The Points System is ON, so published points decide the trophy."
            : "The Points System is OFF, so points are kept but do not decide anything."
        }`}
      >
        <AddForm
          idPrefix="add-dance-points"
          submit="Add points"
          success="Points added."
          create={createDancePointsAction}
        >
          {(errors) => (
            <>
              <DepartmentSelect
                id="add-dance-points-department"
                departments={view.departments}
                error={errors.departmentId}
              />
              <TextField
                id="add-dance-points-points"
                name={RESULT_FIELDS.points}
                label={POINTS_LABEL}
                maxLength={3}
                defaultValue=""
                error={errors.points}
              />
            </>
          )}
        </AddForm>
        {dance.points.length === 0 ? (
          <p className="type-body-sm text-fg-muted">No Dance points entered yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {dance.points.map((p) => (
              <ResultRow
                key={p.id}
                kind="points"
                editNotice={POINTS_EDIT_NOTICE}
                item={p}
                label={`Dance points of ${p.departmentName}`}
                title={
                  <>
                    {p.departmentName} —{" "}
                    <span className="tabular-nums">
                      {p.points === null ? "invalid stored value" : `${p.points} points`}
                    </span>
                  </>
                }
                editFields={(errors) => (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <DepartmentSelect
                      id={`edit-${p.id}-department`}
                      departments={view.departments}
                      value={p.departmentId}
                      error={errors.departmentId}
                    />
                    <TextField
                      id={`edit-${p.id}-points`}
                      name={RESULT_FIELDS.points}
                      label={POINTS_LABEL}
                      maxLength={3}
                      defaultValue={p.points === null ? "" : String(p.points)}
                      error={errors.points}
                    />
                  </div>
                )}
              />
            ))}
          </ul>
        )}
        <StandingsTable caption="Dance points — standings" rows={dance.standings} />
      </Section>
    </div>
  );
}

/* ---------- winner-only trophies ---------- */

function WinnerOnlyPanel({ trophy, view }: { trophy: WinnerOnlyId; view: AdminResultsView }) {
  const data = view.winnerOnly[trophy];
  const flash = usePanelFlash();
  const hasActive = data.results.some((r) => r.state !== "voided");
  return (
    <div>
      <Section
        title="Trophy status"
        description="One winning department. No points, no standings and no joint winners."
      >
        <p className="type-body text-fg">
          {data.winnerName ? (
            <>
              Published winner: <strong>{data.winnerName}</strong>
            </>
          ) : (
            <strong>No published winner yet.</strong>
          )}
        </p>
      </Section>
      <Section title="Winner">
        {flash.node}
        {data.results.length > 0 && (
          <ul className="flex flex-col gap-3">
            {data.results.map((r: AdminWinnerOnlyView) => (
              <ResultRow
                key={r.id}
                kind="winner"
                editNotice={WINNER_EDIT_NOTICE}
                item={r}
                label={`${TROPHY_LABELS[trophy]} winner: ${r.departmentName}`}
                title={<>Winner — {r.departmentName}</>}
                fixed={{ trophy }}
                editFields={(errors) => (
                  <DepartmentSelect
                    id={`edit-${r.id}-department`}
                    departments={view.departments}
                    value={r.departmentId}
                    error={errors.departmentId}
                  />
                )}
              />
            ))}
          </ul>
        )}
        {!hasActive && (
          <AddForm
            idPrefix={`add-${trophy}`}
            submit="Save winner"
            create={createWinnerOnlyResultAction}
            fixed={{ trophy }}
            onDone={() => flash.show("Winner saved.")}
          >
            {(errors) => (
              <>
                <DepartmentSelect
                  id={`add-${trophy}-department`}
                  departments={view.departments}
                  error={errors.departmentId}
                />
                <FieldAlert message={errors.trophy} />
              </>
            )}
          </AddForm>
        )}
      </Section>
    </div>
  );
}

/* ---------- visibility and history ---------- */

function VisibilityPanel({ view }: { view: AdminResultsView }) {
  const s = view.settings;
  return (
    <Section
      title="Public visibility"
      description="Four independent switches, all OFF until you turn them on. None of them publishes, unpublishes or deletes a result, and none turns another on or off. The public Results pages are added in the next phase; these settings are stored now and will be respected there."
    >
      {s.version === null && (
        <Notice tone="warn">
          The settings row is missing in the database. Re-apply the Results migration.
        </Notice>
      )}
      <SettingSwitch
        setting="publicLeaderboard"
        label="Public leaderboard"
        on={s.publicLeaderboard}
        version={s.version}
        whenOn="The public Results leaderboard will show the published results of the trophies. Dance appears there only while Dance Results Visibility is also ON."
        whenOff="The public Results leaderboard will be hidden. The homepage section and event pages are not affected."
      />
      <SettingSwitch
        setting="homepageSection"
        label="Homepage Results section"
        on={s.homepageSection}
        version={s.version}
        whenOn="The homepage will show the Results & Trophy Winners section above the Campus Navigator. Dance appears there only while Dance Results Visibility is also ON."
        whenOff="The homepage section will be hidden. The public leaderboard is not affected."
      />
      <SettingSwitch
        setting="danceResults"
        label="Dance Results Visibility"
        on={s.danceResults}
        version={s.version}
        whenOn="Published Dance results will be shown on the public leaderboard and the homepage section (when those are on)."
        whenOff="Dance results will stay hidden everywhere public. Nothing is deleted or unpublished."
      />
      <SettingSwitch
        setting="dancePoints"
        label="Dance Points System"
        on={s.dancePoints}
        version={s.version}
        whenOn="The Dance trophy goes to the highest published Dance points."
        whenOff="The Dance trophy goes to the published Winner placing; points are kept but not used."
      />
      <p className="type-body-sm text-fg-muted">
        Once the public pages are live, event pages will show each event’s published results
        whatever these switches say.
      </p>
    </Section>
  );
}

const HISTORY_AREA_OPTIONS = [
  { value: "", label: "All areas" },
  { value: "technomedh", label: TROPHY_LABELS.technomedh },
  { value: "cultural-events", label: TROPHY_LABELS["cultural-events"] },
  { value: "cultural-dance", label: TROPHY_LABELS["cultural-dance"] },
  { value: "sports", label: TROPHY_LABELS.sports },
  { value: "marchpast", label: TROPHY_LABELS.marchpast },
  { value: "best-ambience-decoration", label: TROPHY_LABELS["best-ambience-decoration"] },
  { value: "settings", label: "Visibility settings" },
  { value: "removed-events", label: "Removed events" },
];

function HistoryPanel({ view }: { view: AdminResultsView }) {
  const history = view.history;
  if (history === "unavailable" || history === null)
    return (
      <div className="mt-8">
        <Notice tone="warn">The history could not be loaded. Reload the page to try again.</Notice>
      </div>
    );
  const eventOptions = [
    { value: "", label: "All events" },
    ...(["technomedh", "cultural-events", "sports"] as const).flatMap((t) =>
      view.eventTrophies[t].events.map((e) => ({
        value: e.slug,
        label: `${TROPHY_LABELS[t]} — ${e.name}`,
      })),
    ),
  ];
  const filtered = history.filter.area !== null || history.filter.event !== null;
  return (
    <Section
      title="History"
      description="Every change, written by the database — it cannot be edited here. “By” is the shared admin account, never a person. Newest first."
    >
      {/* A plain GET form: filtering happens on the server and the URL keeps the filter. */}
      <form method="get" action="/admin/results" className="grid gap-4 sm:grid-cols-3 sm:items-end">
        <input type="hidden" name="tab" value="history" />
        <SelectField
          id="history-area"
          name="area"
          label="Trophy / area"
          options={HISTORY_AREA_OPTIONS}
          defaultValue={history.filter.area ?? ""}
        />
        <SelectField
          id="history-event"
          name="event"
          label="Event"
          hint="Choosing an event also selects its trophy."
          options={eventOptions}
          defaultValue={history.filter.event ?? ""}
        />
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryButton}>
            Show
          </button>
          {filtered && (
            <Link
              href="/admin/results?tab=history"
              className={`${secondaryButton} inline-flex items-center`}
            >
              Clear filters
            </Link>
          )}
        </div>
      </form>
      {history.truncated && (
        <p className="type-meta text-fg-muted">
          Only the latest changes are listed. Choose a trophy or event to see more of its history.
        </p>
      )}
      {history.entries.length === 0 ? (
        <p role="status" className="type-body-sm text-fg-muted">
          {filtered ? "No changes match these filters." : "No changes yet."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left type-body-sm">
            <thead className="type-meta text-fg-muted">
              <tr className="border-b border-line">
                <th scope="col" className="py-2 pr-3">
                  When
                </th>
                <th scope="col" className="py-2 pr-3">
                  Trophy / area
                </th>
                <th scope="col" className="py-2 pr-3">
                  Record
                </th>
                <th scope="col" className="py-2 pr-3">
                  What happened
                </th>
                <th scope="col" className="py-2">
                  By
                </th>
              </tr>
            </thead>
            <tbody>
              {history.entries.map((h) => (
                <tr key={h.id} className="border-b border-line-subtle align-top">
                  <td className="py-2 pr-3 whitespace-nowrap text-fg-muted">{formatIst(h.at)}</td>
                  <td className="py-2 pr-3 text-fg">{h.area}</td>
                  <td className="py-2 pr-3 text-fg">{h.subject}</td>
                  <td className="py-2 pr-3 text-fg">{h.summary}</td>
                  <td className="py-2 text-fg-muted">{h.by ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

/* ---------- the screen ---------- */

export function ResultsManager({ view, tab }: { view: AdminResultsView; tab: ResultsTab }) {
  const attention: Partial<Record<ResultsTab, boolean>> = {
    technomedh: needsDecision(view.eventTrophies.technomedh),
    "cultural-events": needsDecision(view.eventTrophies["cultural-events"]),
    sports: needsDecision(view.eventTrophies.sports),
    "cultural-dance": needsDecision(view.dance),
  };
  const removedCount = view.removedEventResults.length;
  const tabs = RESULTS_TABS.filter(
    (t) => t.id !== "removed-events" || removedCount > 0 || tab === "removed-events",
  );
  return (
    <div>
      <nav aria-label="Results sections" className="mt-6">
        <ul className="flex flex-wrap gap-2">
          {tabs.map((t) => (
            <li key={t.id}>
              <Link
                href={`/admin/results?tab=${t.id}`}
                aria-current={t.id === tab ? "page" : undefined}
                className={`inline-flex min-h-11 items-center rounded-md border px-3 type-meta ${
                  t.id === tab
                    ? "border-accent bg-surface-2 text-fg"
                    : "border-line-control text-fg-secondary hover:border-accent/55 hover:text-fg"
                }`}
              >
                {t.label}
                {t.id === "removed-events" && ` (${removedCount})`}
                {attention[t.id] && <span className="ml-1.5 text-accent">• needs decision</span>}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {(tab === "technomedh" || tab === "cultural-events" || tab === "sports") && (
        <EventTrophyPanel trophy={tab} view={view} />
      )}
      {tab === "cultural-dance" && <DancePanel view={view} />}
      {(tab === "marchpast" || tab === "best-ambience-decoration") && (
        <WinnerOnlyPanel trophy={tab} view={view} />
      )}
      {tab === "visibility" && <VisibilityPanel view={view} />}
      {tab === "history" && <HistoryPanel view={view} />}
      {tab === "removed-events" && <RemovedEventsPanel view={view} />}
    </div>
  );
}
