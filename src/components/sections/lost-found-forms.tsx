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
import { submitLostFoundClaimAction, submitLostFoundReportAction } from "@/app/lost-found/actions";
import { HONEYPOT_NAME } from "@/components/sections/help-desk-form";
import { TurnstileWidget } from "@/components/ui/turnstile-widget";
import {
  LOST_FOUND_CATEGORIES,
  LOST_FOUND_LIMITS,
  REPORT_TYPES,
  type LostFoundOutcome,
  type ReportType,
} from "@/lib/lost-found";
import { CONSENT_FIELD, CONSENT_VERSION_FIELD } from "@/lib/privacy/consent";

/**
 * The public Lost & Found forms (Feature 8): a report of a lost or found item, and a claim on a
 * listed item. Rendered only when the server says submissions are open; the server checks all of
 * it again on submit. Values stay after an error; the single-use Turnstile token is renewed after
 * every attempt. After success only the reference is shown — nothing typed is echoed back.
 */

const control =
  "mt-1.5 block w-full rounded-md border border-line-control bg-base px-3 type-body text-fg aria-[invalid=true]:border-accent";
const L = LOST_FOUND_LIMITS;

function useSubmit(action: (p: LostFoundOutcome | null, d: FormData) => Promise<LostFoundOutcome>) {
  const [state, dispatch] = useActionState<LostFoundOutcome | null, FormData>(action, null);
  const [pending, startTransition] = useTransition();
  const [attempt, setAttempt] = useState(0);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => {
      dispatch(data);
      setAttempt((n) => n + 1);
    });
  };
  const errors = state && !state.ok ? (state.errors ?? {}) : {};
  return { state, pending, attempt, onSubmit, errors };
}

function Done({ reference, children }: { reference: string; children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex flex-col items-center gap-3 rounded-xl border border-accent bg-surface px-6 py-10 text-center"
    >
      <CheckCircle2 aria-hidden strokeWidth={1.5} className="size-8 text-accent" />
      <p className="type-title text-fg">Received — thank you.</p>
      <p className="type-body text-fg-secondary">
        Your reference is <strong className="text-fg">{reference}</strong>. {children}
      </p>
    </div>
  );
}

export function LostFoundReportForm({ noticeVersion }: { noticeVersion: string }) {
  const { state, pending, attempt, onSubmit, errors } = useSubmit(submitLostFoundReportAction);
  const ids = useId();
  const [type, setType] = useState<ReportType>("lost");
  if (state?.ok)
    return (
      <Done reference={state.reference}>
        The organisers will review it. Your name, contact details and exact description are never
        shown publicly; if it is listed, only a short general description appears. Please quote the
        reference if you contact the festival team.
      </Done>
    );
  const err = (key: string) => (errors[key] ? `${ids}-${key}-error` : undefined);

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-5"
      aria-describedby={`${ids}-req`}
    >
      <p id={`${ids}-req`} className="type-meta text-fg-muted">
        Fields marked * are required. Give an e-mail address or a phone number (or both).
      </p>
      {state && !state.ok && <Alert>{state.error}</Alert>}

      <fieldset aria-describedby={err("reportType")}>
        <legend className="type-label text-fg-secondary">I have *</legend>
        <div className="mt-2 flex flex-wrap gap-3">
          {REPORT_TYPES.map((t) => (
            <label
              key={t.value}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-line-control px-4 type-body text-fg has-[:checked]:border-accent"
            >
              <input
                type="radio"
                name="reportType"
                value={t.value}
                checked={type === t.value}
                onChange={() => setType(t.value)}
                className="size-4 accent-[var(--accent)]"
              />
              {t.value === "lost" ? "lost something" : "found something"}
            </label>
          ))}
        </div>
        <ErrorText id={`${ids}-reportType-error`} text={errors.reportType} />
      </fieldset>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          id={`${ids}-title`}
          label="What is it? *"
          error={errors.title}
          hint="For example: black wallet, blue water bottle."
        >
          <input
            id={`${ids}-title`}
            name="title"
            required
            maxLength={L.title}
            aria-invalid={!!errors.title}
            aria-describedby={`${ids}-title-hint ${err("title") ?? ""}`.trim()}
            className={`${control} h-11`}
          />
        </Field>
        <Field id={`${ids}-category`} label="Category *" error={errors.category}>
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
              Choose a category
            </option>
            {LOST_FOUND_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <Field
          id={`${ids}-location`}
          label={type === "lost" ? "Where did you last have it? *" : "Where did you find it? *"}
          error={errors.location}
        >
          <input
            id={`${ids}-location`}
            name="location"
            required
            maxLength={L.location}
            aria-invalid={!!errors.location}
            aria-describedby={err("location")}
            className={`${control} h-11`}
          />
        </Field>
        <Field id={`${ids}-date`} label="Date (approximate is fine) *" error={errors.itemDate}>
          <input
            id={`${ids}-date`}
            name="itemDate"
            type="date"
            required
            aria-invalid={!!errors.itemDate}
            aria-describedby={err("itemDate")}
            className={`${control} h-11`}
          />
        </Field>
      </div>

      <Field
        id={`${ids}-description`}
        label="Description *"
        error={errors.description}
        hint={`${L.descriptionMin} – ${L.description} characters. Only the organisers see this. ${type === "found" ? "Hand the item to the organisers if you can; do not describe ID or card numbers." : "Include details that would help recognise it."} No links.`}
      >
        <textarea
          id={`${ids}-description`}
          name="description"
          required
          rows={5}
          minLength={L.descriptionMin}
          maxLength={L.description}
          aria-invalid={!!errors.description}
          aria-describedby={`${ids}-description-hint ${err("description") ?? ""}`.trim()}
          className={`${control} py-2`}
        />
      </Field>

      <Person ids={ids} errors={errors} err={err} />
      <Protection ids={ids} noticeVersion={noticeVersion} attempt={attempt} action="lost-report">
        my name, contact details and report are used only to deal with this item
      </Protection>
      <Submit pending={pending}>Send report</Submit>
    </form>
  );
}

export function LostFoundClaimForm({
  noticeVersion,
  itemId,
  itemType,
}: {
  noticeVersion: string;
  itemId: string;
  itemType: ReportType;
}) {
  const { state, pending, attempt, onSubmit, errors } = useSubmit(submitLostFoundClaimAction);
  const ids = useId();
  if (state?.ok)
    return (
      <Done reference={state.reference}>
        The organisers will check the details and contact you. Please quote the reference if you
        contact the festival team.
      </Done>
    );
  const err = (key: string) => (errors[key] ? `${ids}-${key}-error` : undefined);
  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-5"
      aria-describedby={`${ids}-req`}
    >
      <p id={`${ids}-req`} className="type-meta text-fg-muted">
        Fields marked * are required. Give an e-mail address or a phone number (or both).
      </p>
      {state && !state.ok && <Alert>{state.error}</Alert>}
      <input type="hidden" name="itemId" value={itemId} />
      <Person ids={ids} errors={errors} err={err} />
      <Field
        id={`${ids}-message`}
        label={
          itemType === "found"
            ? "How can you show it is yours? *"
            : "Where and when did you find it? *"
        }
        error={errors.message}
        hint={`${L.messageMin} – ${L.message} characters. Only the organisers see this. ${itemType === "found" ? "Describe details that are not in the public listing (marks, contents, colour of a case)." : "Say where the item is now."} Never include passwords or full card numbers. No links.`}
      >
        <textarea
          id={`${ids}-message`}
          name="message"
          required
          rows={5}
          minLength={L.messageMin}
          maxLength={L.message}
          aria-invalid={!!errors.message}
          aria-describedby={`${ids}-message-hint ${err("message") ?? ""}`.trim()}
          className={`${control} py-2`}
        />
      </Field>
      <Protection ids={ids} noticeVersion={noticeVersion} attempt={attempt} action="lost-claim">
        my name, contact details and message are used only to deal with this item
      </Protection>
      <Submit pending={pending}>{itemType === "found" ? "Send claim" : "Send message"}</Submit>
    </form>
  );
}

function Person({
  ids,
  errors,
  err,
}: {
  ids: string;
  errors: Record<string, string>;
  err: (key: string) => string | undefined;
}) {
  return (
    <>
      <Field id={`${ids}-name`} label="Your name *" error={errors.name}>
        <input
          id={`${ids}-name`}
          name="name"
          required
          maxLength={L.name}
          autoComplete="name"
          aria-invalid={!!errors.name}
          aria-describedby={err("name")}
          className={`${control} h-11`}
        />
      </Field>
      <fieldset className="flex flex-col gap-5 sm:flex-row" aria-describedby={err("contact")}>
        <legend className="sr-only">How the organisers can reach you</legend>
        <Field id={`${ids}-email`} label="E-mail address" error={errors.email} grow>
          <input
            id={`${ids}-email`}
            name="email"
            type="email"
            inputMode="email"
            maxLength={L.email}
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
    </>
  );
}

function Protection({
  ids,
  noticeVersion,
  attempt,
  action,
  children,
}: {
  ids: string;
  noticeVersion: string;
  attempt: number;
  action: "lost-report" | "lost-claim";
  children: ReactNode;
}) {
  return (
    <>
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
          and agree that {children}. *
        </label>
        <input type="hidden" name={CONSENT_VERSION_FIELD} value={noticeVersion} />
      </div>
      <TurnstileWidget key={attempt} action={action} />
    </>
  );
}

function Submit({ pending, children }: { pending: boolean; children: ReactNode }) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="inline-flex h-12 min-h-11 items-center justify-center self-start rounded-md bg-accent-strong px-6 type-button text-on-accent transition-colors hover:bg-accent disabled:opacity-60"
    >
      {pending ? "Sending…" : children}
    </button>
  );
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
    >
      {children}
    </p>
  );
}

function ErrorText({ id, text }: { id: string; text?: string }) {
  return text ? (
    <p id={id} className="mt-1 type-meta text-accent">
      {text}
    </p>
  ) : null;
}

function Field({
  id,
  label,
  error,
  hint,
  grow = false,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  grow?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={grow ? "flex-1" : undefined}>
      <label htmlFor={id} className="type-label text-fg-secondary">
        {label}
      </label>
      {children}
      {hint && (
        <span id={`${id}-hint`} className="mt-1 block type-meta text-fg-muted">
          {hint}
        </span>
      )}
      <ErrorText id={`${id}-error`} text={error} />
    </div>
  );
}
