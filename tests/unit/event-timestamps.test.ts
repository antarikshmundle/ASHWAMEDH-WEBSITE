import { describe, expect, it } from "vitest";
import { eventInventory } from "@/data/events";
import { checkEventTimeText, parseDateText, parseTimeText } from "@/lib/event-time-check";
import {
  TIMESTAMP_YEARS,
  parseEventForm,
  recordToFormValues,
  validateEventForm,
  type EventFormValues,
} from "@/lib/cms/event-form";
import type { EventContentRecord } from "@/lib/cms/schema";
import { rowToFormValues, validateSettingsForm } from "@/lib/cms/settings-form";
import { formatIst, istLocalToIso, istYear, isoToIstLocal } from "@/lib/format-ist";

/** Phase 0 track A — IST datetime-local handling, form validation and the conflict hint. */

const identity = eventInventory.find((e) => e.slug === "zero-code")!;
const TODAY = new Date("2026-12-09T06:00:00Z");
const SOURCE = {
  sourceKind: "owner-confirmed",
  sourceReference: "Organising committee",
  sourceDate: "2026-12-08",
};
const values = (extra: Partial<EventFormValues> = {}): EventFormValues => ({
  ...recordToFormValues(null),
  ...extra,
});
const check = (extra: Partial<EventFormValues>, today = TODAY) =>
  validateEventForm(identity, values(extra), { today });
const errorsOf = (extra: Partial<EventFormValues>, today = TODAY) => {
  const result = check(extra, today);
  return result.ok ? {} : result.errors;
};

describe("IST datetime-local helpers", () => {
  it("converts a wall-clock IST value to ISO with +05:30", () => {
    expect(istLocalToIso("2027-02-10T09:30")).toBe("2027-02-10T09:30:00+05:30");
    expect(istLocalToIso(" 2027-02-10T00:00 ")).toBe("2027-02-10T00:00:00+05:30");
    expect(istLocalToIso("2028-02-29T23:59")).toBe("2028-02-29T23:59:00+05:30");
  });

  it("refuses anything that is not exactly a real YYYY-MM-DDTHH:mm", () => {
    for (const bad of [
      "",
      "2027-02-30T09:30",
      "2027-02-29T09:30",
      "2027-13-01T09:30",
      "2027-02-10T24:00",
      "2027-02-10T09:60",
      "2027-02-10T09:30:00",
      "2027-02-10T09:30Z",
      "2027-02-10T09:30+05:30",
      "2027-02-10 09:30",
      "10/02/2027 09:30",
    ])
      expect(istLocalToIso(bad), bad).toBeNull();
  });

  it("shows stored timestamps (ISO or PostgreSQL text) as IST datetime-local", () => {
    expect(isoToIstLocal("2027-02-10T04:00:00+00:00")).toBe("2027-02-10T09:30");
    expect(isoToIstLocal("2027-02-10 04:00:00+00")).toBe("2027-02-10T09:30");
    expect(isoToIstLocal("2027-02-09T18:30:00+00:00")).toBe("2027-02-10T00:00"); // IST midnight
    expect(isoToIstLocal("2027-02-10T09:30:00+05:30")).toBe("2027-02-10T09:30");
    expect(isoToIstLocal(null)).toBe("");
    expect(isoToIstLocal(undefined)).toBe("");
    expect(isoToIstLocal("garbage")).toBe("");
    // Round trip.
    expect(isoToIstLocal(istLocalToIso("2027-03-01T18:45"))).toBe("2027-03-01T18:45");
    expect(formatIst("2027-02-10T04:00:00+00:00")).toMatch(/IST$/);
  });

  it("uses the IST year at the year boundary", () => {
    expect(istYear(new Date("2026-12-31T18:29:00Z"))).toBe(2026);
    expect(istYear(new Date("2026-12-31T18:30:00Z"))).toBe(2027);
  });
});

describe("event form — structured start / end", () => {
  it("parses the two inputs and sends ISO values (null when empty)", () => {
    const data = new FormData();
    data.set("startsAt", "2027-02-10T09:30");
    data.set("endsAt", "");
    const parsed = parseEventForm(data);
    expect(parsed.startsAt).toBe("2027-02-10T09:30");
    expect(parsed.endsAt).toBe("");

    const result = check({ ...SOURCE, startsAt: "2027-02-10T09:30", endsAt: "2027-02-10T17:00" });
    expect(result.ok && result.content).toMatchObject({
      starts_at: "2027-02-10T09:30:00+05:30",
      ends_at: "2027-02-10T17:00:00+05:30",
    });
    const cleared = check({ ...SOURCE, venue: "Hall" });
    // Always present so that saving an emptied field clears it in the database.
    expect(cleared.ok && cleared.content).toMatchObject({ starts_at: null, ends_at: null });
  });

  it("re-displays stored values in IST; a revision without the keys shows empty fields", () => {
    const record = {
      event_slug: "zero-code",
      description: null,
      rules: null,
      eligibility: null,
      registration_status: "not-open",
      event_coordinators: [],
      starts_at: "2027-02-10T04:00:00+00:00",
      ends_at: null,
    } as unknown as EventContentRecord;
    const shown = recordToFormValues(record);
    expect(shown.startsAt).toBe("2027-02-10T09:30");
    expect(shown.endsAt).toBe("");
    const withoutKeys: Record<string, unknown> = { ...record };
    delete withoutKeys.starts_at;
    delete withoutKeys.ends_at;
    expect(recordToFormValues(withoutKeys as unknown as EventContentRecord).startsAt).toBe("");
  });

  it("validates range, order, and the official source", () => {
    expect(errorsOf({ ...SOURCE, startsAt: "2027-02-31T09:00" })).toHaveProperty("startsAt");
    expect(errorsOf({ ...SOURCE, endsAt: "2027-02-10T09:00" })).toEqual({
      endsAt: "Set the start first.",
    });
    expect(
      errorsOf({ ...SOURCE, startsAt: "2027-02-10T09:00", endsAt: "2027-02-10T09:00" }),
    ).toEqual({ endsAt: "The end must be after the start." });
    expect(
      errorsOf({ ...SOURCE, startsAt: "2027-02-10T09:00", endsAt: "2027-02-09T23:00" }),
    ).toEqual({ endsAt: "The end must be after the start." });
    // A timestamp is content: it needs the source like the free-text date.
    expect(Object.keys(errorsOf({ startsAt: "2027-02-10T09:00" })).sort()).toEqual([
      "sourceDate",
      "sourceKind",
      "sourceReference",
    ]);
  });

  it("allows years relative to today (never a fixed range)", () => {
    expect(TIMESTAMP_YEARS).toEqual({ before: 1, after: 3 });
    // Today 2026 (IST) → 2025 … 2029.
    expect(check({ ...SOURCE, startsAt: "2025-01-01T00:00" }).ok).toBe(true);
    expect(check({ ...SOURCE, startsAt: "2029-12-31T23:59" }).ok).toBe(true);
    expect(errorsOf({ ...SOURCE, startsAt: "2024-12-31T23:59" }).startsAt).toBe(
      "Use a date between 2025 and 2029.",
    );
    expect(errorsOf({ ...SOURCE, startsAt: "2030-01-01T00:00" })).toHaveProperty("startsAt");
    // Years later, the window moves with "today".
    const later = new Date("2031-06-01T00:00:00Z");
    expect(
      check({ ...SOURCE, sourceDate: "2031-05-01", startsAt: "2034-02-10T09:00" }, later).ok,
    ).toBe(true);
    expect(
      errorsOf({ ...SOURCE, sourceDate: "2031-05-01", startsAt: "2027-02-10T09:00" }, later),
    ).toHaveProperty("startsAt");
  });

  it("leaves the free-text date and time exactly as typed", () => {
    const result = check({
      ...SOURCE,
      date: "Wed, 10 Feb 2027",
      time: "Morning session",
      startsAt: "2027-02-11T09:00",
    });
    expect(result.ok && result.content).toMatchObject({
      event_date: "Wed, 10 Feb 2027",
      event_time: "Morning session",
    });
  });
});

describe("festival settings — festival start / end", () => {
  const SETTINGS_TODAY = new Date("2026-12-09T06:00:00Z");
  const settingsSource = {
    sourceKind: "owner-confirmed",
    sourceReference: "Organising committee",
    sourceDate: "2026-12-08",
  };

  it("sends ISO values, null when empty, and validates like the event form", () => {
    const ok = validateSettingsForm(
      {
        ...rowToFormValues(null),
        ...settingsSource,
        festivalStartsAt: "2027-02-10T09:00",
        festivalEndsAt: "2027-02-12T21:00",
      },
      SETTINGS_TODAY,
    );
    expect(ok.ok && ok.payload).toMatchObject({
      festival_starts_at: "2027-02-10T09:00:00+05:30",
      festival_ends_at: "2027-02-12T21:00:00+05:30",
    });
    const empty = validateSettingsForm(rowToFormValues(null), SETTINGS_TODAY);
    expect(empty.ok && empty.payload).toMatchObject({
      festival_starts_at: null,
      festival_ends_at: null,
    });
    const bad = validateSettingsForm(
      { ...rowToFormValues(null), ...settingsSource, festivalEndsAt: "2027-02-12T21:00" },
      SETTINGS_TODAY,
    );
    expect(bad.ok ? {} : bad.errors).toEqual({ festivalEndsAt: "Set the start first." });
    const noSource = validateSettingsForm(
      { ...rowToFormValues(null), festivalStartsAt: "2027-02-10T09:00" },
      SETTINGS_TODAY,
    );
    expect(Object.keys(noSource.ok ? {} : noSource.errors).sort()).toEqual([
      "sourceDate",
      "sourceKind",
      "sourceReference",
    ]);
  });

  it("re-displays stored values in IST; absent columns (before the migration) are empty", () => {
    const row = {
      ...({} as Parameters<typeof rowToFormValues>[0] & object),
      contact_phone: null,
      contact_whatsapp: null,
      contact_email: null,
      social_links: [],
      cultural_night_day1_date: null,
      cultural_night_day2_date: null,
      source_kind: null,
      source_reference: null,
      source_date: null,
    };
    expect(rowToFormValues(row).festivalStartsAt).toBe("");
    expect(
      rowToFormValues({ ...row, festival_starts_at: "2027-02-10T03:30:00+00:00" }).festivalStartsAt,
    ).toBe("2027-02-10T09:00");
  });
});

describe("free-text date / time vs structured start — conflict hint", () => {
  const START = "2027-02-10T09:30:00+05:30";

  it("reads only unambiguous wording", () => {
    expect(parseDateText("2027-02-10")).toBe("2027-02-10");
    expect(parseDateText("10 February 2027")).toBe("2027-02-10");
    expect(parseDateText("10th Feb, 2027")).toBe("2027-02-10");
    expect(parseDateText("Wed, 10 Feb 2027")).toBe("2027-02-10");
    expect(parseDateText("Wednesday 10 Feb. 2027")).toBe("2027-02-10");
    expect(parseDateText("February 10, 2027")).toBe("2027-02-10");
    for (const unread of [
      "10/02/2027",
      "02/10/2027",
      "10.02.2027",
      "10-02-2027",
      "10–11 Feb 2027",
      "TBA",
      "31 Feb 2027",
      "10 Smarch 2027",
    ])
      expect(parseDateText(unread), unread).toBeNull();

    expect(parseTimeText("9:30 AM")).toBe("09:30");
    expect(parseTimeText("9:30am")).toBe("09:30");
    expect(parseTimeText("9 a.m.")).toBe("09:00");
    expect(parseTimeText("12 PM")).toBe("12:00");
    expect(parseTimeText("12:15 am")).toBe("00:15");
    expect(parseTimeText("21:00 IST")).toBe("21:00");
    for (const unread of ["9", "morning", "9:30 – 5 PM", "10:00 AM onwards", "13 PM", "25:00"])
      expect(parseTimeText(unread), unread).toBeNull();
  });

  it("reports match, conflict and unchecked — never a warning for unreadable wording", () => {
    expect(
      checkEventTimeText({ dateText: "10 Feb 2027", timeText: "9:30 AM", startsAt: START }),
    ).toEqual({ status: "match", message: null });
    const wrongDay = checkEventTimeText({
      dateText: "11 Feb 2027",
      timeText: "",
      startsAt: START,
    });
    expect(wrongDay.status).toBe("conflict");
    expect(wrongDay.message).toContain("2027-02-10");
    expect(wrongDay.message).toContain("saving is not blocked");
    expect(
      checkEventTimeText({ dateText: "10 Feb 2027", timeText: "10:00 AM", startsAt: START }).status,
    ).toBe("conflict");
    // Ambiguous numeric date: no claim either way.
    expect(checkEventTimeText({ dateText: "11/02/2027", timeText: "", startsAt: START })).toEqual({
      status: "unchecked",
      message: null,
    });
    // No structured start, or nothing readable: unchecked.
    expect(
      checkEventTimeText({ dateText: "10 Feb 2027", timeText: "9:30 AM", startsAt: null }).status,
    ).toBe("unchecked");
    expect(
      checkEventTimeText({ dateText: "TBA", timeText: "Morning", startsAt: START }).status,
    ).toBe("unchecked");
  });

  it("compares in IST around midnight", () => {
    // 00:15 IST on 11 Feb is still 10 Feb in UTC.
    const nearMidnight = "2027-02-10T18:45:00+00:00";
    expect(
      checkEventTimeText({ dateText: "11 Feb 2027", timeText: "12:15 AM", startsAt: nearMidnight }),
    ).toEqual({ status: "match", message: null });
    expect(
      checkEventTimeText({ dateText: "10 Feb 2027", timeText: "", startsAt: nearMidnight }).status,
    ).toBe("conflict");
  });
});
