import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildEvent, eventInventory } from "@/data/events";
import { recordToDetails } from "@/lib/cms/mapping";
import type { EventContentRecord } from "@/lib/cms/schema";
import { rowToSettings, type FestivalSettingsRow } from "@/lib/cms/settings-form";
import {
  countdownState,
  countdownWindow,
  describeDuration,
  formatIstInstant,
  normalizeInstant,
  parseInstant,
  splitDuration,
} from "@/lib/countdown";
import { repositorySettings, type FestivalSettings } from "@/lib/festival-settings";
import type { ContentSource } from "@/types/festival";

/** Feature 3 — festival and event countdowns: calculations, IST, states, rendering, data path. */

const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

// 10 Feb 2027, 09:30 IST = 04:00 UTC; ends 12 Feb 2027, 18:00 IST = 12:30 UTC.
const START_IST = "2027-02-10T09:30:00+05:30";
const END_IST = "2027-02-12T18:00:00+05:30";
const START = Date.UTC(2027, 1, 10, 4, 0, 0);
const END = Date.UTC(2027, 1, 12, 12, 30, 0);

describe("parsing timestamps", () => {
  it("reads zoned ISO and PostgreSQL text as the same instant", () => {
    for (const value of [
      START_IST,
      "2027-02-10T04:00:00Z",
      "2027-02-10T04:00:00.000Z",
      "2027-02-10 04:00:00+00",
      "2027-02-10 09:30:00+05:30",
      "2027-02-10T09:30+0530",
      " 2027-02-10T04:00:00Z ",
    ])
      expect(parseInstant(value), value).toBe(START);
    expect(normalizeInstant("2027-02-10 04:00:00+00")).toBe("2027-02-10T04:00:00.000Z");
  });

  it("refuses values without a zone, impossible dates and anything else", () => {
    for (const value of [
      "2027-02-10T09:30", // no zone: would be read in the visitor's own zone
      "2027-02-10",
      "2027-02-30T09:30:00Z",
      "2027-13-01T09:30:00Z",
      "2027-02-10T24:00:00Z",
      "2027-02-10T09:60:00Z",
      "2027-02-10T09:30:00+15:00",
      "10 Feb 2027, 9:30 AM",
      "",
      "   ",
      null,
      undefined,
    ])
      expect(parseInstant(value as string), String(value)).toBeNull();
    expect(normalizeInstant("TBA")).toBeNull();
  });
});

describe("Asia/Kolkata display", () => {
  it("shows the instant in IST regardless of the server's or visitor's zone", () => {
    expect(formatIstInstant(START)).toBe("Wed, 10 Feb 2027, 9:30 AM IST");
    expect(formatIstInstant(END)).toBe("Fri, 12 Feb 2027, 6:00 PM IST");
    // 18:45 UTC is already the next calendar day in India.
    expect(formatIstInstant(Date.UTC(2027, 1, 9, 18, 45))).toBe("Wed, 10 Feb 2027, 12:15 AM IST");
    expect(formatIstInstant(Date.UTC(2027, 1, 10, 6, 30))).toBe("Wed, 10 Feb 2027, 12:00 PM IST");
  });

  it("does not depend on the process time zone", () => {
    const original = process.env.TZ;
    try {
      for (const tz of ["UTC", "America/Los_Angeles", "Asia/Kolkata", "Pacific/Kiritimati"]) {
        process.env.TZ = tz;
        expect(formatIstInstant(START)).toBe("Wed, 10 Feb 2027, 9:30 AM IST");
        expect(parseInstant(START_IST)).toBe(START);
      }
    } finally {
      process.env.TZ = original;
    }
  });
});

describe("countdown window (invalid timestamps hide the countdown)", () => {
  it("a start alone, or a start with a later end", () => {
    expect(countdownWindow(START_IST, null)).toEqual({ start: START, end: null });
    expect(countdownWindow(START_IST, "")).toEqual({ start: START, end: null });
    expect(countdownWindow(START_IST, END_IST)).toEqual({ start: START, end: END });
  });

  it("no start, unreadable values or a bad range: no countdown", () => {
    expect(countdownWindow(null, null)).toBeNull();
    expect(countdownWindow(null, END_IST)).toBeNull();
    expect(countdownWindow("TBA", null)).toBeNull();
    expect(countdownWindow(START_IST, "soon")).toBeNull();
    expect(countdownWindow(START_IST, START_IST)).toBeNull();
    expect(countdownWindow(END_IST, START_IST)).toBeNull();
  });
});

describe("calculations and states", () => {
  it("splits a duration into days, hours, minutes and seconds, rounding up to the second", () => {
    expect(splitDuration(0)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 0 });
    expect(splitDuration(1)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 1 });
    expect(splitDuration(999)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 1 });
    expect(splitDuration(1000)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 1 });
    expect(splitDuration(((2 * 24 + 3) * 3600 + 4 * 60 + 5) * 1000)).toEqual({
      days: 2,
      hours: 3,
      minutes: 4,
      seconds: 5,
    });
    expect(splitDuration(400 * 86_400_000).days).toBe(400);
    expect(splitDuration(-5000)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 0 });
    expect(describeDuration({ days: 1, hours: 2, minutes: 1, seconds: 9 })).toBe(
      "1 day, 2 hours, 1 minute",
    );
  });

  const window = { start: START, end: END };

  it("upcoming → live (at the start) → ended (at the end)", () => {
    expect(countdownState(window, START - 90_061_000)).toEqual({
      phase: "upcoming",
      remaining: { days: 1, hours: 1, minutes: 1, seconds: 1 },
    });
    expect(countdownState(window, START - 1)).toMatchObject({
      phase: "upcoming",
      remaining: { days: 0, hours: 0, minutes: 0, seconds: 1 },
    });
    expect(countdownState(window, START)).toEqual({
      phase: "live",
      remaining: { days: 2, hours: 8, minutes: 30, seconds: 0 },
    });
    expect(countdownState(window, END - 1000)).toMatchObject({ phase: "live" });
    expect(countdownState(window, END)).toEqual({ phase: "ended" });
    expect(countdownState(window, END + 86_400_000)).toEqual({ phase: "ended" });
  });

  it("without an end: live with no remaining duration, never 'ended' (no invented end)", () => {
    const open = { start: START, end: null };
    expect(countdownState(open, START - 1000).phase).toBe("upcoming");
    expect(countdownState(open, START)).toEqual({ phase: "live", remaining: null });
    expect(countdownState(open, START + 365 * 86_400_000)).toEqual({
      phase: "live",
      remaining: null,
    });
  });
});

/* ---------- component ---------- */

describe("countdown component", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("no valid start: renders nothing", async () => {
    const { Countdown } = await import("@/components/ui/countdown");
    expect(html(<Countdown variant="hero" startsAt={null} endsAt={null} />)).toBe("");
    expect(html(<Countdown variant="event" startsAt="TBA" endsAt={null} />)).toBe("");
    expect(html(<Countdown variant="event" startsAt={END_IST} endsAt={START_IST} />)).toBe("");
  });

  it("server render is the same neutral frame at any time (no hydration mismatch)", async () => {
    const { Countdown } = await import("@/components/ui/countdown");
    const at = (ms: number) => {
      vi.setSystemTime(ms);
      return html(
        <Countdown
          variant="hero"
          subject="ASHWAMEDH 2026"
          startsAt="2027-02-10T04:00:00.000Z"
          endsAt="2027-02-12T12:30:00.000Z"
        />,
      );
    };
    const before = at(START - 86_400_000);
    expect(at(START + 1000)).toBe(before);
    expect(at(END + 1000)).toBe(before);
    expect(before).toContain('data-phase="pending"');
    expect(before).toContain('aria-label="Festival countdown"');
    expect(before.match(/>--</g)).toHaveLength(4);
    for (const unit of ["Days", "Hours", "Minutes", "Seconds"]) expect(before).toContain(unit);
  });

  it("each state renders its message; numbers are hidden from screen readers", async () => {
    const { CountdownView } = await import("@/components/ui/countdown");
    const range = { start: START, end: END };
    const view = (now: number, variant: "hero" | "event" = "hero") =>
      html(
        <CountdownView
          range={range}
          state={countdownState(range, now)}
          variant={variant}
          subject="ASHWAMEDH 2026"
        />,
      );

    const upcoming = view(START - 90_061_000);
    expect(upcoming).toContain('data-phase="upcoming"');
    expect(text(upcoming)).toContain("ASHWAMEDH 2026 begins in");
    expect(upcoming).toMatch(/aria-hidden="true"[^>]*data-testid="countdown-units"/);
    expect(upcoming.match(/>01</g)).toHaveLength(4);
    expect(text(upcoming)).toContain("1 day, 1 hour, 1 minute to go");
    expect(text(upcoming)).toContain("Starts Wed, 10 Feb 2027, 9:30 AM IST");
    // Project rule: never label anything "Upcoming" (visible text; data-phase is internal).
    expect(text(upcoming)).not.toMatch(/Upcoming/i);

    const live = view(START + 1000);
    expect(text(live)).toContain("ASHWAMEDH 2026 is live — ends in");
    expect(text(live)).toContain("Ends Fri, 12 Feb 2027, 6:00 PM IST");
    expect(live).toContain("countdown-units");

    const ended = view(END);
    expect(text(ended)).toContain("ASHWAMEDH 2026 has concluded");
    expect(text(ended)).toContain("Ended Fri, 12 Feb 2027, 6:00 PM IST");
    expect(ended).not.toContain("countdown-units");

    expect(text(view(START - 1000, "event"))).toContain("Starts in");
    expect(text(view(START + 1000, "event"))).toContain("Live now — ends in");
    expect(text(view(END, "event"))).toContain("This event has ended");
    expect(view(END, "event")).toContain('aria-label="Event countdown"');

    const open = html(
      <CountdownView
        range={{ start: START, end: null }}
        state={{ phase: "live", remaining: null }}
        variant="event"
        subject=""
      />,
    );
    expect(text(open)).toContain("This event has started");
    expect(text(open)).toContain("Started Wed, 10 Feb 2027, 9:30 AM IST");
    expect(open).not.toContain("countdown-units");
  });

  it("one shared clock ticks every second and stops when the last countdown unmounts", async () => {
    const { countdownClock } = await import("@/components/ui/countdown");
    vi.setSystemTime(START - 10_500);
    expect(countdownClock.getServerSnapshot()).toBeNull();
    const a = vi.fn();
    const b = vi.fn();
    const offA = countdownClock.subscribe(a);
    const offB = countdownClock.subscribe(b);
    expect(vi.getTimerCount()).toBe(1);
    // Aligned to the next whole second, then every second.
    vi.advanceTimersByTime(500);
    expect(a).toHaveBeenCalledTimes(1);
    expect(countdownClock.getSnapshot()).toBe(START - 10_000);
    vi.advanceTimersByTime(3000);
    expect(a).toHaveBeenCalledTimes(4);
    expect(b).toHaveBeenCalledTimes(4);
    // Stable between ticks (required by useSyncExternalStore).
    expect(countdownClock.getSnapshot()).toBe(countdownClock.getSnapshot());
    offA();
    expect(vi.getTimerCount()).toBe(1);
    offB();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(b).toHaveBeenCalledTimes(4);
  });
});

/* ---------- data path ---------- */

describe("festival settings", () => {
  it("no official date in the repository: no countdown", () => {
    expect(repositorySettings.festivalStartsAt).toBeNull();
    expect(repositorySettings.festivalEndsAt).toBeNull();
  });

  it("the saved row's timestamps reach the public settings in canonical form; junk is dropped", () => {
    const row = {
      id: 1,
      festival_starts_at: "2027-02-10 04:00:00+00",
      festival_ends_at: "2027-02-12T12:30:00+00:00",
    } as unknown as FestivalSettingsRow;
    expect(rowToSettings(row)).toMatchObject({
      festivalStartsAt: "2027-02-10T04:00:00.000Z",
      festivalEndsAt: "2027-02-12T12:30:00.000Z",
    });
    expect(
      rowToSettings({ id: 1, festival_starts_at: "TBA" } as unknown as FestivalSettingsRow),
    ).toMatchObject({ festivalStartsAt: null, festivalEndsAt: null });
  });
});

describe("events", () => {
  const source: ContentSource = {
    kind: "official-pdf",
    reference: "rules.pdf",
    date: "2026-11-02",
  };
  const zeroCode = eventInventory.find((e) => e.slug === "zero-code")!;

  it("valid times are kept (canonical); the free-text date and time are untouched", () => {
    const event = buildEvent(zeroCode, {
      source,
      date: "10 February 2027",
      time: "9:30 AM",
      startsAt: START_IST,
      endsAt: END_IST,
    });
    expect(event).toMatchObject({
      date: "10 February 2027",
      time: "9:30 AM",
      startsAt: "2027-02-10T04:00:00.000Z",
      endsAt: "2027-02-12T12:30:00.000Z",
    });
    expect(buildEvent(zeroCode)).toMatchObject({ startsAt: null, endsAt: null });
  });

  it("unusable times are dropped with a warning (no countdown, the build continues)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const [startsAt, endsAt] of [
      [END_IST, START_IST],
      [undefined, END_IST],
      ["soon", undefined],
    ] as const)
      expect(buildEvent(zeroCode, { source, startsAt, endsAt })).toMatchObject({
        startsAt: null,
        endsAt: null,
      });
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });

  it("the database row's starts_at / ends_at reach the event", () => {
    const record = {
      event_slug: "zero-code",
      starts_at: "2027-02-10 04:00:00+00",
      ends_at: null,
      registration_status: "not-open",
      source_kind: "official-pdf",
      source_reference: "rules.pdf",
      source_date: "2026-11-02",
    } as unknown as EventContentRecord;
    const details = recordToDetails(record, "https://x.supabase.co")!;
    expect(details).toMatchObject({ startsAt: "2027-02-10 04:00:00+00" });
    expect(details.endsAt).toBeUndefined();
    expect(buildEvent(zeroCode, details)).toMatchObject({
      startsAt: "2027-02-10T04:00:00.000Z",
      endsAt: null,
    });
  });
});

/* ---------- placement ---------- */

let settings: FestivalSettings = repositorySettings;
vi.mock("@/lib/cms/settings", () => ({ loadFestivalSettings: async () => settings }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

describe("placement", () => {
  it("hero: the countdown only once the festival start is set; the rest of the hero unchanged", async () => {
    const { HomeHero } = await import("@/components/sections/home-hero");
    settings = repositorySettings;
    const without = html(await HomeHero());
    expect(without).not.toContain("Festival countdown");
    expect(without).toContain("Explore Events");
    expect(without).toContain('href="/events"');

    settings = {
      ...repositorySettings,
      festivalStartsAt: "2027-02-10T04:00:00.000Z",
      festivalEndsAt: null,
    };
    const withCountdown = html(await HomeHero());
    expect(withCountdown).toContain('aria-label="Festival countdown"');
    expect(withCountdown).toContain("Explore Events");
    expect(withCountdown.indexOf("Festival countdown")).toBeGreaterThan(
      withCountdown.indexOf("hero-rule"),
    );
  });

  it("event detail: inside the existing header, only with a valid start", async () => {
    const { EventDetail } = await import("@/components/sections/event-detail");
    const plain = html(<EventDetail event={buildEvent(zeroCode())} />);
    expect(plain).not.toContain("Event countdown");
    const timed = html(
      <EventDetail
        event={buildEvent(zeroCode(), {
          source: { kind: "official-pdf", reference: "rules.pdf", date: "2026-11-02" },
          startsAt: START_IST,
        })}
      />,
    );
    expect(timed).toContain('aria-label="Event countdown"');
    expect(timed.indexOf("Event countdown")).toBeGreaterThan(timed.indexOf("Team Size"));
    expect(timed.indexOf("Event countdown")).toBeLessThan(timed.indexOf("Guidelines"));
  });
});

function zeroCode() {
  return eventInventory.find((e) => e.slug === "zero-code")!;
}
