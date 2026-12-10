"use client";

import Link from "next/link";
import {
  useActionState,
  useId,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { CheckCircle2 } from "lucide-react";
import { submitHelpRequestAction } from "@/app/help-desk/actions";
import { TurnstileWidget } from "@/components/ui/turnstile-widget";
import { HELP_CATEGORIES, HELP_LIMITS, type SubmitOutcome } from "@/lib/help-desk";
import { CONSENT_FIELD, CONSENT_VERSION_FIELD } from "@/lib/privacy/consent";

/**
 * The Help Desk request form (Feature 5). Rendered only when the server says the form is open
 * (every security prerequisite met and the administrator's switch on); the server checks all of it
 * again on submit. Field values stay in the form after an error (no automatic reset); the
 * single-use Turnstile token is renewed after every attempt. After success only the reference is
 * shown — nothing the person typed is echoed back.
 */

/** Must equal HONEYPOT_FIELD in src/lib/security/public-write.ts (a test keeps them in step). */
export const HONEYPOT_NAME = "company_website";

export interface HelpDeskEventGroup {
  label: string;
  events: readonly { slug: string; name: string }[];
}

const control =
  "mt-1.5 block w-full rounded-md border border-line-control bg-base px-3 type-body text-fg aria-[invalid=true]:border-accent";

export function HelpDeskForm({
  noticeVersion,
  eventGroups,
}: {
  noticeVersion: string;
  eventGroups: readonly HelpDeskEventGroup[];
}) {
  const [state, dispatch] = useActionState<SubmitOutcome | null, FormData>(
    submitHelpRequestAction,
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
        <p className="type-title text-fg">Your request has been received.</p>
        <p className="type-body text-fg-secondary">
          Your reference is <strong className="text-fg">{state.reference}</strong>. Please quote it
          if you contact the festival team about this request. We will reply using the contact
          details you gave.
        </p>
      </div>
    );
  }

  const errors = state && !state.ok ? (state.errors ?? {}) : {};
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => {
      dispatch(data);
      setAttempt((n) => n + 1);
    });
  };
  const err = (key: string) => (errors[key] ? `${ids}-${key}-error` : undefined);

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-5"
      aria-describedby={`${ids}-required`}
    >
      <p id={`${ids}-required`} className="type-meta text-fg-muted">
        Fields marked * are required. Give an e-mail address or a phone number (or both).
      </p>
      {state && !state.ok && (
        <p
          role="alert"
          className="rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          {state.error}
        </p>
      )}

      <Field id={`${ids}-category`} label="What do you need help with? *" error={errors.category}>
        <select
          id={`${ids}-category`}
          name="category"
          required
          defaultValue=""
          aria-invalid={!!errors.category}
          aria-describedby={err("category")}
          className={`${control} h-11`}
        >
          <option value="" disabled>
            Choose a topic
          </option>
          {HELP_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </Field>

      <Field id={`${ids}-name`} label="Your name *" error={errors.name}>
        <input
          id={`${ids}-name`}
          name="name"
          required
          maxLength={HELP_LIMITS.name}
          autoComplete="name"
          aria-invalid={!!errors.name}
          aria-describedby={err("name")}
          className={`${control} h-11`}
        />
      </Field>

      <fieldset className="flex flex-col gap-5 sm:flex-row" aria-describedby={err("contact")}>
        <legend className="sr-only">How we can reach you</legend>
        <Field id={`${ids}-email`} label="E-mail address" error={errors.email} grow>
          <input
            id={`${ids}-email`}
            name="email"
            type="email"
            inputMode="email"
            maxLength={HELP_LIMITS.email}
            autoComplete="email"
            aria-invalid={!!(errors.email || errors.contact)}
            aria-describedby={err("email")}
            className={`${control} h-11`}
          />
        </Field>
        <Field id={`${ids}-phone`} label="Phone number" error={errors.phone} grow>
          <input
            id={`${ids}-phone`}
            name="phone"
            type="tel"
            inputMode="tel"
            maxLength={30}
            autoComplete="tel"
            aria-invalid={!!(errors.phone || errors.contact)}
            aria-describedby={err("phone")}
            className={`${control} h-11`}
          />
        </Field>
      </fieldset>
      {errors.contact && (
        <p id={`${ids}-contact-error`} className="-mt-3 type-meta text-accent">
          {errors.contact}
        </p>
      )}

      <Field id={`${ids}-eventSlug`} label="Event (optional)" error={errors.eventSlug}>
        <select
          id={`${ids}-eventSlug`}
          name="eventSlug"
          defaultValue=""
          aria-invalid={!!errors.eventSlug}
          aria-describedby={err("eventSlug")}
          className={`${control} h-11`}
        >
          <option value="">Not about a specific event</option>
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
      </Field>

      <Field id={`${ids}-message`} label="Your message *" error={errors.message}>
        <textarea
          id={`${ids}-message`}
          name="message"
          required
          rows={6}
          minLength={HELP_LIMITS.messageMin}
          maxLength={HELP_LIMITS.message}
          aria-invalid={!!errors.message}
          aria-describedby={`${ids}-message-hint ${err("message") ?? ""}`.trim()}
          className={`${control} py-2`}
        />
        <span id={`${ids}-message-hint`} className="mt-1 block type-meta text-fg-muted">
          {HELP_LIMITS.messageMin} – {HELP_LIMITS.message} characters. Please do not include
          passwords, payment details or other sensitive information.
        </span>
      </Field>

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
          and agree that my name, contact details and message are used only to answer this request.
          *
        </label>
        <input type="hidden" name={CONSENT_VERSION_FIELD} value={noticeVersion} />
      </div>

      <TurnstileWidget key={attempt} action="help-desk" />

      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-12 min-h-11 items-center justify-center self-start rounded-md bg-accent-strong px-6 type-button text-on-accent transition-colors hover:bg-accent disabled:opacity-60"
      >
        {pending ? "Sending…" : "Send request"}
      </button>
    </form>
  );
}

function Field({
  id,
  label,
  error,
  grow = false,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  grow?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={grow ? "flex-1" : undefined}>
      <label htmlFor={id} className="type-label text-fg-secondary">
        {label}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="mt-1 type-meta text-accent">
          {error}
        </p>
      )}
    </div>
  );
}
