import { describe, expect, it } from "vitest";

import { departments } from "@/data/departments";
import {
  actorOf,
  cleanNote,
  parseDancePlacing,
  parseDancePoints,
  parseDancePointsEntry,
  parseEventResult,
  parseVersion,
  parseVoidReason,
  parseWinnerOnly,
  toDancePoints,
} from "@/lib/cms/results-form";

/** Results & Trophy (R2-3): server-boundary parsing. TEST FIXTURES ONLY — not real results. */

const [A] = departments.map((d) => d.id);
const TODAY = new Date("2026-12-13T06:00:00Z");

describe("Dance points conversion (req. 4 / 5)", () => {
  it("form input: whole numbers 0–100 only", () => {
    for (const [input, points] of [
      ["0", 0],
      ["7", 7],
      [" 42 ", 42],
      ["100", 100],
      [55, 55],
    ] as const)
      expect(parseDancePoints(input)).toEqual({ ok: true, points });
    for (const bad of [
      "",
      " ",
      "-1",
      "101",
      "2.5",
      "99.5",
      "1e2",
      "0x10",
      "12a",
      "NaN",
      "Infinity",
      2.5,
      -1,
      101,
      Number.NaN,
      null,
      undefined,
      true,
      {},
    ])
      expect(parseDancePoints(bad).ok, String(bad)).toBe(false);
  });

  it("database value (numeric as JSON number or numeric string) → number, or null when invalid", () => {
    for (const [value, points] of [
      [50, 50],
      ["50", 50],
      ["50.0", 50],
      ["0", 0],
      [100, 100],
    ] as const)
      expect(toDancePoints(value)).toBe(points);
    for (const bad of [2.5, "2.5", "101", -1, "-1", "NaN", "Infinity", null, undefined, "", "abc"])
      expect(toDancePoints(bad), String(bad)).toBeNull();
  });

  it("a points entry payload carries a NUMBER", () => {
    const parsed = parseDancePointsEntry({ departmentId: A!, points: " 64 " }, TODAY);
    expect(parsed).toMatchObject({ ok: true, payload: { points: 64, department_id: A } });
    expect(typeof (parsed.ok && parsed.payload.points)).toBe("number");
  });
});

describe("versions, reasons and the account identifier", () => {
  it("version = database revision: positive whole numbers only", () => {
    expect(parseVersion("1")).toBe(1);
    expect(parseVersion(12)).toBe(12);
    for (const bad of ["", "0", "-1", "1.5", "abc", "2026-12-13T00:00:00Z", null, undefined, 0])
      expect(parseVersion(bad), String(bad)).toBeNull();
  });

  it("void reason is mandatory and limited", () => {
    expect(parseVoidReason("  Wrong department  ")).toEqual({
      ok: true,
      reason: "Wrong department",
    });
    expect(parseVoidReason("   ").ok).toBe(false);
    expect(parseVoidReason(undefined).ok).toBe(false);
    expect(parseVoidReason("x".repeat(501)).ok).toBe(false);
  });

  it("changed_by comes only from a valid session `sub`", () => {
    expect(actorOf({ sub: "admin" })).toBe("admin");
    for (const bad of [
      null,
      undefined,
      {},
      { sub: "" },
      { sub: " admin" },
      { sub: "admin " },
      { sub: 1 },
      { sub: "x".repeat(61) },
    ])
      expect(actorOf(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe("result payloads", () => {
  it("event results: 1st / 2nd, known department, draft by default, evidence optional", () => {
    expect(
      parseEventResult({ eventSlug: "zero-code", position: "1", departmentId: A! }, TODAY),
    ).toEqual({
      ok: true,
      payload: {
        event_slug: "zero-code",
        position: 1,
        department_id: A,
        is_published: false,
        admin_note: null,
        source_kind: null,
        source_reference: null,
        source_date: null,
      },
    });
    expect(
      parseEventResult({ eventSlug: "", position: "3", departmentId: "first-year" }, TODAY),
    ).toMatchObject({
      ok: false,
      errors: {
        eventSlug: expect.any(String),
        position: expect.any(String),
        departmentId: expect.any(String),
      },
    });
  });

  it("evidence: kind and reference together; a date needs a kind and cannot be in the future", () => {
    const base = { eventSlug: "zero-code", position: "1", departmentId: A! };
    expect(parseEventResult({ ...base, sourceReference: "Sheet" }, TODAY).ok).toBe(false);
    expect(parseEventResult({ ...base, sourceKind: "official-pdf" }, TODAY).ok).toBe(false);
    expect(
      parseEventResult(
        { ...base, sourceKind: "official-pdf", sourceReference: "Sheet", sourceDate: "2027-01-01" },
        TODAY,
      ).ok,
    ).toBe(false);
    expect(
      parseEventResult(
        { ...base, sourceKind: "official-pdf", sourceReference: "Sheet", sourceDate: "2026-12-12" },
        TODAY,
      ),
    ).toMatchObject({
      ok: true,
      payload: {
        source_kind: "official-pdf",
        source_reference: "Sheet",
        source_date: "2026-12-12",
      },
    });
  });

  it("Dance placings 1–4; winner-only trophies only Marchpast / Best Ambience Decoration", () => {
    expect(parseDancePlacing({ position: "4", departmentId: A! }, TODAY).ok).toBe(true);
    expect(parseDancePlacing({ position: "5", departmentId: A! }, TODAY).ok).toBe(false);
    expect(parseWinnerOnly({ trophy: "marchpast", departmentId: A! }, TODAY).ok).toBe(true);
    expect(parseWinnerOnly({ trophy: "technomedh", departmentId: A! }, TODAY).ok).toBe(false);
  });

  it("never produces changed_by, revision, published_at, voided_at or history fields", () => {
    const parsed = parseEventResult(
      {
        eventSlug: "zero-code",
        position: "1",
        departmentId: A!,
        changed_by: "mallory",
        revision: 9,
      } as never,
      TODAY,
    );
    expect(parsed.ok && Object.keys(parsed.payload)).not.toEqual(
      expect.arrayContaining(["changed_by", "revision", "published_at", "voided_at"]),
    );
    expect(parsed.ok && parsed.payload).not.toHaveProperty("changed_by");
  });
});

describe("admin notes keep their line breaks", () => {
  it("normalises spacing per line, CRLF/CR to LF, and at most one blank line", () => {
    expect(cleanNote("  Line one  \r\n\tLine   two\rLine three  ")).toBe(
      "Line one\nLine two\nLine three",
    );
    expect(cleanNote("A\n\n\n\n  \nB")).toBe("A\n\nB");
    expect(cleanNote("\n\n  only  \n\n")).toBe("only");
    expect(cleanNote("é")).toBe("é");
    expect(cleanNote(42)).toBe("");
  });

  it("a parsed result note keeps its line breaks", () => {
    const parsed = parseEventResult(
      {
        eventSlug: "zero-code",
        position: "1",
        departmentId: departments[0]!.id,
        adminNote: "Checked by jury\r\nSheet 2  attached",
      },
      new Date("2026-12-13T00:00:00Z"),
    );
    expect(parsed.ok && parsed.payload.admin_note).toBe("Checked by jury\nSheet 2 attached");
  });
});
