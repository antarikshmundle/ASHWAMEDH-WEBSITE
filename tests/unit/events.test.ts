import { describe, expect, it } from "vitest";
import { events, getEventBySlug, getEventsByVertical } from "@/data/events";
import { culturalNight, scheduleDays, scheduleRows } from "@/data/festival";
import type { EventRecord } from "@/types/festival";

/** Fields that are official-only and must stay null until official PDFs/forms arrive. */
const OFFICIAL_ONLY: (keyof EventRecord)[] = [
  "description",
  "image",
  "rules",
  "eligibility",
  "teamSize",
  "registrationFee",
  "participation",
  "date",
  "time",
  "venue",
  "coordinators",
  "registrationDeadline",
  "registrationLink",
  "pdf",
];

describe("event inventory (decisions log INV-03)", () => {
  it("has exactly 14 Technomedh, 14 Cultural and 11 Sports events (INV-03)", () => {
    expect(getEventsByVertical("technomedh")).toHaveLength(14);
    expect(getEventsByVertical("cultural")).toHaveLength(14);
    expect(getEventsByVertical("sports")).toHaveLength(11);
    expect(events).toHaveLength(39);
  });

  it("uses official names (OD-01, OD-02 as renamed by INV-04)", () => {
    const names = events.map((e) => e.name);
    expect(names).toContain("Business Ideathon");
    expect(names).toContain("TECH-AUCTION");
    expect(names).not.toContain("Project Competition");
    expect(names).toContain("PENCIL PLUS"); // INV-05
    expect(names).not.toContain("Sketching");
    expect(names).not.toContain("Ideathon");
    expect(names).not.toContain("Project Exhibition");
  });

  it("keeps the renamed AI & DS Technomedh event on its existing slug (INV-03)", () => {
    const aiDs = getEventsByVertical("technomedh").filter((e) => e.department === "AI & DS");
    expect(aiDs.map((e) => [e.slug, e.name])).toEqual([
      ["short-film-making", "Departmental Short Film Making Competition"],
    ]);
  });

  it("has Extempore as the AI & DS Cultural event (INV-03; Debate removed)", () => {
    const aiDs = getEventsByVertical("cultural").filter((e) => e.department === "AI & DS");
    expect(aiDs.map((e) => [e.slug, e.name])).toEqual([["extempore", "Extempore"]]);
  });

  it("labels the Electrical department without “/ E&P” (INV-03)", () => {
    expect(
      events.filter((e) => e.department === "Electrical Engineering").map((e) => e.slug),
    ).toEqual(["project-competition", "mono-acting"]);
    expect(events.some((e) => e.department === "Electrical Engineering / E&P")).toBe(false);
  });

  it("has unique, URL-safe slugs", () => {
    const ids = events.map((e) => e.slug);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(getEventBySlug("green-ovation")?.name).toBe("Green-ovation");
  });

  it("gives every non-sports event a department and no sports event one", () => {
    for (const e of events) {
      if (e.category === "sports") expect(e.department).toBeNull();
      else expect(e.department).not.toBeNull();
    }
  });

  it("keeps every official-only field null and registration not open (D2)", () => {
    for (const e of events) {
      for (const field of OFFICIAL_ONLY) expect(e[field], `${e.slug}.${field}`).toBeNull();
      expect(e.status).toBe("not-open");
    }
  });
});

describe("festival content", () => {
  it("lists exactly the four confirmed Cultural Night components (OD-14)", () => {
    expect([...culturalNight.whatsOn]).toEqual([
      "Group Dance",
      "Singing",
      "Solo Dance",
      "Inauguration / Stage Performances",
    ]);
    expect(culturalNight.nights).toHaveLength(2);
    expect(culturalNight.nights.every((n) => n.date === null)).toBe(true);
    // No registration for Cultural Night (OD-14, D7-7): the field does not exist at all.
    expect("registrationLink" in culturalNight).toBe(false);
  });

  it("has no invented schedule days, times or venues (OD-04, OD-05)", () => {
    expect(scheduleDays).toBeNull();
    for (const row of scheduleRows) {
      expect(row.time).toBeNull();
      expect(row.venue).toBeNull();
    }
  });
});
