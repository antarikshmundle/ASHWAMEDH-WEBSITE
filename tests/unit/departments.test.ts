import { describe, expect, it } from "vitest";

import { departmentName, departments, isDepartmentId } from "@/data/departments";
import { eventInventory } from "@/data/events/inventory";
import { toSlug } from "@/lib/slug";

describe("department master (R1)", () => {
  it("has exactly the 14 departments, each once", () => {
    expect(departments).toHaveLength(14);
    expect(new Set(departments.map((d) => d.name)).size).toBe(14);
  });

  it("has unique, stable IDs derived from the name", () => {
    const ids = departments.map((d) => d.id);
    expect(new Set(ids).size).toBe(14);
    for (const d of departments) expect(d.id).toBe(toSlug(d.name));
    // Frozen: a change here would orphan stored results.
    expect(ids).toEqual([
      "mechanical-engineering",
      "electrical-engineering",
      "chemical-engineering",
      "biotechnology",
      "civil-engineering",
      "computer-technology",
      "computer-science-engineering",
      "information-technology",
      "electronics-and-telecommunication",
      "electronics-and-communication",
      "industrial-iot",
      "robotics-and-ai",
      "ai-and-ds",
      "aeronautical-engineering",
    ]);
  });

  it("contains no First Year and no legacy E&P department", () => {
    const names = departments.map((d) => d.name as string);
    expect(names).not.toContain("First Year");
    expect(names).not.toContain("Electrical Engineering / E&P");
  });

  it("matches the organising departments of the event inventory exactly", () => {
    const organisers = new Set(
      eventInventory.map((e) => e.department).filter((d): d is NonNullable<typeof d> => d !== null),
    );
    expect(organisers).toEqual(new Set(departments.map((d) => d.name)));
  });

  it("recognises only master IDs", () => {
    for (const d of departments) {
      expect(isDepartmentId(d.id)).toBe(true);
      expect(departmentName(d.id)).toBe(d.name);
    }
    for (const bad of ["first-year", "Mechanical Engineering", "", null, undefined, 1])
      expect(isDepartmentId(bad)).toBe(false);
  });
});
