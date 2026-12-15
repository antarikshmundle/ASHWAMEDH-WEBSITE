import type { Department } from "@/types/festival";

/**
 * Department master (Results & Trophy System, R1 — docs/requirements/results-trophy-decisions.md).
 *
 * Exactly the 14 departments that organise the live events (verified against
 * src/data/events/inventory.ts, INV-03). "First Year" and the former label
 * "Electrical Engineering / E&P" are deliberately not included: no live event uses them.
 *
 * IDs are explicit and permanent: each equals the project's slug rule (src/lib/slug.ts) applied to
 * the canonical name, written out so a later name change can never silently change an ID that
 * results refer to. Names are typed against the existing `Department` union, so a name that is not
 * a canonical department fails the type check. The order is the display order (also used to list
 * tied departments; never a tiebreak).
 */
export const departments = [
  { id: "mechanical-engineering", name: "Mechanical Engineering" },
  { id: "electrical-engineering", name: "Electrical Engineering" },
  { id: "chemical-engineering", name: "Chemical Engineering" },
  { id: "biotechnology", name: "Biotechnology" },
  { id: "civil-engineering", name: "Civil Engineering" },
  { id: "computer-technology", name: "Computer Technology" },
  { id: "computer-science-engineering", name: "Computer Science Engineering" },
  { id: "information-technology", name: "Information Technology" },
  { id: "electronics-and-telecommunication", name: "Electronics and Telecommunication" },
  { id: "electronics-and-communication", name: "Electronics and Communication" },
  { id: "industrial-iot", name: "Industrial IOT" },
  { id: "robotics-and-ai", name: "Robotics and AI" },
  { id: "ai-and-ds", name: "AI & DS" },
  { id: "aeronautical-engineering", name: "Aeronautical Engineering" },
] as const satisfies readonly { id: string; name: Department }[];

export type DepartmentId = (typeof departments)[number]["id"];

const DEPARTMENT_IDS = new Set<string>(departments.map((d) => d.id));

export const isDepartmentId = (value: unknown): value is DepartmentId =>
  typeof value === "string" && DEPARTMENT_IDS.has(value);

export const departmentName = (id: DepartmentId): string =>
  departments.find((d) => d.id === id)!.name;
