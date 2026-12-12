"use client";

import { useSyncExternalStore } from "react";
import {
  countdownState,
  countdownWindow,
  describeDuration,
  formatIstInstant,
  type CountdownState,
  type CountdownWindow,
  type DurationParts,
} from "@/lib/countdown";

/**
 * Countdown (Feature 3) for the festival (homepage hero) or one event (event detail header).
 *
 * - Renders nothing at all without a valid start (see countdownWindow) — no invented dates.
 * - The server and the first client render show the same neutral frame ("--"), because the server
 *   does not know the visitor's "now" (pages are prerendered). Ticking starts after hydration, from
 *   one shared clock aligned to whole seconds; the timer stops when the last countdown unmounts.
 * - The numbers are hidden from assistive tech (they would be read every second); a text summary
 *   to the minute and the start / end time in IST are available instead.
 */

/* ---------- one shared clock for every countdown on the page ---------- */

const listeners = new Set<() => void>();
let now = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function tick() {
  now = Date.now();
  for (const listener of listeners) listener();
  // Next whole second: the display changes exactly on the boundary (targets are whole minutes).
  timer = setTimeout(tick, 1000 - (now % 1000));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    now = Date.now();
    timer = setTimeout(tick, 1000 - (now % 1000));
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
}

const clientNow = () => (listeners.size ? now : Date.now());
const serverNow = () => null;

/** The shared clock, exported for tests (ticking and timer cleanup). */
export const countdownClock = { subscribe, getSnapshot: clientNow, getServerSnapshot: serverNow };

/** The current time, ticking every second on the client; `null` on the server and at hydration. */
function useNow(): number | null {
  return useSyncExternalStore(subscribe, clientNow, serverNow);
}

/* ---------- display ---------- */

type Variant = "hero" | "event";

const UNITS = [
  ["days", "Days"],
  ["hours", "Hours"],
  ["minutes", "Minutes"],
  ["seconds", "Seconds"],
] as const satisfies readonly (readonly [keyof DurationParts, string])[];

const pad = (n: number) => String(n).padStart(2, "0");

function Units({ parts, variant }: { parts: DurationParts | null; variant: Variant }) {
  const hero = variant === "hero";
  return (
    <ol
      aria-hidden
      className={`grid grid-cols-4 ${hero ? "gap-2 sm:gap-3" : "max-w-md gap-2"}`}
      data-testid="countdown-units"
    >
      {UNITS.map(([key, label]) => (
        <li
          key={key}
          className={`flex flex-col items-center rounded-lg border bg-base/60 ${hero ? "border-accent/35 px-2 py-2.5 sm:px-4 sm:py-3" : "border-line px-2 py-2"}`}
        >
          <span
            className={`font-[family-name:var(--font-display)] leading-none font-semibold text-fg tabular-nums ${hero ? "text-[clamp(1.5rem,1.1rem+1.8vw,2.5rem)]" : "text-[clamp(1.25rem,1.05rem+0.9vw,1.75rem)]"}`}
          >
            {parts ? pad(parts[key]) : "--"}
          </span>
          <span className="mt-1.5 type-micro text-fg-muted">{label}</span>
        </li>
      ))}
    </ol>
  );
}

interface Copy {
  upcoming: string;
  live: string;
  liveOpen: string;
  ended: string;
}

function copyFor(variant: Variant, subject: string): Copy {
  return variant === "hero"
    ? {
        upcoming: `${subject} begins in`,
        live: `${subject} is live — ends in`,
        liveOpen: `${subject} is live`,
        ended: `${subject} has concluded`,
      }
    : {
        upcoming: "Starts in",
        live: "Live now — ends in",
        liveOpen: "This event has started",
        ended: "This event has ended",
      };
}

export function Countdown({
  startsAt,
  endsAt,
  variant,
  subject = "",
}: {
  /** Canonical ISO timestamps (with zone), as normalised on the server. */
  startsAt: string | null;
  endsAt: string | null;
  variant: Variant;
  /** The festival's name for the hero ("ASHWAMEDH 2026"); unused for events. */
  subject?: string;
}) {
  const current = useNow();
  const range = countdownWindow(startsAt, endsAt);
  if (!range) return null;
  return (
    <CountdownView
      range={range}
      state={current === null ? null : countdownState(range, current)}
      variant={variant}
      subject={subject}
    />
  );
}

/**
 * The countdown for a known state; `state: null` = not yet known (server render and hydration).
 * Pure, exported for tests.
 */
export function CountdownView({
  range,
  state,
  variant,
  subject,
}: {
  range: CountdownWindow;
  state: CountdownState | null;
  variant: Variant;
  subject: string;
}) {
  const copy = copyFor(variant, subject);
  const hero = variant === "hero";

  let heading: string;
  let parts: DurationParts | null = null;
  if (!state) heading = copy.upcoming;
  else if (state.phase === "upcoming") {
    heading = copy.upcoming;
    parts = state.remaining;
  } else if (state.phase === "live") {
    heading = state.remaining ? copy.live : copy.liveOpen;
    parts = state.remaining;
  } else heading = copy.ended;

  const showUnits = !state || state.phase === "upcoming" || (state.phase === "live" && parts);
  const when =
    state?.phase === "live" && range.end !== null
      ? `Ends ${formatIstInstant(range.end)}`
      : state?.phase === "ended" && range.end !== null
        ? `Ended ${formatIstInstant(range.end)}`
        : `${state && state.phase !== "upcoming" ? "Started" : "Starts"} ${formatIstInstant(range.start)}`;

  return (
    <div
      role="group"
      aria-label={hero ? "Festival countdown" : "Event countdown"}
      data-phase={state?.phase ?? "pending"}
      className={hero ? "flex w-full max-w-md flex-col items-center gap-3" : "flex flex-col gap-3"}
    >
      <p
        className={`flex items-center gap-2 ${hero ? "type-label text-fg-secondary" : "type-chip-label text-fg-muted"}`}
      >
        {state?.phase === "live" && (
          <span
            aria-hidden
            className="size-2 rounded-full bg-accent shadow-[0_0_8px_var(--accent)]"
          />
        )}
        {/* Hidden until the client knows the phase, so it never flashes a wrong message. */}
        <span className={state ? undefined : "invisible"}>{heading}</span>
      </p>
      {showUnits && <Units parts={parts} variant={variant} />}
      {parts && (
        <p className="sr-only">
          {describeDuration(parts)} {state?.phase === "upcoming" ? "to go" : "remaining"}
        </p>
      )}
      <p className={`type-meta text-fg-muted ${state ? "" : "invisible"}`}>{when}</p>
    </div>
  );
}
