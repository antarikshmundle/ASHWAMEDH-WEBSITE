import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { DisposableTarget } from "@/lib/cms/disposable-target";

/**
 * Runs SQL against the DISPOSABLE target's database through the Supabase CLI (live tests only).
 *
 * Verified against the installed CLI 3.5.0 (`supabase db query --help`, and its built-in rule
 * "Never use the v2 target flags --local, --linked, --project-ref, or --db-url. Use --remote
 * instead."): a database URL is targeted with `--remote=<url>`. A BARE `--remote` means the LINKED
 * project (this repository is linked to production), so this helper only ever emits the
 * `--remote=<non-empty url>` form, and never `--linked` / `--db-url`.
 *
 * The CLI version is pinned: the npx cache on this machine also holds CLI 2.x, whose flags differ.
 */

export const SUPABASE_CLI_PACKAGE = "supabase@3.5.0";

export interface QueryOptions {
  readOnly?: boolean;
}

/** The exact CLI arguments for one SQL file. Throws instead of ever producing a bare --remote. */
export function supabaseQueryArgs(
  dbUrl: string | undefined,
  file: string,
  options: QueryOptions = {},
) {
  const url = dbUrl?.trim() ?? "";
  if (!url)
    throw new Error(
      "No database URL: refusing to build a CLI target (a bare --remote is the linked project).",
    );
  if (!/^postgres(ql)?:\/\//.test(url)) throw new Error("The database URL must be postgresql://…");
  return [
    "db",
    "query",
    `--remote=${url}`,
    "--file",
    file,
    "--output-format",
    "json",
    ...(options.readOnly ? ["--read-only"] : ["--yes"]),
  ];
}

/** npm's npx entry point next to this Node binary (no shell, so URLs and SQL are not re-parsed). */
function npxCli(): string {
  const candidates = [
    join(dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js"),
    join(dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npx-cli.js"),
  ];
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error("npx-cli.js not found next to this Node binary.");
  return found;
}

/** Runs one SQL text against target.dbUrl; resolves with parsed JSON output. */
export async function runSql(
  target: DisposableTarget,
  sql: string,
  options: QueryOptions = {},
): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "ashwamedh-it-"));
  const file = join(dir, "query.sql");
  writeFileSync(file, sql, "utf8");
  try {
    const args = [
      npxCli(),
      "--yes",
      SUPABASE_CLI_PACKAGE,
      ...supabaseQueryArgs(target.dbUrl, file, options),
    ];
    const { code, stdout, stderr } = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
    }>((resolve, reject) => {
      const child = spawn(process.execPath, args, { shell: false, windowsHide: true });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("error", reject);
      child.on("close", (c) => resolve({ code: c, stdout: out, stderr: err }));
    });
    // Never echo the URL: strip anything that looks like a connection string from errors.
    const scrub = (text: string) =>
      text.replace(/postgres(ql)?:\/\/\S+/g, "postgresql://<redacted>");
    if (code !== 0)
      throw new Error(`supabase db query failed (${code}): ${scrub(stderr).slice(0, 500)}`);
    try {
      return JSON.parse(stdout);
    } catch {
      throw new Error(`supabase db query returned non-JSON output: ${scrub(stdout).slice(0, 300)}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Every plain object anywhere in a parsed JSON value (CLI output shapes vary by version). */
export function findRows(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(findRows);
  if (value && typeof value === "object") {
    const nested = Object.values(value).flatMap(findRows);
    return [value as Record<string, unknown>, ...nested];
  }
  return [];
}
