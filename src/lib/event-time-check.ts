import { isoToIstLocal } from "@/lib/format-ist";

/**
 * Admin-only consistency hint (Phase 0): does the free-text date / time an event shows publicly
 * agree with its structured start (starts_at)? Pure. It NEVER blocks a save, never writes and never
 * changes the free text — the free text stays the official wording.
 *
 * Only unambiguous wording is read; anything else is "unchecked" with no message, so a format we
 * cannot read never produces a misleading warning:
 *   dates  2027-02-10 · 10 February 2027 · 10th Feb, 2027 · Wed, 10 Feb 2027 · February 10, 2027
 *   times  9:30 AM · 9 am · 09:30 · 21:00 (optionally followed by "IST")
 * Numeric dates such as 10/02/2027 or 10.02.2027 are ambiguous (day/month order) → unchecked.
 */

export type TimeCheckStatus = "match" | "conflict" | "unchecked";
export interface TimeCheck {
  status: TimeCheckStatus;
  /** Only for a conflict. */
  message: string | null;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
}; // prettier-ignore

const WEEKDAY = /^(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\.?,?\s+/;
const pad = (n: number) => String(n).padStart(2, "0");

function realDate(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day
    ? `${year}-${pad(month)}-${pad(day)}`
    : null;
}

/** "YYYY-MM-DD" for unambiguous date wording, otherwise null. */
export function parseDateText(text: string): string | null {
  const t = text.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ").replace(WEEKDAY, "");
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return realDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)\.?,? (\d{4})$/.exec(t);
  if (m && MONTHS[m[2]!]) return realDate(Number(m[3]), MONTHS[m[2]!]!, Number(m[1]));
  m = /^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/.exec(t);
  if (m && MONTHS[m[1]!]) return realDate(Number(m[3]), MONTHS[m[1]!]!, Number(m[2]));
  return null;
}

/** "HH:mm" (24 h) for unambiguous time wording, otherwise null. */
export function parseTimeText(text: string): string | null {
  const t = text
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/ ?ist$/, "");
  let m = /^(\d{1,2})(?::(\d{2}))? ?(a\.?m\.?|p\.?m\.?)$/.exec(t);
  if (m) {
    const hour = Number(m[1]);
    const minute = Number(m[2] ?? "0");
    if (hour < 1 || hour > 12 || minute > 59) return null;
    const pm = m[3]!.startsWith("p");
    return `${pad((hour % 12) + (pm ? 12 : 0))}:${pad(minute)}`;
  }
  m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (m) {
    const hour = Number(m[1]);
    const minute = Number(m[2]);
    return hour <= 23 && minute <= 59 ? `${pad(hour)}:${pad(minute)}` : null;
  }
  return null;
}

export function checkEventTimeText(input: {
  dateText: string | null | undefined;
  timeText: string | null | undefined;
  startsAt: string | null | undefined;
}): TimeCheck {
  const local = isoToIstLocal(input.startsAt); // "YYYY-MM-DDTHH:mm" in IST, or ""
  if (!local) return { status: "unchecked", message: null };
  const [startDate, startTime] = local.split("T") as [string, string];

  const date = input.dateText ? parseDateText(input.dateText) : null;
  const time = input.timeText ? parseTimeText(input.timeText) : null;
  if (!date && !time) return { status: "unchecked", message: null };

  if (date && date !== startDate)
    return {
      status: "conflict",
      message: `The public date “${input.dateText!.trim()}” is not the same day as the structured start (${startDate}, IST). Check which one is right — saving is not blocked.`,
    };
  if (time && time !== startTime)
    return {
      status: "conflict",
      message: `The public time “${input.timeText!.trim()}” differs from the structured start time (${startTime} IST). Check which one is right — saving is not blocked.`,
    };
  return { status: "match", message: null };
}
