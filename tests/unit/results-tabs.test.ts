import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_RESULTS_TAB,
  RESULTS_TABS,
  isResultsTab,
  resolveResultsTab,
} from "@/lib/results-tabs";

/**
 * /admin/results tab validation, and the Server/Client boundary guard that would have caught
 * "Attempted to call isResultsTab() from the server but isResultsTab is on the client".
 */

describe("results tabs", () => {
  it("keeps the nine tabs in order, with Technomedh as the fallback", () => {
    expect(RESULTS_TABS.map((t) => t.id)).toEqual([
      "technomedh",
      "cultural-events",
      "cultural-dance",
      "sports",
      "marchpast",
      "best-ambience-decoration",
      "visibility",
      "history",
      "removed-events",
    ]);
    expect(DEFAULT_RESULTS_TAB).toBe("technomedh");
  });

  it("accepts only known tab ids; anything else falls back to Technomedh", () => {
    for (const t of RESULTS_TABS) {
      expect(isResultsTab(t.id)).toBe(true);
      expect(resolveResultsTab(t.id)).toBe(t.id);
    }
    for (const bad of [undefined, null, "", "Technomedh", "overall", ["history"], 1, {}]) {
      expect(isResultsTab(bad)).toBe(false);
      expect(resolveResultsTab(bad)).toBe("technomedh");
    }
  });

  it("the tab module is not a client module", () => {
    const source = readFileSync(resolve("src/lib/results-tabs.ts"), "utf8");
    expect(source).not.toMatch(/^\s*["']use client["']/);
  });
});

/* ---------- Server/Client boundary guard ---------- */

const SRC = resolve("src");
const isClientModule = (file: string) =>
  /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(readFileSync(file, "utf8"));

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/")
    ? join(SRC, spec.slice(2))
    : spec.startsWith(".")
      ? resolve(dirname(from), spec)
      : null;
  if (!base) return null;
  for (const candidate of [
    `${base}.tsx`,
    `${base}.ts`,
    join(base, "index.tsx"),
    join(base, "index.ts"),
  ])
    if (existsSync(candidate)) return candidate;
  return null;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/**
 * Value names a server file imports from "use client" modules and then uses other than as a JSX
 * element (`<Name`). Such a use calls or reads a client reference on the server, which fails at
 * runtime (and renderToString-based tests cannot see it).
 */
function boundaryViolations(file: string): string[] {
  // Comments are ignored (a name mentioned in a comment is not a use).
  const source = readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'])\/\/[^\n]*/g, "$1");
  const problems: string[] = [];
  const imports = source.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/g);
  for (const [, typeOnly, names, spec] of imports) {
    if (typeOnly) continue;
    const target = resolveImport(file, spec!);
    if (!target || !isClientModule(target)) continue;
    for (const raw of names!.split(",")) {
      const part = raw.trim();
      if (!part || part.startsWith("type ")) continue;
      const local = part
        .split(/\s+as\s+/)
        .pop()!
        .trim();
      const uses = [...source.matchAll(new RegExp(`(^|[^\\w.$</])${local}\\b`, "g"))].length;
      // One occurrence is the import itself; every other one must be a JSX tag (<Name or </Name).
      if (uses > 1) problems.push(`${file.slice(SRC.length + 1)}: ${local}`);
    }
  }
  return problems;
}

describe("Server/Client boundary", () => {
  it("the Results page imports only the ResultsManager component from the client screen", () => {
    expect(boundaryViolations(resolve("src/app/admin/results/page.tsx"))).toEqual([]);
    const page = readFileSync(resolve("src/app/admin/results/page.tsx"), "utf8");
    expect(page).toMatch(
      /import \{ ResultsManager \} from "@\/components\/admin\/results-manager";/,
    );
    expect(page).toContain('from "@/lib/results-tabs"');
  });

  it("no server file under src/app calls a function or reads a value exported by a client module", () => {
    const serverFiles = walk(join(SRC, "app")).filter((f) => !isClientModule(f));
    expect(serverFiles.flatMap(boundaryViolations)).toEqual([]);
  });

  it("the guard itself detects the original bug", () => {
    const dir = mkdtempSync(join(tmpdir(), "boundary-"));
    const file = join(dir, "page.tsx");
    try {
      writeFileSync(
        file,
        `import { ResultsManager, isResultsTab } from "@/components/admin/results-manager";
const tab = isResultsTab(requested) ? requested : "technomedh";
export default () => <ResultsManager tab={tab} />;
`,
      );
      expect(boundaryViolations(file).map((v) => v.split(": ").pop())).toEqual(["isResultsTab"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
