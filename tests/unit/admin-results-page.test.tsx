import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { departments } from "@/data/departments";
import { resultsCopy } from "@/lib/display";
import {
  calls,
  owner,
  resetResultsDb,
  serverMock,
  startResultsDb,
  state,
  stopResultsDb,
} from "../helpers/results-db";

/**
 * Results & Trophy admin UI (R2-5), end to end on the server: the REAL migrations (PGlite), the real
 * R2-3 services and Server Actions, and the real /admin/results page rendered to HTML after each
 * step. Client interactions (clicks, confirm dialogs) are represented by calling the same Server
 * Actions the buttons call; the rendered markup is then checked for the resulting state.
 *
 * TEST FIXTURES ONLY: which department "wins" what is arbitrary, not real results.
 */

const [A, B, C] = departments.map((d) => d.id) as string[];
const [NAME_A, NAME_B] = departments.map((d) => d.name) as string[];

class Redirect extends Error {}
let session: unknown = { sub: "admin" };
vi.mock("@/lib/admin/auth", () => ({
  requireAdmin: async () => {
    if (session === null) throw new Redirect("/admin/login");
    return session;
  },
}));
vi.mock("next/cache", () => ({ updateTag: vi.fn() }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/cms/server", () => serverMock);
vi.mock("@/lib/admin/login-limiter", () => ({
  probeLoginLimiter: async () => ({ mode: "database" }),
}));
vi.mock("@/lib/security/public-write", () => ({ trustedNetworks: () => ({ status: "ok" }) }));
vi.mock("@/app/admin/actions", () => ({ logoutAction: vi.fn() }));

const actions = await import("@/app/admin/results/actions");
const svc = await import("@/lib/cms/results");
const Page = (await import("@/app/admin/results/page")).default;

beforeAll(() => startResultsDb(), 60_000);
afterAll(() => stopResultsDb());
beforeEach(async () => {
  await resetResultsDb();
  session = { sub: "admin" };
  vi.stubEnv("CMS_CONTENT_SOURCE", "database");
});

/* ---------- helpers ---------- */

const ok = { ok: true };
const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ");
const render = async (tab?: string, extra: Record<string, string> = {}) =>
  html(
    await Page({
      searchParams: Promise.resolve(tab ? { tab, ...extra } : extra),
      params: Promise.resolve({}),
    } as never),
  );
const idOf = async (table: string, where = "true", params: unknown[] = []) =>
  String((await owner(`select id from public.${table} where ${where}`, params))[0]!.id);
const settingsVersion = async () => (await svc.listResultsForAdmin())!.settingsVersion!;
const switchState = (markup: string, label: string) => {
  const id = `setting-${label}`;
  const match = new RegExp(
    `role="switch" aria-checked="(true|false)" aria-labelledby="${id}"`,
  ).exec(markup);
  return match?.[1];
};
const event = (over: Record<string, unknown> = {}) => ({
  eventSlug: "zero-code",
  position: "1",
  departmentId: A,
  ...over,
});

/* ---------- access and setup states ---------- */

describe("access and setup states", () => {
  it("signed out: the page and every action redirect to sign-in; nothing is read or written", async () => {
    session = null;
    await expect(render()).rejects.toBeInstanceOf(Redirect);
    for (const run of [
      () => actions.createEventResultAction(event()),
      () => actions.setEventResultPublishedAction("x", "1", true),
      () => actions.voidEventResultAction("x", "1", "r"),
      () => actions.createDancePlacingAction({ position: "1", departmentId: A }),
      () => actions.createDancePointsAction({ departmentId: A, points: "5" }),
      () => actions.createWinnerOnlyResultAction({ trophy: "marchpast", departmentId: A }),
      () => actions.setResultsSettingAction("publicLeaderboard", true, "v"),
      () => actions.recordTieResolutionAction({ trophy: "technomedh" }),
      () => actions.setTieResolutionPublishedAction("x", "v", true),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    expect(calls).toEqual([]);
  });

  it("before the migration: a setup notice; database down: the unavailable notice", async () => {
    state.inject = () => ({ data: null, error: { code: "PGRST205", message: "missing" } });
    expect(text(await render())).toContain("Results are not set up in the database yet");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    state.inject = () => ({ data: null, error: { code: "XX000", message: "down" } });
    const down = text(await render());
    expect(down).toContain("The CMS database is not available");
    expect(down).not.toContain("Trophy status");
    log.mockRestore();
  });

  it("the dashboard links to Results; eight tabs; an unknown tab falls back to Technomedh", async () => {
    const dashboard = html(await (await import("@/app/admin/page")).default());
    expect(dashboard).toContain('href="/admin/results"');
    expect(dashboard).toContain('href="/admin/leaderboard"'); // legacy page untouched (U-7)
    const markup = await render("not-a-tab");
    for (const tab of [
      "technomedh",
      "cultural-events",
      "cultural-dance",
      "sports",
      "marchpast",
      "best-ambience-decoration",
      "visibility",
      "history",
    ])
      expect(markup).toContain(`href="/admin/results?tab=${tab}"`);
    expect(markup).toContain('href="/admin/results?tab=technomedh" aria-current="page"');
    expect(text(markup)).toContain("Technomedh Trophy — standings");
    expect(text(markup)).not.toContain("Combined");
  });

  it("the loading state shows no names, ranks or points", async () => {
    const loading = text(html((await import("@/app/admin/results/loading")).default()));
    expect(loading).toContain("Loading results");
    expect(loading).not.toContain(NAME_A!);
  });
});

/* ---------- event trophies ---------- */

describe("event results", () => {
  it("add → draft → publish → standings; a department edit unpublishes (U-25); void needs a reason and is final; correction = new", async () => {
    expect(
      await actions.createEventResultAction(event({ adminNote: "Line one\r\nLine two" })),
    ).toEqual(ok);
    let markup = await render("technomedh");
    let t = text(markup);
    expect(t).toContain(`1st — ${NAME_A} Draft — not public`);
    expect(t).toContain(`Publish : Zero Code, 1st: ${NAME_A}`);
    expect(t).toContain("No holder yet.");
    expect(t).toContain(`=1 ${NAME_A} 0 1 · 20`); // counts only in the drafts column
    expect(markup).toContain("Line one\nLine two"); // line breaks kept
    expect(markup).toContain("whitespace-pre-line");

    const id = await idOf("event_results");
    expect(await actions.setEventResultPublishedAction(id, "1", true)).toEqual(ok);
    t = text(await render("technomedh"));
    expect(t).toContain(`1st — ${NAME_A} Published`);
    expect(t).toContain(`Current holder (from published results): ${NAME_A}`);
    expect(t).toContain(`1 ${NAME_A} 20 1 · 20`);
    expect(t).toContain(`Unpublish : Zero Code, 1st: ${NAME_A}`);

    // U-25: editing the department of a PUBLISHED result unpublishes it; the event cannot change.
    expect(await actions.saveEventResultAction(id, "2", event({ departmentId: B }))).toEqual(ok);
    markup = await render("technomedh");
    t = text(markup);
    expect(t).toContain(`1st — ${NAME_B} Draft — not public`);
    expect(t).toContain(`Publish : Zero Code, 1st: ${NAME_B}`);
    expect(t).toContain("No holder yet.");
    // A client-sent "published" status cannot override the policy.
    expect(
      await actions.saveEventResultAction(id, "3", event({ departmentId: A, status: "published" })),
    ).toEqual(ok);
    t = text(await render("technomedh"));
    expect(t).toContain(`1st — ${NAME_A} Draft — not public`);
    expect(await actions.setEventResultPublishedAction(id, "4", true)).toEqual(ok);
    // Notes / evidence only: stays published.
    expect(
      await actions.saveEventResultAction(id, "5", event({ adminNote: "Checked by the jury" })),
    ).toEqual(ok);
    t = text(await render("technomedh"));
    expect(t).toContain(`1st — ${NAME_A} Published`);
    expect(await actions.saveEventResultAction(id, "6", event({ departmentId: B }))).toEqual(ok);
    expect(
      await actions.saveEventResultAction(
        id,
        "7",
        event({ eventSlug: "blind-c", departmentId: B }),
      ),
    ).toMatchObject({
      ok: false,
      errors: { eventSlug: expect.stringContaining("cannot be changed") },
    });

    // Void: reason required, then final.
    expect(await actions.voidEventResultAction(id, "7", "  ")).toMatchObject({
      ok: false,
      errors: { voidReason: expect.any(String) },
    });
    expect(await actions.voidEventResultAction(id, "7", "Wrong sheet")).toEqual(ok);
    markup = await render("technomedh");
    t = text(markup);
    expect(t).toContain("Voided");
    expect(t).toContain("reason: Wrong sheet");
    expect(t).not.toContain(`Publish : Zero Code, 1st: ${NAME_B}`);
    expect(t).not.toContain(`Unpublish : Zero Code, 1st: ${NAME_B}`);
    expect(t).not.toContain(`Edit : Zero Code, 1st: ${NAME_B}`);
    expect(t).not.toContain(`Void… : Zero Code, 1st: ${NAME_B}`);
    expect(t).toContain("No holder yet.");
    expect(t).toContain(`Enter corrected result : Zero Code, 1st: ${NAME_B}`); // L9 shortcut
    expect(t).not.toContain("Voided — Wrong sheet"); // row history is loaded on demand (L7)

    // On-demand row history, through the safe history service (L7).
    const history = await actions.loadResultHistoryAction("event", id);
    expect(history).toMatchObject({ ok: true, complete: true });
    const summaries = history.ok ? history.entries.map((e) => e.summary) : [];
    expect(summaries).toEqual([
      "Voided — Wrong sheet",
      "Edited: department, note — unpublished by the edit (must be published again)",
      "Edited: note",
      "Published",
      "Edited: department",
      "Edited: department, note — unpublished by the edit (must be published again)",
      "Published",
      "Created as a draft",
    ]);
    expect(JSON.stringify(history)).not.toContain("is_published");
    expect(JSON.stringify(history)).not.toContain("Checked by the jury");

    expect(await actions.setEventResultPublishedAction(id, "8", true)).toMatchObject({
      ok: false,
      error: "This result is voided.",
    });
    expect(await actions.createEventResultAction(event({ departmentId: B }))).toEqual(ok);
  });

  it("joint places are allowed; a department twice in one event is refused by the server", async () => {
    for (const r of [
      event({ departmentId: A }),
      event({ departmentId: B }),
      event({ departmentId: C, position: "2" }),
    ])
      expect(await actions.createEventResultAction({ ...r, status: "published" })).toEqual(ok);
    expect(
      await actions.createEventResultAction(event({ departmentId: A, position: "2" })),
    ).toMatchObject({ ok: false, reason: "invalid", errors: { departmentId: expect.any(String) } });
    expect(await actions.createEventResultAction(event({ position: "3" }))).toMatchObject({
      ok: false,
      errors: { position: expect.any(String) },
    });
    const t = text(await render("technomedh"));
    expect(t).toContain(`1st — ${NAME_A} Published`);
    expect(t).toContain(`1st — ${NAME_B} Published`);
    expect(t).toContain("2nd — Chemical Engineering Published");
    expect(t).toContain(`=1 ${NAME_A} 20`);
    expect(t).toContain(`=1 ${NAME_B} 20`);
  });

  it("a stale version is a conflict: nothing changes and the message offers a reload", async () => {
    await actions.createEventResultAction(event());
    const id = await idOf("event_results");
    expect(await actions.setEventResultPublishedAction(id, "1", true)).toEqual(ok);
    const outcome = await actions.setEventResultPublishedAction(id, "1", false);
    expect(outcome).toMatchObject({ ok: false, reason: "conflict" });
    const { ActionMessage } = await import("@/components/admin/results-ui");
    const message = text(html(<ActionMessage result={outcome} success="Saved." />));
    expect(message).toContain("Changed elsewhere.");
    expect(message).toContain("Reload the latest data");
    expect(message).toContain("Nothing was saved.");
    expect((await owner("select is_published from public.event_results"))[0]).toEqual({
      is_published: true,
    });
  });

  it("the row-history action refuses unknown kinds and malformed ids, and needs sign-in", async () => {
    expect(await actions.loadResultHistoryAction("event_results", A)).toEqual({
      ok: false,
      error: "This request is not valid.",
    });
    expect(await actions.loadResultHistoryAction("event", "not-a-uuid")).toEqual({
      ok: false,
      error: "This request is not valid.",
    });
    expect(
      await actions.loadResultHistoryAction("winner", "00000000-0000-4000-8000-000000000001"),
    ).toEqual({
      ok: true,
      entries: [],
      complete: true,
    });
    session = null;
    await expect(actions.loadResultHistoryAction("event", A)).rejects.toBeInstanceOf(Redirect);
  });

  it("removed-event results are listed once, on their own tab, with unpublish and void only", async () => {
    expect(await render("technomedh")).not.toContain('href="/admin/results?tab=removed-events"');
    await owner(
      "insert into public.event_results (event_slug, position, department_id, is_published, changed_by) values ('hackathon', 1, $1, true, 'admin')",
      [A],
    );
    for (const other of ["technomedh", "cultural-events", "sports"])
      expect(text(await render(other))).not.toContain("hackathon");
    const markup = await render("removed-events");
    const t = text(markup);
    expect(markup).toContain('href="/admin/results?tab=removed-events" aria-current="page"');
    expect(t).toContain("Removed events (1)");
    expect(t).toContain("Results of removed events");
    expect(t.split(`Unpublish : hackathon (removed event), 1st: ${NAME_A}`)).toHaveLength(2);
    expect(t).toContain(`Void… : hackathon (removed event), 1st: ${NAME_A}`);
    expect(t).not.toContain(`Edit : hackathon (removed event)`);
    expect(t).not.toContain("Enter corrected result");
    const id = await idOf("event_results");
    expect(await actions.setEventResultPublishedAction(id, "1", false)).toEqual(ok);
    expect(await actions.voidEventResultAction(id, "2", "Event removed")).toEqual(ok);
  });
});

/* ---------- first-place ties ---------- */

describe("first-place tie decisions", () => {
  const tie = async () => {
    for (const slug of ["zero-code", "blind-c"])
      expect(
        await actions.createEventResultAction(
          event({
            eventSlug: slug,
            departmentId: slug === "zero-code" ? A : B,
            status: "published",
          }),
        ),
      ).toEqual(ok);
  };

  it("needs-decision marker, tied choices only, decision with reason, publish; stale after any change", async () => {
    await tie();
    let markup = await render("technomedh");
    let t = text(markup);
    expect(t).toContain("Technomedh • needs decision");
    expect(t).toContain(
      `Awaiting your decision: first place is tied between ${NAME_A}, ${NAME_B} on 20`,
    );
    expect(t).toContain(
      `the public sees “${resultsCopy.pendingOwnerWording.awaitingConfirmation}” with the tied departments`,
    );
    expect(markup).toContain(`name="departmentIds" value="${A}"`);
    expect(markup).toContain(`name="departmentIds" value="${B}"`);
    expect(markup).not.toContain(`name="departmentIds" value="${C}"`);
    expect(t).toContain("Reason (required)");

    // The form sends the server's fingerprint; a missing reason or a stale fingerprint is refused.
    const fp = (await svc.listResultsForAdmin())!.trophies.technomedh.fingerprint;
    const decide = (over: Record<string, unknown>) =>
      actions.recordTieResolutionAction({
        trophy: "technomedh",
        departmentIds: [A],
        reason: "Jury decision",
        publish: true,
        expectedCurrentId: "",
        seenFingerprint: fp,
        ...over,
      });
    expect(await decide({ reason: " " })).toMatchObject({
      ok: false,
      errors: { reason: expect.any(String) },
    });
    expect(await decide({ seenFingerprint: "f".repeat(64) })).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(await decide({})).toEqual(ok);

    t = text(await render("technomedh"));
    expect(t).not.toContain("needs decision");
    expect(t).toContain(`Holder by admin decision: ${NAME_A}`);
    expect(t).toContain("Recorded by the shared admin account (admin)");
    expect(t).toContain("Reason: Jury decision");
    expect(t).toContain("Unpublish decision");
    expect(t).toContain("Record a new decision");

    // A second decision without knowing the current one is refused (version check).
    expect(await decide({ departmentIds: [B] })).toMatchObject({ ok: false, reason: "conflict" });

    // Any change to the result set makes the decision stale (U-23).
    expect(
      await actions.createEventResultAction(event({ eventSlug: "rocketry", departmentId: C })),
    ).toEqual(ok);
    markup = await render("technomedh");
    t = text(markup);
    expect(t).toContain("Results changed since this decision — review required");
    expect(t).toContain("Technomedh • needs decision");
    expect(t).not.toContain("Publish decision");
  });

  it("an unpublished decision says the public still sees the pending public wording; earlier decisions are kept", async () => {
    await tie();
    const fp = (await svc.listResultsForAdmin())!.trophies.technomedh.fingerprint;
    expect(
      await actions.recordTieResolutionAction({
        trophy: "technomedh",
        departmentIds: [A, B],
        reason: "Joint award",
        expectedCurrentId: "",
        seenFingerprint: fp,
      }),
    ).toEqual(ok);
    let t = text(await render("technomedh"));
    expect(t).toContain(`Joint holders by admin decision: ${NAME_A}, ${NAME_B}`);
    // The admin is told the exact public text (resultsCopy.pendingOwnerWording), never another one.
    expect(t).toContain(
      `the public still sees “${resultsCopy.pendingOwnerWording.awaitingConfirmation}”`,
    );
    expect(t).not.toContain("awaiting decision”");
    expect(t).toContain("Publish decision");
    const current = await idOf("trophy_tie_resolutions");
    expect(
      await actions.recordTieResolutionAction({
        trophy: "technomedh",
        departmentIds: [B],
        reason: "Re-check",
        expectedCurrentId: current,
        seenFingerprint: fp,
      }),
    ).toEqual(ok);
    t = text(await render("technomedh"));
    expect(t).toContain(`Holder by admin decision: ${NAME_B}`);
    expect(t).toContain("Earlier decisions (1)");
  });

  it("M2: a stale decision with NO tie left is neutral information, not “needs decision”", async () => {
    await tie();
    const fp = (await svc.listResultsForAdmin())!.trophies.technomedh.fingerprint;
    expect(
      await actions.recordTieResolutionAction({
        trophy: "technomedh",
        departmentIds: [A],
        reason: "Jury decision",
        publish: true,
        expectedCurrentId: "",
        seenFingerprint: fp,
      }),
    ).toEqual(ok);
    // Voiding B's result ends the tie: the decision is stale but nothing needs deciding.
    const blindC = await idOf("event_results", "event_slug = 'blind-c'");
    expect(await actions.voidEventResultAction(blindC, "1", "Disqualified")).toEqual(ok);
    const markup = await render("technomedh");
    const t = text(markup);
    expect(t).not.toContain("needs decision");
    expect(t).not.toContain("review required");
    expect(t).toContain("Out of date: the results changed and first place is no longer tied");
    expect(markup).toContain('role="note"');
    expect(t).toContain(`Current holder (from published results): ${NAME_A}`);
    expect(markup).not.toContain('name="departmentIds"');
    // The decision stays in the history and can still be unpublished.
    expect(t).toContain("Unpublish decision");
    expect(t).not.toContain("Publish decision");
    const decision = await idOf("trophy_tie_resolutions");
    const version = String(
      (await svc.listResultsForAdmin())!.tieResolutions.find((r) => r.id === decision)!.updated_at,
    );
    expect(await actions.setTieResolutionPublishedAction(decision, version, false)).toEqual(ok);
  });

  it("Cultural Dance with Points ON and the top points tied: the tie form lists only the tied departments", async () => {
    expect(
      await actions.setResultsSettingAction("dancePoints", true, await settingsVersion()),
    ).toEqual(ok);
    for (const id of [A, B])
      expect(
        await actions.createDancePointsAction({
          departmentId: id,
          points: "80",
          status: "published",
        }),
      ).toEqual(ok);
    expect(
      await actions.createDancePointsAction({ departmentId: C, points: "40", status: "published" }),
    ).toEqual(ok);
    const markup = await render("cultural-dance");
    const t = text(markup);
    expect(t).toContain("Cultural Dance • needs decision");
    expect(t).toContain(
      `Awaiting your decision: first place is tied between ${NAME_A}, ${NAME_B} on 80`,
    );
    expect(markup).toContain(`name="departmentIds" value="${A}"`);
    expect(markup).toContain(`name="departmentIds" value="${B}"`);
    expect(markup).not.toContain(`name="departmentIds" value="${C}"`);
    expect(markup).toContain('name="publish"');
    expect(markup).toContain('name="reason"');
    // With Points OFF the same points do not decide the trophy, so no tie is shown.
    expect(
      await actions.setResultsSettingAction("dancePoints", false, await settingsVersion()),
    ).toEqual(ok);
    const off = await render("cultural-dance");
    expect(off).not.toContain('name="departmentIds"');
    expect(text(off)).not.toContain("needs decision");
  });
});

/* ---------- Dance ---------- */

describe("Cultural Dance", () => {
  it("four placings, points 0–100, and the trophy basis follows the Dance Points System only", async () => {
    let markup = await render("cultural-dance");
    let t = text(markup);
    for (const label of ["Winner", "Runner-up", "2nd Runner-up", "3rd Runner-up"])
      expect(t).toContain(`Enter the ${label}`);
    expect(switchState(markup, "danceResults")).toBe("false");
    expect(switchState(markup, "dancePoints")).toBe("false");
    expect(t).toContain(
      "Dance Points System is OFF: the trophy goes to the department in the published Winner position.",
    );

    expect(
      await actions.createDancePlacingAction({
        position: "1",
        departmentId: A,
        status: "published",
      }),
    ).toEqual(ok);
    expect(
      await actions.createDancePlacingAction({ position: "1", departmentId: B }),
    ).toMatchObject({ ok: false, errors: { position: expect.any(String) } });
    expect(
      await actions.createDancePlacingAction({ position: "2", departmentId: A }),
    ).toMatchObject({ ok: false, errors: { departmentId: expect.any(String) } });
    for (const bad of ["101", "-1", "2.5", "abc"])
      expect(await actions.createDancePointsAction({ departmentId: B, points: bad })).toMatchObject(
        { ok: false, errors: { points: expect.any(String) } },
      );
    expect(
      await actions.createDancePointsAction({
        departmentId: B,
        points: "100",
        status: "published",
      }),
    ).toEqual(ok);

    t = text(await render("cultural-dance"));
    expect(t).toContain(`Winner — ${NAME_A} Published`);
    expect(t).not.toContain("Enter the Winner");
    expect(t).toContain(`${NAME_B} — 100 points Published`);
    expect(t).toContain(`Current holder (from published results): ${NAME_A}`);

    // Points System ON → the highest published points; visibility stays OFF (independent).
    expect(
      await actions.setResultsSettingAction("dancePoints", true, await settingsVersion()),
    ).toEqual(ok);
    markup = await render("cultural-dance");
    t = text(markup);
    expect(t).toContain(`Current holder (from published results): ${NAME_B}`);
    expect(t).toContain(
      "Dance Points System is ON: the trophy goes to the highest published Dance points.",
    );
    expect(switchState(markup, "dancePoints")).toBe("true");
    expect(switchState(markup, "danceResults")).toBe("false");
  });
});

/* ---------- winner-only ---------- */

describe("winner-only trophies", () => {
  it("one winner, no points; the entry form disappears once a winner exists", async () => {
    let t = text(await render("marchpast"));
    expect(t).toContain("No published winner yet.");
    expect(t).toContain("Save winner");
    expect(t).not.toContain("— standings");
    expect(
      await actions.createWinnerOnlyResultAction({
        trophy: "marchpast",
        departmentId: A,
        status: "published",
      }),
    ).toEqual(ok);
    t = text(await render("marchpast"));
    expect(t).toContain(`Published winner: ${NAME_A}`);
    expect(t).not.toContain("Save winner");
    expect(
      await actions.createWinnerOnlyResultAction({ trophy: "marchpast", departmentId: B }),
    ).toMatchObject({ ok: false, errors: { trophy: expect.any(String) } });
    // The other winner-only trophy is independent.
    expect(text(await render("best-ambience-decoration"))).toContain("No published winner yet.");
  });
});

/* ---------- visibility and history ---------- */

describe("visibility switches and history", () => {
  it("four independent switches, each version-checked; malformed values refused", async () => {
    let markup = await render("visibility");
    for (const key of ["publicLeaderboard", "homepageSection", "danceResults", "dancePoints"])
      expect(switchState(markup, key)).toBe("false");
    const version = await settingsVersion();
    expect(await actions.setResultsSettingAction("publicLeaderboard", true, version)).toEqual(ok);
    expect(await actions.setResultsSettingAction("homepageSection", true, version)).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(
      await actions.setResultsSettingAction("homepageSection", "yes", await settingsVersion()),
    ).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    markup = await render("visibility");
    expect(switchState(markup, "publicLeaderboard")).toBe("true");
    for (const key of ["homepageSection", "danceResults", "dancePoints"])
      expect(switchState(markup, key)).toBe("false");
    expect(text(markup)).toContain("None of them publishes, unpublishes or deletes a result");
  });

  it("history lists every change in plain language, by the shared account, never raw data", async () => {
    await actions.createEventResultAction(event({ adminNote: "secret note" }));
    await actions.setEventResultPublishedAction(await idOf("event_results"), "1", true);
    await actions.setResultsSettingAction("homepageSection", true, await settingsVersion());
    const markup = await render("history");
    const t = text(markup);
    expect(t).toContain(`Technomedh Trophy Zero Code — 1st — ${NAME_A} Created as a draft admin`);
    expect(t).toContain(`Zero Code — 1st — ${NAME_A} Published admin`);
    expect(t).toContain("Settings Visibility settings Homepage Results section turned ON admin");
    expect(markup).not.toContain("is_published");
    expect(markup).not.toContain("secret note");
  });

  it("history filters by trophy/area and event on the server; the URL keeps tab and filters", async () => {
    await actions.createEventResultAction(event());
    await actions.createEventResultAction(event({ eventSlug: "cricket", departmentId: B }));
    await actions.setResultsSettingAction("homepageSection", true, await settingsVersion());

    let markup = await render("history");
    expect(markup).toContain('action="/admin/results"');
    expect(markup).toContain('method="get"');
    expect(markup).toContain('type="hidden" name="tab" value="history"');
    expect(markup).toContain('name="area"');
    expect(markup).toContain('name="event"');
    expect(markup).toContain('href="/admin/results?tab=history" aria-current="page"');
    expect(text(markup)).not.toContain("Clear filters");

    const table = (m: string) =>
      text(m.slice(m.indexOf("<table") >= 0 ? m.indexOf("<table") : m.length));
    markup = await render("history", { area: "technomedh" });
    let t = table(markup);
    expect(t).toContain("Zero Code — 1st");
    expect(t).not.toContain("Cricket");
    expect(t).not.toContain("Homepage Results section");
    expect(text(markup)).toContain("Clear filters");
    expect(markup).toContain('href="/admin/results?tab=history"');
    expect(markup).toMatch(/<option value="technomedh" selected="">/);

    // An event selects its own trophy, whatever area was sent.
    markup = await render("history", { area: "technomedh", event: "cricket" });
    t = table(markup);
    expect(t).toContain("Cricket — 1st");
    expect(t).not.toContain("Zero Code");
    expect(markup).toMatch(/<option value="sports" selected="">/);
    expect(markup).toMatch(/<option value="cricket" selected="">/);

    t = table(await render("history", { area: "settings" }));
    expect(t).toContain("Homepage Results section turned ON");
    expect(t).not.toContain("Zero Code");

    t = text(await render("history", { area: "marchpast" }));
    expect(t).toContain("No changes match these filters.");
    expect(t).toContain("Clear filters");

    // Unknown values are ignored (everything is listed), never echoed.
    markup = await render("history", { area: "<script>", event: "hackathon" });
    t = table(markup);
    expect(t).toContain("Zero Code — 1st");
    expect(t).toContain("Cricket — 1st");
    expect(markup).not.toContain("&lt;script&gt;");
    expect(text(markup)).not.toContain("Clear filters");
  });

  it("history: an empty log says so; the history is read only on the History tab", async () => {
    expect(text(await render("history"))).toContain("No changes yet.");
    await actions.createEventResultAction(event());
    calls.length = 0;
    await render("technomedh");
    expect(JSON.stringify(calls)).not.toContain("results_history");
  });
});
