/**
 * Countdowns (Feature 3): the festival in the homepage hero and individual events on their detail
 * page. Pure — no I/O, no clock of its own (`now` is always passed in), so the server, the client
 * and tests share one definition.
 *
 * Only the structured timestamps the admin entered in Indian time count (festival_settings
 * festival_starts_at / festival_ends_at, events_content starts_at / ends_at). Without a valid
 * start there is no countdown — nothing is ever guessed from the free-text date and time wording.
 */

/** India Standard Time is UTC+05:30 all year (no daylight saving). */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/**
 * Timestamps WITH an explicit zone only: ISO ("2027-02-10T04:00:00Z", "…T09:30:00+05:30") or
 * PostgreSQL text ("2027-02-10 04:00:00+00"). A value without a zone would be read in the
 * browser's own zone, so it is refused.
 */
const INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}(?::?\d{2})?)$/;

/** Milliseconds since the epoch, or `null` for anything that is not a real, zoned timestamp. */
export function parseInstant(value: string | null | undefined): number | null {
  if (typeof value !== "string") return null;
  const match = INSTANT.exec(value.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s = "0", , zone] = match as unknown as string[];
  const [year, month, day, hour, minute, second] = [y, mo, d, h, mi, s].map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return null;
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return null;
  let offsetMinutes = 0;
  if (zone && zone !== "Z") {
    const sign = zone.startsWith("-") ? -1 : 1;
    const digits = zone.slice(1).replace(":", "");
    const oh = Number(digits.slice(0, 2));
    const om = digits.length > 2 ? Number(digits.slice(2, 4)) : 0;
    if (oh > 14 || om > 59) return null;
    offsetMinutes = sign * (oh * 60 + om);
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60_000;
  return Number.isFinite(ms) ? ms : null;
}

/** A stored timestamp as canonical UTC ISO ("2027-02-10T04:00:00.000Z"), or `null`. */
export function normalizeInstant(value: string | null | undefined): string | null {
  const ms = parseInstant(value);
  return ms === null ? null : new Date(ms).toISOString();
}

export interface CountdownWindow {
  start: number;
  /** `null`: no official end was entered. */
  end: number | null;
}

/**
 * The countdown's window, or `null` when there must be no countdown: no start, an unreadable
 * start, an end without a start, an unreadable end, or an end not after the start (the admin and
 * the database refuse these; a corrupted value hides the countdown rather than showing a wrong one).
 */
export function countdownWindow(
  startsAt: string | null | undefined,
  endsAt: string | null | undefined,
): CountdownWindow | null {
  const start = parseInstant(startsAt);
  if (start === null) return null;
  if (endsAt === null || endsAt === undefined || endsAt.trim() === "") return { start, end: null };
  const end = parseInstant(endsAt);
  if (end === null || end <= start) return null;
  return { start, end };
}

export interface DurationParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/**
 * Whole days / hours / minutes / seconds of a positive duration, rounded UP to the second, so the
 * display reaches 00:00:00:00 exactly when the moment arrives (never "0 seconds" while still early).
 */
export function splitDuration(ms: number): DurationParts {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return {
    days: Math.floor(total / 86_400),
    hours: Math.floor((total % 86_400) / 3_600),
    minutes: Math.floor((total % 3_600) / 60),
    seconds: total % 60,
  };
}

export type CountdownState =
  /** Before the start: time until it begins. */
  | { phase: "upcoming"; remaining: DurationParts }
  /** Between start and end: time until it ends; `remaining: null` when no end was entered. */
  | { phase: "live"; remaining: DurationParts | null }
  /** At or after the official end. */
  | { phase: "ended" };

/** The state at `now` (ms). The start belongs to "live", the end to "ended". */
export function countdownState(window: CountdownWindow, now: number): CountdownState {
  if (now < window.start)
    return { phase: "upcoming", remaining: splitDuration(window.start - now) };
  if (window.end === null) return { phase: "live", remaining: null };
  if (now < window.end) return { phase: "live", remaining: splitDuration(window.end - now) };
  return { phase: "ended" };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * An instant as Indian time, e.g. "Wed, 10 Feb 2027, 9:30 AM IST". Computed by hand (fixed +05:30)
 * rather than with Intl, so the server and every browser produce exactly the same text — no
 * hydration mismatch and no dependence on the visitor's time zone or locale data.
 */
export function formatIstInstant(ms: number): string {
  const ist = new Date(ms + IST_OFFSET_MS);
  const hour24 = ist.getUTCHours();
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const minute = String(ist.getUTCMinutes()).padStart(2, "0");
  return `${WEEKDAYS[ist.getUTCDay()]}, ${ist.getUTCDate()} ${MONTHS[ist.getUTCMonth()]} ${ist.getUTCFullYear()}, ${hour12}:${minute} ${hour24 < 12 ? "AM" : "PM"} IST`;
}

/** "2 days, 3 hours, 4 minutes" — for screen readers (seconds left out on purpose). */
export function describeDuration({ days, hours, minutes }: DurationParts): string {
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  return [part(days, "day"), part(hours, "hour"), part(minutes, "minute")].join(", ");
}
