const IST = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

/** India Standard Time is UTC+05:30 all year (no daylight saving). */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** Parses a database timestamp: PostgreSQL text ("…10:00:00.12+00") or ISO ("…T10:00:00+00:00"). */
function parseDbTimestamp(value: string): Date {
  return new Date(value.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
}

/** A database timestamp shown in Indian time (admin UI), or "—" when missing or unreadable. */
export function formatIst(value: string | null | undefined): string {
  if (!value) return "—";
  const date = parseDbTimestamp(value);
  return Number.isNaN(date.getTime()) ? "—" : `${IST.format(date)} IST`;
}

/* ---------- IST wall-clock values (Phase 0: <input type="datetime-local">) ---------- */

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/**
 * An IST wall-clock value as typed in `<input type="datetime-local">` ("2027-02-10T09:30") → ISO
 * with the fixed +05:30 offset ("2027-02-10T09:30:00+05:30"), or `null` when it is not exactly that
 * shape or not a real calendar time. Values with a zone ("Z", "+01:00") or seconds are refused.
 */
export function istLocalToIso(value: string): string | null {
  const match = LOCAL.exec(value.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi] = match as unknown as [string, string, string, string, string, string];
  const [year, month, day, hour, minute] = [y, mo, d, h, mi].map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  if (hour > 23 || minute > 59) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1) return null;
  if (check.getUTCDate() !== day) return null;
  return `${y}-${mo}-${d}T${h}:${mi}:00+05:30`;
}

/** A stored timestamp as an IST `datetime-local` value ("2027-02-10T09:30"), or "" when unusable. */
export function isoToIstLocal(value: string | null | undefined): string {
  if (!value) return "";
  const date = parseDbTimestamp(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 16);
}

/** The IST calendar year of an instant (for validation windows relative to "today"). */
export function istYear(date: Date): number {
  return new Date(date.getTime() + IST_OFFSET_MS).getUTCFullYear();
}
