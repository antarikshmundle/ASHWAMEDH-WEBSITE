"use client";

import { MessageCircle, Phone, UserRound, X } from "lucide-react";
import { useId, useRef } from "react";
import type { PublicPresident } from "@/lib/registration";

/**
 * "Contact Dept. President to Register" (owner 2026-12-17): the event page's primary CTA while the
 * event's registration mode is contact_president. Opens a modal (native <dialog>: focus moves in,
 * Escape and the backdrop close it, focus returns to the button) with the department president's
 * name and number, and Call / WhatsApp links built from the stored number only.
 */
export function ContactPresidentButton({
  label,
  president,
}: {
  label: string;
  president: PublicPresident;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const close = () => dialogRef.current?.close();

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => dialogRef.current?.showModal()}
        className="inline-flex h-12 min-h-11 w-full items-center justify-center gap-2.5 rounded-md bg-accent-strong px-6 type-button text-on-accent transition-[background-color,box-shadow,transform] duration-150 ease-[var(--ease-standard)] hover:bg-accent hover:glow-sm focus-visible:glow-sm motion-safe:active:scale-[0.98]"
      >
        <Phone aria-hidden className="size-[18px]" />
        {label}
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        // A click on the backdrop (the dialog element itself, outside the card) closes it.
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-fg shadow-panel backdrop:bg-black/70 backdrop:backdrop-blur-sm"
      >
        <div className="p-6 sm:p-7">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="type-label text-accent">Registration</p>
              <h2 id={titleId} className="mt-1 type-title text-fg">
                Contact Dept. President
              </h2>
            </div>
            <button
              type="button"
              onClick={close}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-line-control text-fg-secondary hover:text-fg"
            >
              <X aria-hidden className="size-5" />
              <span className="sr-only">Close</span>
            </button>
          </div>

          <p className="mt-3 type-body-sm text-fg-secondary">
            Registration for this event is handled by the department. Contact the department
            president to register.
          </p>

          <dl className="mt-5 flex flex-col gap-3 rounded-lg border border-line-subtle bg-surface-2 p-4">
            <div>
              <dt className="type-meta text-fg-muted">Department</dt>
              <dd className="type-body text-fg">{president.departmentName}</dd>
            </div>
            <div>
              <dt className="type-meta text-fg-muted">Department President</dt>
              <dd className="flex items-center gap-2 type-body text-fg">
                <UserRound aria-hidden className="size-4 text-accent" />
                {president.name}
              </dd>
            </div>
            <div>
              <dt className="type-meta text-fg-muted">Phone</dt>
              <dd className="type-body text-fg tabular-nums">{president.phone}</dd>
            </div>
          </dl>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <a
              href={president.telHref}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-md bg-accent-strong px-5 type-button text-on-accent hover:bg-accent hover:glow-sm"
            >
              <Phone aria-hidden className="size-[18px]" />
              Call
              <span className="sr-only">
                {" "}
                {president.name}, {president.phone}
              </span>
            </a>
            <a
              href={president.whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-12 items-center justify-center gap-2 rounded-md border border-accent/55 px-5 type-button text-fg hover:border-accent hover:shadow-[0_0_14px_color-mix(in_oklab,var(--accent)_45%,transparent)]"
            >
              <MessageCircle aria-hidden className="size-[18px]" />
              WhatsApp
              <span className="sr-only"> {president.name} (opens in new tab)</span>
            </a>
          </div>
        </div>
      </dialog>
    </>
  );
}
