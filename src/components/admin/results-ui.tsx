"use client";

import { AlertCircle, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type ReactNode } from "react";
import {
  loadResultHistoryAction,
  recordTieResolutionAction,
  setResultsSettingAction,
  setTieResolutionPublishedAction,
} from "@/app/admin/results/actions";
import { resultsCopy } from "@/lib/display";
import { formatIst } from "@/lib/format-ist";
import {
  RESULT_FIELDS,
  TIE_FIELDS,
  tieConfirmMessage,
  tieInputErrors,
  tiePayload,
  voidConfirmMessage,
  voidReasonError,
} from "@/lib/results-admin-forms";
import type {
  AdminHistoryEntryView,
  AdminOutcomeView,
  AdminResolvableTrophyView,
  AdminResultState,
  AdminStandingView,
} from "@/types/admin-results";
import { SourceInputs, primaryButton, secondaryButton } from "./collection-ui";
import { TextAreaField } from "./fields";

/**
 * The exact public text shown while first place is tied and undecided, taken from the single
 * pending-wording source (U-5 / U-15 wording not yet approved), so the admin is never told a
 * different text than visitors see.
 */
const PUBLIC_AWAITING = resultsCopy.pendingOwnerWording.awaitingConfirmation;

/**
 * Shared pieces of the Results & Trophy admin screen (R2-5). Display only: every total, rank,
 * trophy holder and tie comes from the server; every change goes through a Server Action, which
 * re-validates everything.
 */

/* ---------- running actions ---------- */

/** What a Results Server Action returns (CollectionOutcome). */
export type ResultOutcome =
  | { ok: true }
  | {
      ok: false;
      reason?: "invalid" | "conflict" | "failed";
      error: string;
      errors?: Record<string, string>;
    };

/**
 * Runs an action, keeps its outcome (including the conflict reason), refreshes on success. An
 * action that ends in a redirect (expired session → sign-in) resolves without an outcome: nothing
 * is reported then, because the page is navigating away (L11).
 */
export function useResultAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ResultOutcome | null>(null);
  const run = (action: () => Promise<ResultOutcome | undefined>, after?: () => void) =>
    start(async () => {
      let outcome: ResultOutcome | undefined;
      try {
        outcome = await action();
      } catch {
        setResult({
          ok: false,
          reason: "failed",
          error: "Something went wrong. Check the connection and try again.",
        });
        return;
      }
      if (!outcome || typeof outcome !== "object") {
        setResult(null);
        return;
      }
      setResult(outcome);
      if (outcome.ok) {
        after?.();
        router.refresh();
      }
    });
  /** Shows a message without calling the server (checks made before a confirmation). */
  const reject = (errors: Record<string, string>) =>
    setResult({
      ok: false,
      reason: "invalid",
      error: "Please fix the marked fields.",
      errors,
    });
  return {
    pending,
    result,
    run,
    reject,
    errors: result && !result.ok ? (result.errors ?? {}) : ({} as Record<string, string>),
  };
}

/** Success, error or version-conflict message (a conflict offers a reload). */
export function ActionMessage({
  result,
  success,
}: {
  result: ResultOutcome | null;
  success: string;
}) {
  const router = useRouter();
  if (!result) return null;
  if (result.ok)
    return (
      <p role="status" className="type-body-sm text-fg">
        {success}
      </p>
    );
  if (result.reason === "conflict")
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-md border border-accent bg-surface-2 px-3 py-2 type-body-sm text-fg"
      >
        <span className="flex items-start gap-1.5">
          <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
          <span>
            <strong>Changed elsewhere.</strong> {result.error} Nothing was saved.
          </span>
        </span>
        <button type="button" onClick={() => router.refresh()} className={secondaryButton}>
          <RefreshCw aria-hidden className="mr-1.5 inline size-4" />
          Reload the latest data
        </button>
      </div>
    );
  return (
    <p role="alert" className="flex items-start gap-1.5 type-body-sm text-fg">
      <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
      {result.error}
    </p>
  );
}

/* ---------- small display pieces ---------- */

export const STATE_LABELS: Record<AdminResultState, string> = {
  draft: "Draft — not public",
  published: "Published",
  voided: "Voided",
};

export function StateBadge({ state }: { state: AdminResultState }) {
  const style =
    state === "published"
      ? "border-accent text-fg"
      : state === "voided"
        ? "border-line text-fg-muted line-through"
        : "border-line-control text-fg-secondary";
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 type-meta ${style}`}
    >
      {STATE_LABELS[state]}
    </span>
  );
}

export function Notice({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: "info" | "warn";
}) {
  return (
    <div
      role={tone === "warn" ? "alert" : "note"}
      className={`rounded-md border ${tone === "warn" ? "border-accent" : "border-line-strong"} bg-surface-2 px-4 py-3 type-body-sm text-fg`}
    >
      {children}
    </div>
  );
}

/** Evidence (optional, U-13) and the admin-only note. */
export function NoteAndEvidence({
  idPrefix,
  values,
  errors,
}: {
  idPrefix: string;
  values: { adminNote: string; sourceKind: string; sourceReference: string; sourceDate: string };
  errors: Record<string, string>;
}) {
  return (
    <>
      <TextAreaField
        id={`${idPrefix}-adminNote`}
        name={RESULT_FIELDS.note}
        label="Admin note (optional, never public)"
        hint="Up to 500 characters. Line breaks are kept."
        rows={3}
        defaultValue={values.adminNote}
        error={errors.adminNote}
      />
      <details>
        <summary className="inline-flex min-h-11 cursor-pointer items-center type-meta text-fg-secondary hover:text-fg">
          Evidence (optional — not needed to publish)
        </summary>
        <div className="mt-3">
          <SourceInputs idPrefix={idPrefix} values={values} errors={errors} />
        </div>
      </details>
    </>
  );
}

/* ---------- history of one record (loaded on demand, L7) ---------- */

export type HistoryKind = "event" | "placing" | "points" | "winner";
type HistoryState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "loaded"; entries: AdminHistoryEntryView[]; complete: boolean };

/**
 * Every past change of one record, read from the database's audit trail only when opened. The
 * parent re-keys it by the record's version, so a change reloads it.
 */
export function RowHistory({ kind, recordId }: { kind: HistoryKind; recordId: string }) {
  const [state, setState] = useState<HistoryState>({ status: "idle" });
  const load = async () => {
    setState({ status: "loading" });
    try {
      const outcome = await loadResultHistoryAction(kind, recordId);
      if (!outcome) return setState({ status: "idle" });
      setState(
        outcome.ok
          ? { status: "loaded", entries: outcome.entries, complete: outcome.complete }
          : { status: "error", error: outcome.error },
      );
    } catch {
      setState({ status: "error", error: "The history could not be loaded. Try again." });
    }
  };
  return (
    <details
      className="mt-2"
      onToggle={(event) => {
        if (event.currentTarget.open && state.status === "idle") void load();
      }}
    >
      <summary className="inline-flex min-h-11 cursor-pointer items-center type-meta text-fg-secondary hover:text-fg">
        History
      </summary>
      <div className="mt-2 type-meta text-fg-muted" aria-live="polite">
        {state.status === "loading" && <p role="status">Loading history…</p>}
        {state.status === "error" && (
          <p role="alert" className="flex flex-wrap items-center gap-2 text-fg">
            {state.error}
            <button type="button" onClick={() => void load()} className={secondaryButton}>
              Try again
            </button>
          </p>
        )}
        {state.status === "loaded" &&
          (state.entries.length === 0 ? (
            <p>No changes recorded.</p>
          ) : (
            <>
              <ol className="flex flex-col gap-1">
                {state.entries.map((h) => (
                  <li key={h.id}>
                    {formatIst(h.at)} · {h.summary}
                    {h.by && ` · by the shared admin account (${h.by})`}
                  </li>
                ))}
              </ol>
              {!state.complete && (
                <p className="mt-1">Only the latest changes are listed; older ones are kept.</p>
              )}
            </>
          ))}
      </div>
    </details>
  );
}

/**
 * Void: mandatory reason (checked before the dialog), explicit "cannot be undone" confirmation
 * (U-22). The record stays in history; a correction is entered as a new result.
 */
export function VoidControl({
  label,
  idPrefix,
  pending,
  error,
  onVoid,
  onInvalid,
}: {
  label: string;
  idPrefix: string;
  pending: boolean;
  error?: string;
  onVoid: (reason: string) => void;
  onInvalid: (errors: Record<string, string>) => void;
}) {
  return (
    <details>
      <summary className="inline-flex min-h-11 cursor-pointer items-center type-meta text-fg-secondary hover:text-fg">
        Void…<span className="sr-only">: {label}</span>
      </summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const reason = String(
            new FormData(event.currentTarget).get(RESULT_FIELDS.voidReason) ?? "",
          );
          const missing = voidReasonError(reason);
          if (missing) return onInvalid({ voidReason: missing });
          if (window.confirm(voidConfirmMessage(label))) onVoid(reason);
        }}
        className="mt-3 flex flex-col gap-3"
        noValidate
      >
        <TextAreaField
          id={`${idPrefix}-voidReason`}
          name={RESULT_FIELDS.voidReason}
          label="Reason for voiding (required)"
          hint="Kept in the history. Voiding cannot be undone."
          rows={2}
          defaultValue=""
          error={error}
        />
        <div>
          <button type="submit" disabled={pending} className={secondaryButton}>
            Void permanently<span className="sr-only">: {label}</span>
          </button>
        </div>
      </form>
    </details>
  );
}

/* ---------- settings switches (four independent, C-11) ---------- */

export type ResultsSettingKey =
  "publicLeaderboard" | "homepageSection" | "danceResults" | "dancePoints";

export function SettingSwitch({
  setting,
  label,
  on,
  version,
  whenOn,
  whenOff,
}: {
  setting: ResultsSettingKey;
  label: string;
  on: boolean;
  version: string | null;
  whenOn: ReactNode;
  whenOff: ReactNode;
}) {
  const { pending, result, run } = useResultAction();
  /** The value the admin asked for — the success message never depends on pre-refresh state. */
  const [sent, setSent] = useState<boolean | null>(null);
  const id = `setting-${setting}`;
  return (
    <div className="rounded-lg border border-line-subtle p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p id={id} className="type-body text-fg">
          {label}: <strong>{on ? "ON" : "OFF"}</strong>
        </p>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={id}
          disabled={pending || version === null}
          onClick={() => {
            const next = !on;
            setSent(next);
            run(() => setResultsSettingAction(setting, next, version));
          }}
          className={on ? secondaryButton : primaryButton}
        >
          {pending ? "Saving…" : on ? "Turn off" : "Turn on"}
        </button>
      </div>
      <p className="mt-2 type-body-sm text-fg-secondary">{on ? whenOn : whenOff}</p>
      <div className="mt-2" aria-live="polite">
        <ActionMessage result={result} success={switchSuccess(label, sent)} />
      </div>
    </div>
  );
}

/** Success text of a switch, from the value that was SENT. */
export const switchSuccess = (label: string, sent: boolean | null) =>
  sent === null ? "Saved." : `${label} turned ${sent ? "ON" : "OFF"}.`;

/* ---------- boards ---------- */

export function StandingsTable({
  caption,
  rows,
  unit = "points",
}: {
  caption: string;
  rows: AdminStandingView[];
  unit?: string;
}) {
  const shared = (key: "rank" | "draftRank", rank: number) =>
    rows.filter((r) => r[key] === rank).length > 1;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[30rem] text-left type-body-sm">
        <caption className="pb-2 text-left type-label text-fg-secondary">{caption}</caption>
        <thead className="type-meta text-fg-muted">
          <tr className="border-b border-line">
            <th scope="col" className="py-2 pr-3">
              Rank
            </th>
            <th scope="col" className="py-2 pr-3">
              Department
            </th>
            <th scope="col" className="py-2 pr-3 text-right">
              Published {unit}
            </th>
            <th scope="col" className="py-2 text-right">
              If drafts were published
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.departmentId} className="border-b border-line-subtle">
              <td className="py-2 pr-3 text-fg tabular-nums">
                {shared("rank", r.rank) ? "=" : ""}
                {r.rank}
              </td>
              <th scope="row" className="py-2 pr-3 font-normal text-fg">
                {r.name}
              </th>
              <td className="py-2 pr-3 text-right text-fg tabular-nums">{r.points}</td>
              <td className="py-2 text-right text-fg-muted tabular-nums">
                {shared("draftRank", r.draftRank) ? "=" : ""}
                {r.draftRank} · {r.draftPoints}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- trophy outcome ---------- */

export function OutcomeSummary({
  outcome,
  decisionPublished,
}: {
  outcome: AdminOutcomeView;
  decisionPublished: boolean;
}) {
  switch (outcome.kind) {
    case "no-result":
      return (
        <p className="type-body text-fg">
          <strong>No holder yet.</strong>{" "}
          <span className="text-fg-secondary">No published result decides this trophy yet.</span>
        </p>
      );
    case "winner":
      return (
        <p className="type-body text-fg">
          Current holder (from published results): <strong>{outcome.names.join(", ")}</strong>
        </p>
      );
    case "tie-pending":
      return (
        <p className="type-body text-fg">
          <strong>Awaiting your decision:</strong> first place is tied between{" "}
          {outcome.tied.map((t) => t.name).join(", ")} on {outcome.points}. Until a decision is
          recorded and published, the public sees “{PUBLIC_AWAITING}” with the tied departments and
          no trophy holder.
        </p>
      );
    default:
      return (
        <p className="type-body text-fg">
          {outcome.kind === "resolved-joint" ? "Joint holders" : "Holder"} by admin decision:{" "}
          <strong>{outcome.names.join(", ")}</strong>{" "}
          <span className="text-fg-secondary">
            (first place was tied between {outcome.tied.map((t) => t.name).join(", ")})
            {!decisionPublished &&
              ` — the decision is not published, so the public still sees “${PUBLIC_AWAITING}” with the tied departments.`}
          </span>
        </p>
      );
  }
}

/* ---------- manual first-place decisions (U-5, U-14, U-15, U-23) ---------- */

function DecisionCard({
  decision,
  current,
  stillTied,
}: {
  decision: NonNullable<AdminResolvableTrophyView["current"]>;
  current: boolean;
  /** First place is tied right now (only then does a stale decision need action). */
  stillTied: boolean;
}) {
  const { pending, result, run } = useResultAction();
  return (
    <div className="rounded-lg border border-line-subtle p-4">
      <p className="type-body text-fg">
        {decision.outcome === "joint" ? "Joint award" : "Single winner"}:{" "}
        <strong>{decision.departmentNames.join(", ")}</strong>
      </p>
      <p className="mt-1 type-meta text-fg-muted">
        Tied at the time: {decision.tied.map((t) => `${t.name} (${t.points})`).join(", ")}
      </p>
      <p className="mt-1 type-body-sm whitespace-pre-line text-fg-secondary">
        Reason: {decision.reason}
      </p>
      <p className="mt-1 type-meta text-fg-muted">
        Recorded by the shared admin account ({decision.resolvedBy}) ·{" "}
        {formatIst(decision.resolvedAt)} ·{" "}
        {decision.supersededAt
          ? `Replaced ${formatIst(decision.supersededAt)}`
          : decision.published
            ? "Published"
            : "Not published"}
      </p>
      {current &&
        decision.stale &&
        (stillTied ? (
          <p role="alert" className="mt-2 flex items-start gap-1.5 type-body-sm text-fg">
            <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
            Results changed since this decision — review required. It no longer applies; record a
            new decision below.
          </p>
        ) : (
          <p role="note" className="mt-2 type-body-sm text-fg-secondary">
            Out of date: the results changed and first place is no longer tied, so this decision no
            longer applies. No decision is needed now; it stays in the history.
          </p>
        ))}
      {current && (
        <div className="mt-3 flex flex-wrap items-center gap-3" aria-live="polite">
          {decision.published ? (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                run(() => setTieResolutionPublishedAction(decision.id, decision.version, false))
              }
              className={secondaryButton}
            >
              Unpublish decision
            </button>
          ) : (
            !decision.stale && (
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  run(() => setTieResolutionPublishedAction(decision.id, decision.version, true))
                }
                className={primaryButton}
              >
                Publish decision
              </button>
            )
          )}
          <ActionMessage result={result} success="Saved." />
        </div>
      )}
    </div>
  );
}

export function TieDecisionPanel({
  trophy,
  label,
  state,
}: {
  trophy: string;
  label: string;
  state: AdminResolvableTrophyView;
}) {
  const { pending, result, run, reject, errors } = useResultAction();
  const [formKey, setFormKey] = useState(0);
  const choices = state.tieChoices;
  const choicesErrorId = `tie-${trophy}-choices-error`;
  const stillTied = state.outcome.kind === "tie-pending" || choices.length >= 2;
  return (
    <div className="flex flex-col gap-4">
      {state.current && <DecisionCard decision={state.current} current stillTied={stillTied} />}
      {choices.length >= 2 ? (
        <form
          key={formKey}
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const chosen = data.getAll(TIE_FIELDS.choices).map(String);
            const reason = String(data.get(TIE_FIELDS.reason) ?? "");
            const missing = tieInputErrors(chosen, reason);
            if (Object.keys(missing).length) return reject(missing);
            const message = tieConfirmMessage({
              label,
              choices,
              chosen,
              replacing: state.current !== null,
            });
            if (!window.confirm(message)) return;
            run(
              () =>
                recordTieResolutionAction(
                  tiePayload({
                    trophy,
                    chosen,
                    reason,
                    publish: data.get(TIE_FIELDS.publish),
                    currentId: state.current?.id ?? null,
                    fingerprint: state.fingerprint,
                  }),
                ),
              () => setFormKey((k) => k + 1),
            );
          }}
          className="flex flex-col gap-4 rounded-lg border border-line-subtle p-4"
          noValidate
        >
          <fieldset aria-describedby={errors.departmentIds ? choicesErrorId : undefined}>
            <legend className="type-label text-fg-secondary">
              {state.current ? "Record a new decision" : "Decide first place"} — choose one
              department (single winner) or several (joint award)
            </legend>
            <div className="mt-2 flex flex-col gap-2">
              {choices.map((c) => (
                <label key={c.id} className="flex min-h-11 items-center gap-3 type-body text-fg">
                  <input
                    type="checkbox"
                    name={TIE_FIELDS.choices}
                    value={c.id}
                    aria-invalid={errors.departmentIds ? true : undefined}
                    className="size-5"
                  />
                  {c.name} <span className="text-fg-muted tabular-nums">({c.points})</span>
                </label>
              ))}
            </div>
            {errors.departmentIds && (
              <p
                id={choicesErrorId}
                className="mt-1.5 flex items-start gap-1.5 type-body-sm text-fg"
              >
                <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
                {errors.departmentIds}
              </p>
            )}
          </fieldset>
          <TextAreaField
            id={`tie-${trophy}-reason`}
            name={TIE_FIELDS.reason}
            label="Reason (required)"
            hint="Kept permanently with the decision. Not shown publicly."
            rows={3}
            defaultValue=""
            error={errors.reason}
          />
          <label className="flex min-h-11 items-center gap-3 type-body-sm text-fg">
            <input type="checkbox" name={TIE_FIELDS.publish} className="size-5" />
            Publish this decision now (otherwise it is saved unpublished)
          </label>
          <div className="flex flex-wrap items-center gap-4" aria-live="polite">
            <button type="submit" disabled={pending} className={primaryButton}>
              {pending ? "Recording…" : "Record decision"}
            </button>
            <ActionMessage result={result} success="Decision recorded." />
          </div>
        </form>
      ) : (
        <p className="type-body-sm text-fg-muted">
          A decision is needed only when the published first place is tied.
        </p>
      )}
      {state.superseded.length > 0 && (
        <details>
          <summary className="inline-flex min-h-11 cursor-pointer items-center type-meta text-fg-secondary hover:text-fg">
            Earlier decisions ({state.superseded.length})
          </summary>
          <div className="mt-2 flex flex-col gap-3">
            {state.superseded.map((d) => (
              <DecisionCard key={d.id} decision={d} current={false} stillTied={false} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

/** Keeps a focusable status message for a panel whose form disappears after success (M1). */
export function usePanelFlash() {
  const [flash, setFlash] = useState<string | null>(null);
  const ref = useRef<HTMLParagraphElement>(null);
  const show = (message: string) => {
    setFlash(message);
    requestAnimationFrame(() => ref.current?.focus());
  };
  const node = (
    <p ref={ref} tabIndex={-1} role="status" className="type-body-sm text-fg">
      {flash}
    </p>
  );
  return { show, node: flash ? node : null };
}
