"use client";

import Link from "next/link";
import { useActionState, useId, useState, useTransition, type FormEvent } from "react";
import { CheckCircle2 } from "lucide-react";
import { submitFeedbackAction } from "@/app/feedback/actions";
import { HONEYPOT_NAME, type HelpDeskEventGroup } from "@/components/sections/help-desk-form";
import { TurnstileWidget } from "@/components/ui/turnstile-widget";
import {
  FEEDBACK_LIMITS,
  PUBLISH_CONSENT_FIELD,
  RATINGS,
  type FeedbackOutcome,
} from "@/lib/feedback";
import { CONSENT_FIELD, CONSENT_VERSION_FIELD } from "@/lib/privacy/consent";

/**
 * The feedback form (Feature 6). Rendered only when the server says the form is open (every
 * security prerequisite met and the administrator's switch on); the server checks all of it again
 * on submit. No name or contact details are asked for. Publication needs a separate, optional
 * tick. Values stay after an error; the single-use Turnstile token is renewed after every attempt.
 */

const control =
  "mt-1.5 block w-full rounded-md border border-line-control bg-base px-3 type-body text-fg aria-[invalid=true]:border-accent";

export function FeedbackForm({
  noticeVersion,
  eventGroups,
}: {
  noticeVersion: string;
  eventGroups: readonly HelpDeskEventGroup[];
}) {
  const [state, dispatch] = useActionState<FeedbackOutcome | null, FormData>(
    submitFeedbackAction,
    null,
  );
  const [pending, startTransition] = useTransition();
  const [attempt, setAttempt] = useState(0);
  const ids = useId();

  if (state?.ok) {
    return (
      <div
        role="status"
        className="flex flex-col items-center gap-3 rounded-xl border border-accent bg-surface px-6 py-10 text-center"
      >
        <CheckCircle2 aria-hidden strokeWidth={1.5} className="size-8 text-accent" />
        <p className="type-title text-fg">Thank you — your feedback has been received.</p>
        <p className="type-body text-fg-secondary">
          It is read by the organising team. Nothing is shown on this website unless you allowed it
          and the team has reviewed it.
        </p>
      </div>
    );
  }

  const errors = state && !state.ok ? (state.errors ?? {}) : {};
  const err = (key: string) => (errors[key] ? `${ids}-${key}-error` : undefined);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => {
      dispatch(data);
      setAttempt((n) => n + 1);
    });
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <p className="type-meta text-fg-muted">
        Fields marked * are required. We do not ask for your name or contact details.
      </p>
      {state && !state.ok && (
        <p
          role="alert"
          className="rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          {state.error}
        </p>
      )}

      <fieldset aria-describedby={err("rating")} aria-invalid={!!errors.rating}>
        <legend className="type-label text-fg-secondary">How would you rate it? *</legend>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-5">
          {RATINGS.map((r) => (
            <label
              key={r.value}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-line-control px-3 py-2 type-body-sm text-fg has-[:checked]:border-accent has-[:checked]:bg-surface-2"
            >
              <input
                type="radio"
                name="rating"
                value={r.value}
                required
                className="size-4 accent-[var(--accent)]"
              />
              <span>
                {r.value} — {r.label}
              </span>
            </label>
          ))}
        </div>
        {errors.rating && (
          <p id={`${ids}-rating-error`} className="mt-1 type-meta text-accent">
            {errors.rating}
          </p>
        )}
      </fieldset>

      <div>
        <label htmlFor={`${ids}-eventSlug`} className="type-label text-fg-secondary">
          About (optional)
        </label>
        <select
          id={`${ids}-eventSlug`}
          name="eventSlug"
          defaultValue=""
          aria-invalid={!!errors.eventSlug}
          aria-describedby={err("eventSlug")}
          className={`${control} h-11`}
        >
          <option value="">The festival in general</option>
          {eventGroups.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.events.map((e) => (
                <option key={e.slug} value={e.slug}>
                  {e.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {errors.eventSlug && (
          <p id={`${ids}-eventSlug-error`} className="mt-1 type-meta text-accent">
            {errors.eventSlug}
          </p>
        )}
      </div>

      <div>
        <label htmlFor={`${ids}-comment`} className="type-label text-fg-secondary">
          Comment (optional)
        </label>
        <textarea
          id={`${ids}-comment`}
          name="comment"
          rows={5}
          maxLength={FEEDBACK_LIMITS.comment}
          aria-invalid={!!errors.comment}
          aria-describedby={`${ids}-comment-hint ${err("comment") ?? ""}`.trim()}
          className={`${control} py-2`}
        />
        <span id={`${ids}-comment-hint`} className="mt-1 block type-meta text-fg-muted">
          At most {FEEDBACK_LIMITS.comment} characters. Please do not include names, phone numbers,
          e-mail addresses or other personal details.
        </span>
        {errors.comment && (
          <p id={`${ids}-comment-error`} className="mt-1 type-meta text-accent">
            {errors.comment}
          </p>
        )}
      </div>

      <div className="flex items-start gap-3">
        <input
          id={`${ids}-publish`}
          name={PUBLISH_CONSENT_FIELD}
          type="checkbox"
          value="on"
          className="mt-1 size-5 shrink-0 accent-[var(--accent)]"
        />
        <label htmlFor={`${ids}-publish`} className="type-body-sm text-fg-secondary">
          The organisers may show my comment and rating on this website (without any name), after
          reviewing it. Optional — leave unticked to keep your feedback private.
        </label>
      </div>

      {/* Honeypot: hidden from people and assistive technology; bots fill it in. */}
      <div aria-hidden className="absolute -left-[10000px] size-px overflow-hidden">
        <label htmlFor={`${ids}-hp`}>Leave this field empty</label>
        <input
          id={`${ids}-hp`}
          name={HONEYPOT_NAME}
          tabIndex={-1}
          autoComplete="off"
          defaultValue=""
        />
      </div>

      <div className="flex items-start gap-3">
        <input
          id={`${ids}-consent`}
          name={CONSENT_FIELD}
          type="checkbox"
          value="on"
          required
          className="mt-1 size-5 shrink-0 accent-[var(--accent)]"
        />
        <label htmlFor={`${ids}-consent`} className="type-body-sm text-fg-secondary">
          I have read the{" "}
          <Link href="/privacy" className="text-fg underline underline-offset-4 hover:text-accent">
            privacy notice
          </Link>{" "}
          and agree that my feedback is used to improve the festival. *
        </label>
        <input type="hidden" name={CONSENT_VERSION_FIELD} value={noticeVersion} />
      </div>

      <TurnstileWidget key={attempt} action="feedback" />

      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-12 min-h-11 items-center justify-center self-start rounded-md bg-accent-strong px-6 type-button text-on-accent transition-colors hover:bg-accent disabled:opacity-60"
      >
        {pending ? "Sending…" : "Send feedback"}
      </button>
    </form>
  );
}
