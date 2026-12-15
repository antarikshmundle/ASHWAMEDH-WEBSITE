import { describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";

import { DanceResults } from "@/components/sections/results/dance-results";
import { EventWinners } from "@/components/sections/results/event-winners";
import { StandingsTable } from "@/components/sections/results/standings-table";
import { TrophyBoard } from "@/components/sections/results/trophy-board";
import { TrophyOutcome } from "@/components/sections/results/trophy-outcome";
import { WinnerOnlyCard } from "@/components/sections/results/winner-only-card";
import { departmentName, departments, type DepartmentId } from "@/data/departments";
import type { PublicDanceResults, PublicTrophyBoard, PublicTrophyOutcome } from "@/lib/cms/results";
import { resultsCopy } from "@/lib/display";
import { TROPHY_LABELS, rankDepartments, type DepartmentStanding } from "@/lib/trophies";

/*
 * TEST FIXTURES ONLY. Departments come from the real department master by position; which department
 * has which points or placing is arbitrary test input — not real results. Standings are built with
 * the real ranking function, so ranks and order are exactly what the calculation layer produces.
 */
const D = departments.map((d) => d.id) as DepartmentId[];
const N = (i: number) => departmentName(D[i]!);

/** Server HTML without React's text-separator comments. */
const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
/** Visible + screen-reader text (tags removed, entities decoded, whitespace collapsed). */
const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
/** Body rows of a standings table: [rank cell text, department, points]. */
const rows = (markup: string) =>
  [...markup.matchAll(/<tr class="border-b border-line-subtle[^"]*">(.*?)<\/tr>/g)].map((m) =>
    [...m[1]!.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map((c) => text(c[1]!)),
  );

const standings = (points: Partial<Record<number, number>>): DepartmentStanding[] =>
  rankDepartments(new Map(Object.entries(points).map(([i, p]) => [D[Number(i)]!, p!])));

const pending = resultsCopy.pendingOwnerWording;

describe("TrophyOutcome — the five public outcome states", () => {
  it("no-result: 'not announced', no first-place card", () => {
    const out = html(<TrophyOutcome outcome={{ kind: "no-result" }} />);
    expect(text(out)).toBe(resultsCopy.notAnnounced);
    expect(out).not.toContain("data-outcome");
    expect(out).not.toContain(resultsCopy.holder);
  });

  it("winner: the trophy holder", () => {
    const out = text(html(<TrophyOutcome outcome={{ kind: "winner", departmentId: D[2]! }} />));
    expect(out).toBe(`${resultsCopy.holder} ${N(2)}`);
  });

  it("resolved-single: the holder, shown like a winner, without the tie or any decision detail", () => {
    const out = text(
      html(
        <TrophyOutcome
          outcome={{ kind: "resolved-single", departmentId: D[3]!, tied: [D[3]!, D[4]!] }}
        />,
      ),
    );
    expect(out).toBe(`${resultsCopy.holder} ${N(3)}`);
    expect(out).not.toContain(N(4));
  });

  it("tie-pending: awaiting confirmation with the tied departments — never a holder", () => {
    const out = html(
      <TrophyOutcome outcome={{ kind: "tie-pending", tied: [D[1]!, D[5]!], points: 40 }} />,
    );
    expect(text(out)).toBe(
      `${pending.awaitingConfirmation} ${pending.tiedBetween} ${N(1)}, ${N(5)} (40 points).`,
    );
    expect(out).toContain('data-outcome="tie-pending"');
    expect(text(out)).not.toContain(resultsCopy.holder);
  });

  it("resolved-joint: every joint holder, with the isolated (U-24 pending) label", () => {
    const out = text(
      html(
        <TrophyOutcome
          outcome={{
            kind: "resolved-joint",
            departmentIds: [D[6]!, D[7]!],
            tied: [D[6]!, D[7]!, D[8]!],
          }}
        />,
      ),
    );
    expect(out).toBe(`${pending.jointHolders} ${N(6)} ${N(7)}`);
    expect(out).not.toContain(N(8));
  });
});

describe("StandingsTable", () => {
  it("shows all 14 departments in the supplied order, never re-sorted", () => {
    const supplied = standings({ 9: 30, 2: 20, 11: 20 });
    const shown = rows(html(<StandingsTable rows={supplied} caption="c" />));
    expect(shown).toHaveLength(14);
    expect(shown.map((r) => r[1])).toEqual(supplied.map((s) => s.name));
    expect(shown.slice(0, 3)).toEqual([
      ["1", N(9), "30"],
      ["=2", N(2), "20"],
      ["=2", N(11), "20"],
    ]);
  });

  it("gives departments on 0 points a neutral rank (A-3), with screen-reader text", () => {
    const shown = rows(html(<StandingsTable rows={standings({ 0: 10 })} caption="c" />));
    expect(shown[0]).toEqual(["1", N(0), "10"]);
    for (const r of shown.slice(1)) expect(r[0]).toBe(`– ${resultsCopy.noPoints}`);
  });

  it("before any points: every row neutral, no rank shown", () => {
    const shown = rows(html(<StandingsTable rows={standings({})} caption="c" />));
    expect(shown).toHaveLength(14);
    expect(shown.every((r) => r[0] === `– ${resultsCopy.noPoints}` && r[2] === "0")).toBe(true);
  });
});

describe("TrophyBoard", () => {
  const board = (s: DepartmentStanding[], outcome: PublicTrophyOutcome): PublicTrophyBoard => ({
    standings: s,
    outcome,
  });

  it("renders the label, outcome, next places and all 14 standings in its vertical's accent", () => {
    const out = html(
      <TrophyBoard
        trophy="technomedh"
        board={board(standings({ 0: 40, 1: 30, 2: 20, 3: 10 }), {
          kind: "winner",
          departmentId: D[0]!,
        })}
      />,
    );
    expect(out).toContain('data-vertical="technomedh"');
    expect(text(out)).toContain(TROPHY_LABELS.technomedh);
    expect(out).toContain('data-outcome="winner"');
    expect(rows(out)).toHaveLength(14);
    // Next places: ranks 2 and 3 only.
    const next = text(out.split(resultsCopy.nextPlaces)[1]!.split("<table")[0]!);
    expect(next).toContain(N(1));
    expect(next).toContain(N(2));
    expect(next).not.toContain(N(3));
  });

  it("joint event positions: shared ranks and full points, first place awaiting a decision", () => {
    // e.g. a joint 1st (20 each) plus a separate 2nd (10), as the calculation layer produces it.
    const out = html(
      <TrophyBoard
        trophy="sports"
        board={board(standings({ 4: 20, 5: 20, 6: 10 }), {
          kind: "tie-pending",
          tied: [D[4]!, D[5]!],
          points: 20,
        })}
      />,
    );
    expect(out).toContain('data-vertical="sports"');
    expect(rows(out).slice(0, 3)).toEqual([
      ["=1", N(4), "20"],
      ["=1", N(5), "20"],
      ["3", N(6), "10"],
    ]);
    expect(out).toContain('data-outcome="tie-pending"');
    expect(text(out)).not.toContain(resultsCopy.holder);
    const next = text(out.split(resultsCopy.nextPlaces)[1]!.split("<table")[0]!);
    expect(next).toContain(N(6));
  });

  it("empty board: not announced, no first-place card, no next places, all 14 neutral", () => {
    const out = html(
      <TrophyBoard trophy="cultural-events" board={board(standings({}), { kind: "no-result" })} />,
    );
    expect(out).toContain('data-vertical="cultural"');
    expect(text(out)).toContain(resultsCopy.notAnnounced);
    expect(out).not.toContain("data-outcome");
    expect(out).not.toContain(resultsCopy.nextPlaces);
    expect(rows(out)).toHaveLength(14);
  });
});

describe("DanceResults", () => {
  const placings = [
    { position: 1, label: "Winner", departmentId: D[0]! },
    { position: 3, label: "2nd Runner-up", departmentId: D[2]! },
  ];

  it("visible: false → renders nothing at all (U-19)", () => {
    expect(html(<DanceResults dance={{ visible: false }} />)).toBe("");
  });

  it("Points OFF: published placings and the Winner holder, no points standings", () => {
    const out = html(
      <DanceResults
        dance={{
          visible: true,
          placings,
          standings: null,
          outcome: { kind: "winner", departmentId: D[0]! },
        }}
      />,
    );
    expect(out).toContain('data-vertical="cultural"');
    expect(text(out)).toContain(`Winner ${N(0)}`);
    expect(text(out)).toContain(`2nd Runner-up ${N(2)}`);
    expect(out).not.toContain("<table");
  });

  it("Points ON: the points standings of all 14 departments", () => {
    const out = html(
      <DanceResults
        dance={{
          visible: true,
          placings,
          standings: standings({ 1: 60, 0: 40 }),
          outcome: { kind: "winner", departmentId: D[1]! },
        }}
      />,
    );
    expect(rows(out)).toHaveLength(14);
    expect(rows(out)[0]).toEqual(["1", N(1), "60"]);
  });

  it("Points ON at zero (A-3): no holder card, zero rows neutral", () => {
    const out = html(
      <DanceResults
        dance={{
          visible: true,
          placings: [],
          standings: standings({ 0: 0, 1: 0 }),
          outcome: { kind: "no-result" },
        }}
      />,
    );
    expect(out).not.toContain("data-outcome");
    expect(text(out)).toContain(resultsCopy.notAnnounced);
    expect(text(out)).toContain(resultsCopy.noPlacings);
    expect(rows(out).every((r) => r[0] === `– ${resultsCopy.noPoints}`)).toBe(true);
  });
});

describe("WinnerOnlyCard", () => {
  it("no announced winner", () => {
    const out = html(<WinnerOnlyCard trophy="marchpast" departmentId={null} />);
    expect(text(out)).toBe(`${TROPHY_LABELS.marchpast} ${resultsCopy.notAnnounced}`);
    expect(out).toContain('data-vertical="brand"');
  });

  it("a published winner: one department, no points or ranks", () => {
    const out = html(<WinnerOnlyCard trophy="best-ambience-decoration" departmentId={D[9]!} />);
    expect(text(out)).toBe(
      `${TROPHY_LABELS["best-ambience-decoration"]} ${resultsCopy.winner}: ${N(9)}`,
    );
    expect(out).not.toMatch(/point|Rank/i);
  });
});

describe("EventWinners", () => {
  it("nothing published → renders nothing", () => {
    expect(html(<EventWinners winners={[]} />)).toBe("");
  });

  it("joint 1st alongside a separate 2nd", () => {
    const out = text(
      html(
        <EventWinners
          winners={[
            { position: 1, departmentId: D[0]! },
            { position: 1, departmentId: D[1]! },
            { position: 2, departmentId: D[2]! },
          ]}
        />,
      ),
    );
    expect(out).toBe(`${resultsCopy.eventWinners} 1st ${N(0)}, ${N(1)} 2nd ${N(2)}`);
  });

  it("only a 2nd place published → only 2nd is listed", () => {
    const out = text(html(<EventWinners winners={[{ position: 2, departmentId: D[3]! }]} />));
    expect(out).toBe(`${resultsCopy.eventWinners} 2nd ${N(3)}`);
  });
});

describe("privacy: only the public facts are ever rendered", () => {
  it("ignores private fields even if a caller passed them along", () => {
    const secret = {
      adminNote: "SECRET-NOTE",
      sourceReference: "SECRET-EVIDENCE",
      voidReason: "SECRET-VOID",
      reason: "SECRET-DECISION-REASON",
      resolutionId: "SECRET-DECISION-ID",
      changedBy: "SECRET-ADMIN",
      version: "SECRET-VERSION",
    };
    const leaky = <T,>(value: T) => ({ ...value, ...secret }) as T;
    const markup = [
      html(
        <TrophyBoard
          trophy="technomedh"
          board={leaky({
            standings: standings({ 0: 20 }).map(leaky),
            outcome: leaky<PublicTrophyOutcome>({
              kind: "resolved-joint",
              departmentIds: [D[0]!, D[1]!],
              tied: [D[0]!, D[1]!],
            }),
          })}
        />,
      ),
      html(
        <DanceResults
          dance={leaky<PublicDanceResults>({
            visible: true,
            placings: [leaky({ position: 1, label: "Winner", departmentId: D[0]! })],
            standings: standings({ 0: 5 }).map(leaky),
            outcome: leaky<PublicTrophyOutcome>({ kind: "winner", departmentId: D[0]! }),
          })}
        />,
      ),
      html(<EventWinners winners={[leaky({ position: 1 as const, departmentId: D[0]! })]} />),
    ].join("");
    for (const value of Object.values(secret)) expect(markup).not.toContain(value);
  });
});
