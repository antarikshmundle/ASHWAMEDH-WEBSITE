import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { departments } from "@/data/departments";
import type { AdminResults } from "@/lib/cms/results";

/**
 * Results & Trophy admin UI (R2-5), pure parts: the plain-language history, the server-built view
 * model and edge states of the screen that are hard to reach through the database (invalid stored
 * values, a missing settings row, an unavailable history). TEST FIXTURES ONLY.
 */

vi.mock("@/lib/admin/auth", () => ({ requireAdmin: async () => ({ sub: "admin" }) }));
vi.mock("@/lib/cms/server", () => ({ cmsAdminClient: vi.fn(), cmsPublicReadClient: vi.fn() }));
vi.mock("@/app/admin/results/actions", () => ({
  createEventResultAction: vi.fn(),
  saveEventResultAction: vi.fn(),
  setEventResultPublishedAction: vi.fn(),
  voidEventResultAction: vi.fn(),
  createDancePlacingAction: vi.fn(),
  saveDancePlacingAction: vi.fn(),
  setDancePlacingPublishedAction: vi.fn(),
  voidDancePlacingAction: vi.fn(),
  createDancePointsAction: vi.fn(),
  saveDancePointsAction: vi.fn(),
  setDancePointsPublishedAction: vi.fn(),
  voidDancePointsAction: vi.fn(),
  createWinnerOnlyResultAction: vi.fn(),
  saveWinnerOnlyResultAction: vi.fn(),
  setWinnerOnlyResultPublishedAction: vi.fn(),
  voidWinnerOnlyResultAction: vi.fn(),
  setResultsSettingAction: vi.fn(),
  recordTieResolutionAction: vi.fn(),
  setTieResolutionPublishedAction: vi.fn(),
  loadResultHistoryAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const {
  buildResultsAdminView,
  describeHistory,
  historyTablesFor,
  matchesHistory,
  parseHistoryFilter,
} = await import("@/lib/cms/results-admin-view");
const { ResultsManager } = await import("@/components/admin/results-manager");
const { ActionMessage, switchSuccess } = await import("@/components/admin/results-ui");
const forms = await import("@/lib/results-admin-forms");
const { parseEventResult, parseDancePlacing, parseDancePointsEntry, parseWinnerOnly } =
  await import("@/lib/cms/results-form");
const { TROPHY_LABELS, DANCE_POSITION_LABELS } = await import("@/lib/trophies");

const [A, B, C] = departments.map((d) => d.id) as string[];
const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
const text = (m: string) =>
  m
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const row = (over: Record<string, unknown>) => ({
  id: U(1),
  revision: 1,
  version: "1",
  is_published: false,
  voided_at: null,
  void_reason: null,
  admin_note: null,
  source_kind: null,
  source_reference: null,
  source_date: null,
  published_at: null,
  updated_at: "2026-12-13 10:00:00+00",
  ...over,
});
const none = { kind: "no-result", staleResolutionId: null } as const;
const trophyState = (over: Partial<AdminResults["trophies"]["technomedh"]> = {}) => ({
  fingerprint: "f".repeat(64),
  currentResolutionId: null,
  currentResolutionStale: false,
  outcome: none,
  ...over,
});
const data = (over: Partial<AdminResults> = {}): AdminResults => ({
  settings: {
    publicLeaderboard: false,
    homepageSection: false,
    danceResults: false,
    dancePoints: false,
  },
  settingsVersion: "2026-12-13 10:00:00+00",
  eventResults: [],
  dancePlacings: [],
  dancePoints: [],
  winnerOnly: [],
  tieResolutions: [],
  trophies: {
    technomedh: trophyState(),
    "cultural-events": trophyState(),
    sports: trophyState(),
    "cultural-dance": trophyState(),
  },
  ...over,
});

describe("history in plain language", () => {
  const h = (table: string, before: unknown, after: unknown) =>
    describeHistory({ table_name: table, before, after });
  it("results: created, published, unpublished, voided, edited, no change", () => {
    expect(h("event_results", null, { is_published: false })).toBe("Created as a draft");
    expect(h("event_results", null, { is_published: true })).toBe("Created and published");
    expect(h("dance_points", { is_published: false }, { is_published: true })).toBe("Published");
    expect(h("dance_points", { is_published: true }, { is_published: false })).toBe("Unpublished");
    expect(
      h(
        "event_results",
        { voided_at: null, is_published: true },
        { voided_at: "t", void_reason: "Wrong", is_published: false },
      ),
    ).toBe("Voided — Wrong");
    expect(
      h(
        "event_results",
        { department_id: A, admin_note: null, source_kind: null, source_reference: null },
        { department_id: B, admin_note: "x", source_kind: "official-pdf", source_reference: "r" },
      ),
    ).toBe("Edited: department, note, evidence");
    // U-25: one update that changed the department AND unpublished the result.
    expect(
      h(
        "event_results",
        { department_id: A, is_published: true },
        { department_id: B, is_published: false },
      ),
    ).toBe("Edited: department — unpublished by the edit (must be published again)");
    expect(
      h(
        "event_results",
        { admin_note: null, is_published: true },
        { admin_note: "x", is_published: true },
      ),
    ).toBe("Edited: note");
    expect(h("winner_only_results", { department_id: A }, { department_id: A })).toBe(
      "Saved without changes",
    );
  });
  it("settings and tie decisions", () => {
    expect(
      h(
        "results_settings",
        { public_leaderboard_visible: false, dance_points_enabled: true },
        { public_leaderboard_visible: true, dance_points_enabled: false },
      ),
    ).toBe("Public leaderboard turned ON; Dance Points System turned OFF");
    expect(
      h("trophy_tie_resolutions", null, {
        resolved_department_ids: [A, B],
        outcome: "joint",
        is_published: true,
      }),
    ).toBe(
      "Tie decision recorded (joint award: Mechanical Engineering, Electrical Engineering) and published",
    );
    expect(h("trophy_tie_resolutions", { superseded_at: null }, { superseded_at: "t" })).toBe(
      "Decision replaced by a newer decision",
    );
    expect(h("trophy_tie_resolutions", { stale_at: null }, { stale_at: "t" })).toBe(
      "Marked out of date — the results changed",
    );
  });
});

describe("server-built view model", () => {
  it("standings: published only vs. as if drafts were published; voided never counts", () => {
    const view = buildResultsAdminView(
      data({
        eventResults: [
          row({
            id: U(1),
            event_slug: "zero-code",
            position: 1,
            department_id: A,
            is_published: true,
          }),
          row({ id: U(2), event_slug: "blind-c", position: 1, department_id: B }),
          row({
            id: U(3),
            event_slug: "rocketry",
            position: 2,
            department_id: B,
            voided_at: "t",
            void_reason: "x",
          }),
        ],
      }),
    );
    const board = view.eventTrophies.technomedh.standings;
    expect(board.find((s) => s.departmentId === A)).toMatchObject({
      points: 20,
      rank: 1,
      draftPoints: 20,
    });
    expect(board.find((s) => s.departmentId === B)).toMatchObject({
      points: 0,
      draftPoints: 20,
      draftRank: 1,
    });
    expect(board).toHaveLength(14);
    // Results are grouped under their inventory event; nothing for removed events here.
    const zero = view.eventTrophies.technomedh.events.find((e) => e.slug === "zero-code")!;
    expect(zero.results.map((r) => r.state)).toEqual(["published"]);
    expect(view.removedEventResults).toEqual([]);
    // The view has no client-trusted totals: winner names come from the service outcome only.
    expect(view.eventTrophies.technomedh.outcome).toEqual({ kind: "no-result" });
  });
});

describe("edge states of the screen", () => {
  it("stale decision without a tie, invalid stored Dance points, missing settings row, no history", () => {
    const decision = {
      id: U(9),
      trophy: "cultural-dance",
      tied_snapshot: [
        { department_id: A, points: 50 },
        { department_id: B, points: 50 },
      ],
      resolved_department_ids: [A],
      outcome: "single",
      reason: "Line 1\nLine 2",
      resolved_by: "admin",
      resolved_at: "2026-12-13 10:00:00+00",
      is_published: true,
      stale_at: "2026-12-13 11:00:00+00",
      superseded_at: null,
      updated_at: "2026-12-13 11:00:00+00",
    };
    const view = buildResultsAdminView(
      data({
        settingsVersion: null,
        dancePoints: [row({ id: U(4), department_id: B, points: null })],
        tieResolutions: [decision],
        trophies: {
          technomedh: trophyState(),
          "cultural-events": trophyState(),
          sports: trophyState(),
          "cultural-dance": trophyState({
            currentResolutionId: U(9),
            currentResolutionStale: true,
            outcome: { kind: "winner", departmentId: B as never, staleResolutionId: U(9) },
          }),
        },
      }),
      "unavailable",
    );
    const dance = html(<ResultsManager view={view} tab="cultural-dance" />);
    const t = text(dance);
    // M2: the decision is out of date but first place is NOT tied: information, not an alert.
    expect(t).not.toContain("needs decision");
    expect(t).not.toContain("review required");
    expect(t).toContain(
      "Out of date: the results changed and first place is no longer tied, so this decision no longer applies. No decision is needed now; it stays in the history.",
    );
    expect(dance).toContain('role="note"');
    expect(dance).not.toContain('role="alert"');
    expect(t).toContain("Unpublish decision"); // still possible
    expect(t).not.toContain("Publish decision");
    expect(t).toContain("A decision is needed only when the published first place is tied.");
    expect(t).toContain("Electrical Engineering — invalid stored value");
    expect(dance).toContain("Line 1\nLine 2");
    expect(dance).not.toContain(U(9)); // no internal ids in the markup except form values
    // Missing settings row: switches disabled with a warning.
    const visibility = html(<ResultsManager view={view} tab="visibility" />);
    expect(text(visibility)).toContain("The settings row is missing in the database");
    expect(visibility.match(/role="switch"[^>]*disabled=""/g)).toHaveLength(4);
    // History unavailable.
    expect(text(html(<ResultsManager view={view} tab="history" />))).toContain(
      "The history could not be loaded",
    );
  });

  it("messages: success is a status, errors are alerts", () => {
    expect(html(<ActionMessage result={{ ok: true }} success="Saved." />)).toContain(
      'role="status"',
    );
    const invalid = html(
      <ActionMessage
        result={{ ok: false, reason: "invalid", error: "Please fix the marked fields." }}
        success=""
      />,
    );
    expect(invalid).toContain('role="alert"');
    expect(invalid).not.toContain("Reload the latest data");
    expect(html(<ActionMessage result={null} success="" />)).toBe("");
  });
});

/* ---------- M2: "needs decision" only for a pending tie ---------- */

describe("needs-decision marker (M2)", () => {
  const decision = (over: Record<string, unknown> = {}) => ({
    id: U(9),
    trophy: "technomedh",
    tied_snapshot: [
      { department_id: A, points: 20 },
      { department_id: B, points: 20 },
    ],
    resolved_department_ids: [A],
    outcome: "single",
    reason: "Jury",
    resolved_by: "admin",
    resolved_at: "2026-12-13 10:00:00+00",
    is_published: true,
    stale_at: "2026-12-13 11:00:00+00",
    superseded_at: null,
    updated_at: "2026-12-13 11:00:00+00",
    ...over,
  });
  const view = (outcome: Record<string, unknown>, stale: boolean) =>
    buildResultsAdminView(
      data({
        eventResults: [
          row({
            id: U(1),
            event_slug: "zero-code",
            position: 1,
            department_id: A,
            is_published: true,
          }),
          row({
            id: U(2),
            event_slug: "blind-c",
            position: 1,
            department_id: B,
            is_published: true,
          }),
        ],
        tieResolutions: [decision({ stale_at: stale ? "2026-12-13 11:00:00+00" : null })],
        trophies: {
          technomedh: trophyState({
            currentResolutionId: U(9),
            currentResolutionStale: stale,
            outcome: outcome as never,
          }),
          "cultural-events": trophyState(),
          sports: trophyState(),
          "cultural-dance": trophyState(),
        },
      }),
    );

  it("stale decision + first place still tied: needs decision, with the review alert and the form", () => {
    const markup = html(
      <ResultsManager
        view={view(
          { kind: "tie-pending", tied: [A, B], points: 20, staleResolutionId: U(9) },
          true,
        )}
        tab="technomedh"
      />,
    );
    const t = text(markup);
    expect(t).toContain("Technomedh • needs decision");
    expect(t).toContain("Results changed since this decision — review required");
    expect(markup).toContain(`name="departmentIds" value="${A}"`);
  });

  it("stale decision + no tie: no marker anywhere, neutral note, no tie form", () => {
    const markup = html(
      <ResultsManager
        view={view({ kind: "winner", departmentId: A, staleResolutionId: U(9) }, true)}
        tab="technomedh"
      />,
    );
    const t = text(markup);
    expect(t).not.toContain("needs decision");
    expect(t).toContain("Out of date: the results changed and first place is no longer tied");
    expect(markup).not.toContain('name="departmentIds"');
  });

  it("a valid (not stale) decision never needs a decision", () => {
    const t = text(
      html(
        <ResultsManager
          view={view(
            { kind: "resolved-single", departmentId: A, tied: [A, B], resolutionId: U(9) },
            false,
          )}
          tab="technomedh"
        />,
      ),
    );
    expect(t).not.toContain("needs decision");
    expect(t).not.toContain("Out of date");
  });
});

/* ---------- M5: form contracts ---------- */

describe("form field names match the server contracts (M5)", () => {
  const names = (markup: string) => [...markup.matchAll(/name="([^"]+)"/g)].map((m) => m[1]!);
  const full = buildResultsAdminView(
    data({
      eventResults: [
        row({
          id: U(1),
          event_slug: "zero-code",
          position: 1,
          department_id: A,
          is_published: true,
        }),
        row({ id: U(2), event_slug: "blind-c", position: 2, department_id: B }),
        row({
          id: U(3),
          event_slug: "rocketry",
          position: 1,
          department_id: C,
          voided_at: "2026-12-13 10:00:00+00",
          void_reason: "Wrong sheet",
        }),
      ],
      dancePlacings: [row({ id: U(4), position: 1, department_id: A })],
      dancePoints: [row({ id: U(5), department_id: A, points: 50 })],
      winnerOnly: [row({ id: U(6), trophy: "marchpast", department_id: A })],
    }),
  );
  const RESULT_NAMES = Object.values(forms.RESULT_FIELDS) as string[];

  it("the field-name constants are exactly the keys the parsers read", () => {
    const today = new Date("2026-12-13T00:00:00Z");
    const F = forms.RESULT_FIELDS;
    const common = {
      [F.note]: "Line",
      [F.status]: "published",
      [F.sourceKind]: "official-pdf",
      [F.sourceReference]: "Sheet 4",
      [F.sourceDate]: "2026-12-12",
    };
    const event = parseEventResult(
      { eventSlug: "zero-code", [F.position]: "2", [F.department]: A, ...common } as never,
      today,
    );
    expect(event).toMatchObject({
      ok: true,
      payload: {
        position: 2,
        department_id: A,
        is_published: true,
        admin_note: "Line",
        source_kind: "official-pdf",
        source_reference: "Sheet 4",
        source_date: "2026-12-12",
      },
    });
    expect(
      parseDancePlacing({ [F.position]: "3", [F.department]: B } as never, today),
    ).toMatchObject({ ok: true, payload: { position: 3, department_id: B } });
    expect(
      parseDancePointsEntry({ [F.points]: "70", [F.department]: B } as never, today),
    ).toMatchObject({ ok: true, payload: { points: 70 } });
    expect(
      parseWinnerOnly({ trophy: "marchpast", [F.department]: B } as never, today),
    ).toMatchObject({ ok: true, payload: { trophy: "marchpast" } });
    expect(forms.TIE_FIELDS).toEqual({
      choices: "departmentIds",
      reason: "reason",
      publish: "publish",
    });
  });

  it("every rendered result field uses a contract name; fixed values are never form fields", () => {
    const seen = new Set<string>();
    for (const tab of [
      "technomedh",
      "cultural-dance",
      "marchpast",
      "best-ambience-decoration",
    ] as const)
      for (const n of names(html(<ResultsManager view={full} tab={tab} />))) seen.add(n);
    for (const n of seen) expect(RESULT_NAMES).toContain(n);
    for (const required of [
      "departmentId",
      "position",
      "points",
      "adminNote",
      "voidReason",
      "status",
      "sourceKind",
      "sourceReference",
      "sourceDate",
    ])
      expect(seen).toContain(required);
    for (const forbidden of [
      "eventSlug",
      "trophy",
      "id",
      "version",
      "revision",
      "is_published",
      "expectedCurrentId",
      "seenFingerprint",
    ])
      expect(seen).not.toContain(forbidden);
  });

  it("Dance slot add forms have no position field (the slot is fixed); edit forms may move a placing", () => {
    const markup = html(<ResultsManager view={full} tab="cultural-dance" />);
    for (const slot of [2, 3, 4]) {
      expect(markup).toContain(`id="add-dance-${slot}-department"`);
      expect(markup).not.toContain(`id="add-dance-${slot}-position"`);
    }
    expect(markup).toContain(`id="edit-${U(4)}-position"`);
  });

  it("fixed values always win over typed or injected fields of the same name", () => {
    const typed = { eventSlug: "blind-c", trophy: "sports", position: "9", departmentId: B };
    expect(forms.withFixedValues(typed, { eventSlug: "zero-code" })).toEqual({
      ...typed,
      eventSlug: "zero-code",
    });
    expect(forms.withFixedValues(typed, { trophy: "marchpast" })).toMatchObject({
      trophy: "marchpast",
    });
    expect(forms.withFixedValues(typed, { position: "3" })).toMatchObject({ position: "3" });
  });

  it("voided rows: no edit form, publish or void; only the “Enter corrected result” shortcut", () => {
    const markup = html(<ResultsManager view={full} tab="technomedh" />);
    const t = text(markup);
    expect(markup).not.toContain(`id="edit-${U(3)}-department"`);
    expect(markup).not.toContain(`id="void-${U(3)}-voidReason"`);
    expect(t).toContain("Enter corrected result : Rocketry, 1st: Chemical Engineering");
    expect(t.match(/Enter corrected result/g)).toHaveLength(1);
    // The shortcut only opens the ADD form (which creates a new record); the add form exists.
    expect(markup).toContain('id="add-rocketry-department"');
  });

  it("a published event row explains U-25 in its edit form; a draft row keeps its state", () => {
    const t = text(html(<ResultsManager view={full} tab="technomedh" />));
    expect(t).toContain(
      "This result is published. Changing its department or position unpublishes it — you then publish the corrected result again. Changing only the note or evidence keeps it published.",
    );
    expect(t).toContain("Saving keeps the current publication state (draft).");
  });

  it("rows have no list-item aria-label (L5); labels come from the shared trophy constants (L8)", () => {
    const markup = html(<ResultsManager view={full} tab="cultural-dance" />);
    expect(markup).not.toMatch(/<li[^>]*aria-label=/);
    const t = text(markup);
    for (const label of Object.values(DANCE_POSITION_LABELS)) expect(t).toContain(label);
    const nav = text(html(<ResultsManager view={full} tab="visibility" />));
    for (const label of Object.values(TROPHY_LABELS))
      expect(nav).toContain(label.replace(/ Trophy$/, ""));
  });
});

/* ---------- tie form contract ---------- */

describe("tie decision form (M5, L3, L4)", () => {
  const tied = buildResultsAdminView(
    data({
      eventResults: [
        row({
          id: U(1),
          event_slug: "zero-code",
          position: 1,
          department_id: A,
          is_published: true,
        }),
        row({ id: U(2), event_slug: "blind-c", position: 1, department_id: B, is_published: true }),
      ],
      trophies: {
        technomedh: trophyState({
          outcome: {
            kind: "tie-pending",
            tied: [A, B] as never,
            points: 20,
            staleResolutionId: null,
          },
        }),
        "cultural-events": trophyState(),
        sports: trophyState(),
        "cultural-dance": trophyState(),
      },
    }),
  );

  it("renders departmentIds checkboxes for the tied departments only, a reason and a publish box", () => {
    const markup = html(<ResultsManager view={tied} tab="technomedh" />);
    expect(markup).toContain(`name="departmentIds" value="${A}"`);
    expect(markup).toContain(`name="departmentIds" value="${B}"`);
    expect(markup).not.toContain(`name="departmentIds" value="${C}"`);
    expect(markup).toContain('name="reason"');
    expect(markup).toMatch(/<input[^>]*name="publish"[^>]*>/);
    expect(/<input[^>]*name="publish"[^>]*>/.exec(markup)![0]).toContain('type="checkbox"');
    // No hidden trophy / fingerprint / decision fields the user could edit.
    expect(markup).not.toContain('name="trophy"');
    expect(markup).not.toContain('name="seenFingerprint"');
    expect(markup).not.toContain('name="expectedCurrentId"');
    // No error yet → the fieldset is not described by an error.
    expect(markup).not.toContain('aria-describedby="tie-technomedh-choices-error"');
  });

  it("pre-confirm checks: empty selection or reason is refused before any dialog", () => {
    expect(forms.tieInputErrors([], " ")).toEqual({
      departmentIds: "Choose at least one of the tied departments.",
      reason: "Give a reason.",
    });
    expect(forms.tieInputErrors([A!], "Jury")).toEqual({});
    expect(forms.voidReasonError("  \n ")).toBe(forms.VOID_REASON_REQUIRED);
    expect(forms.voidReasonError("Wrong sheet")).toBeNull();
  });

  it("the action payload: trophy/fingerprint/current id from the server view, publish only when ticked", () => {
    const base = {
      trophy: "technomedh",
      chosen: [A!, B!],
      reason: "Joint",
      currentId: null as string | null,
      fingerprint: "f".repeat(64),
    };
    expect(forms.tiePayload({ ...base, publish: "on" })).toEqual({
      trophy: "technomedh",
      departmentIds: [A, B],
      reason: "Joint",
      publish: true,
      expectedCurrentId: "",
      seenFingerprint: "f".repeat(64),
    });
    for (const publish of [null, "true", "1", true])
      expect(forms.tiePayload({ ...base, publish }).publish).toBe(false);
    expect(forms.tiePayload({ ...base, publish: null, currentId: U(9) }).expectedCurrentId).toBe(
      U(9),
    );
  });

  it("confirmation texts name what will happen", () => {
    const message = forms.tieConfirmMessage({
      label: "Technomedh Trophy",
      choices: [
        { id: A!, name: "Mechanical Engineering", points: 20 },
        { id: B!, name: "Electrical Engineering", points: 20 },
      ],
      chosen: [A!, B!],
      replacing: true,
    });
    expect(message).toContain("Record this Technomedh Trophy decision?");
    expect(message).toContain(
      "Chosen: Mechanical Engineering, Electrical Engineering (joint award)",
    );
    expect(message).toContain("This replaces the current decision");
    expect(forms.voidConfirmMessage("Zero Code, 1st: X")).toContain("This CANNOT be undone");
  });
});

/* ---------- history filters (M4), visibility and switches (L1, L2, L10) ---------- */

describe("history filters (M4)", () => {
  it("parses only known areas and inventory events; an event selects its trophy", () => {
    expect(parseHistoryFilter("technomedh", "")).toEqual({ area: "technomedh", event: null });
    expect(parseHistoryFilter("settings", undefined)).toEqual({ area: "settings", event: null });
    expect(parseHistoryFilter("technomedh", "cricket")).toEqual({
      area: "sports",
      event: "cricket",
    });
    expect(parseHistoryFilter("bogus", "hackathon")).toEqual({ area: null, event: null });
    expect(parseHistoryFilter(["technomedh"], ["cricket"])).toEqual({ area: null, event: null });
  });

  it("reads only the tables a filter needs", () => {
    expect(historyTablesFor({ area: null, event: null })).toBeNull();
    expect(historyTablesFor({ area: "settings", event: null })).toEqual(["results_settings"]);
    expect(historyTablesFor({ area: "marchpast", event: null })).toEqual(["winner_only_results"]);
    expect(historyTablesFor({ area: "sports", event: "cricket" })).toEqual(["event_results"]);
    expect(historyTablesFor({ area: "cultural-dance", event: null })).toContain("dance_points");
  });

  it("matches rows by trophy, event, decision trophy and removed events", () => {
    const ev = (slug: string) => ({
      table_name: "event_results",
      before: null,
      after: { event_slug: slug },
    });
    const tech = { area: "technomedh", event: null } as never;
    expect(matchesHistory(ev("zero-code"), tech)).toBe(true);
    expect(matchesHistory(ev("cricket"), tech)).toBe(false);
    expect(matchesHistory(ev("hackathon"), tech)).toBe(false);
    expect(matchesHistory(ev("hackathon"), { area: "removed-events", event: null } as never)).toBe(
      true,
    );
    expect(matchesHistory(ev("zero-code"), { area: "technomedh", event: "blind-c" } as never)).toBe(
      false,
    );
    expect(
      matchesHistory(
        { table_name: "trophy_tie_resolutions", before: null, after: { trophy: "technomedh" } },
        tech,
      ),
    ).toBe(true);
    expect(
      matchesHistory(
        { table_name: "trophy_tie_resolutions", before: null, after: { trophy: "technomedh" } },
        { area: "technomedh", event: "zero-code" } as never,
      ),
    ).toBe(false);
  });

  it("filtered empty state and unfiltered empty state differ; a truncated list says so", () => {
    const filtered = buildResultsAdminView(data(), {
      rows: [],
      filter: { area: "marchpast", event: null },
      truncated: false,
    });
    let t = text(html(<ResultsManager view={filtered} tab="history" />));
    expect(t).toContain("No changes match these filters.");
    expect(t).toContain("Clear filters");
    const all = buildResultsAdminView(data(), {
      rows: [],
      filter: { area: null, event: null },
      truncated: true,
    });
    t = text(html(<ResultsManager view={all} tab="history" />));
    expect(t).toContain("No changes yet.");
    expect(t).not.toContain("Clear filters");
    expect(t).toContain("Only the latest changes are listed.");
  });
});

describe("visibility wording and switches (L1, L2, L10)", () => {
  it("future-facing wording; Dance is shown publicly only while Dance Results Visibility is ON", () => {
    const off = text(
      html(<ResultsManager view={buildResultsAdminView(data())} tab="visibility" />),
    );
    expect(off).toContain("The public Results leaderboard will be hidden.");
    expect(off).toContain("Dance results will stay hidden everywhere public.");
    const on = text(
      html(
        <ResultsManager
          view={buildResultsAdminView(
            data({
              settings: {
                publicLeaderboard: true,
                homepageSection: true,
                danceResults: false,
                dancePoints: false,
              },
            }),
          )}
          tab="visibility"
        />,
      ),
    );
    expect(on).toContain("Dance appears there only while Dance Results Visibility is also ON.");
    expect(on).toContain("Dance results will stay hidden everywhere public.");
    for (const t of [off, on]) expect(t).not.toMatch(/\bThe public sees\b/);
  });

  it("the switch message is built from the value that was sent", () => {
    expect(switchSuccess("Public leaderboard", true)).toBe("Public leaderboard turned ON.");
    expect(switchSuccess("Public leaderboard", false)).toBe("Public leaderboard turned OFF.");
    expect(switchSuccess("Public leaderboard", null)).toBe("Saved.");
  });
});

describe("U-26 edit notices on published Dance and winner-only rows", () => {
  it("each published record's edit form names the fields that unpublish it", () => {
    const view = buildResultsAdminView(
      data({
        dancePlacings: [row({ id: U(4), position: 1, department_id: A, is_published: true })],
        dancePoints: [row({ id: U(5), department_id: A, points: 50, is_published: true })],
        winnerOnly: [row({ id: U(6), trophy: "marchpast", department_id: A, is_published: true })],
      }),
    );
    const dance = text(html(<ResultsManager view={view} tab="cultural-dance" />));
    expect(dance).toContain(
      "This result is published. Changing its department or placing unpublishes it",
    );
    expect(dance).toContain(
      "This result is published. Changing its department or points unpublishes it",
    );
    const marchpast = text(html(<ResultsManager view={view} tab="marchpast" />));
    expect(marchpast).toContain(
      "This result is published. Changing its department unpublishes it — you then publish the corrected result again. Changing only the note or evidence keeps it published.",
    );
    expect(marchpast).not.toContain("Saving keeps the current publication state (published)");
  });
});
