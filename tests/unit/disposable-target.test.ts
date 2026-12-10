import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  PRODUCTION_PROJECT_REF,
  requireDisposableTarget,
  resolveDisposableTarget,
} from "@/lib/cms/disposable-target";
import { EXIT, runDisposablePurge } from "@/lib/cms/purge-cli";
import type { RetentionPolicy } from "@/lib/cms/retention";
import { SUPABASE_CLI_PACKAGE, supabaseQueryArgs } from "../supabase/helpers/supabase-cli";

/**
 * The disposable-target guard used by the live tests and `npm run cms:purge`: production and
 * anything ambiguous are refused BEFORE a connection; error messages never contain values.
 */

const REF = "abcdefghijklmnopqrst";
const OTHER = "zyxwvutsrqponmlkjihg";
const jwt = (claims: Record<string, unknown>) =>
  ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "signature"].join(".");
const SERVICE = jwt({ ref: REF, role: "service_role" });
const ANON = jwt({ ref: REF, role: "anon" });
const hosted = {
  TEST_SUPABASE_URL: `https://${REF}.supabase.co`,
  TEST_SUPABASE_SERVICE_ROLE_KEY: SERVICE,
  TEST_SUPABASE_PROJECT_REF: REF,
  TEST_SUPABASE_ALLOWED_HOSTS: `${REF}.supabase.co`,
};
const local = {
  TEST_SUPABASE_URL: "http://127.0.0.1:54321",
  TEST_SUPABASE_SERVICE_ROLE_KEY: jwt({ iss: "supabase-demo", role: "service_role" }),
  TEST_SUPABASE_PROJECT_REF: "local",
  TEST_SUPABASE_ALLOWED_HOSTS: "127.0.0.1",
};
const error = (env: Record<string, string>) => {
  const result = resolveDisposableTarget(env);
  return result.status === "invalid" ? result.error : result.status;
};
const PROD_JWT = jwt({ ref: PRODUCTION_PROJECT_REF, role: "service_role" });

describe("resolveDisposableTarget", () => {
  it("accepts a matching hosted project and a local stack", () => {
    expect(resolveDisposableTarget(hosted)).toMatchObject({
      status: "ok",
      target: { url: `https://${REF}.supabase.co`, projectRef: REF, local: false },
    });
    expect(resolveDisposableTarget(local)).toMatchObject({ status: "ok", target: { local: true } });
    expect(
      resolveDisposableTarget({
        ...hosted,
        TEST_SUPABASE_ANON_KEY: ANON,
        TEST_SUPABASE_DB_URL: `postgresql://postgres.${REF}:pw@aws-0-ap-south-1.pooler.supabase.com:5432/postgres`,
      }).status,
    ).toBe("ok");
    expect(
      resolveDisposableTarget({
        ...hosted,
        TEST_SUPABASE_DB_URL: `postgresql://postgres:pw@db.${REF}.supabase.co:5432/postgres`,
      }).status,
    ).toBe("ok");
  });

  it("is unconfigured only when nothing is set (it never reads SUPABASE_URL / .env)", () => {
    expect(resolveDisposableTarget({}).status).toBe("unconfigured");
    expect(
      resolveDisposableTarget({
        SUPABASE_URL: `https://${PRODUCTION_PROJECT_REF}.supabase.co`,
        SUPABASE_SERVICE_ROLE_KEY: PROD_JWT,
      }).status,
    ).toBe("unconfigured");
    expect(() => requireDisposableTarget({})).toThrow(/No disposable Supabase target/);
  });

  it("refuses a partial configuration, naming only the missing variables", () => {
    const partial = {
      TEST_SUPABASE_URL: hosted.TEST_SUPABASE_URL,
      TEST_SUPABASE_SERVICE_ROLE_KEY: SERVICE,
    };
    const message = error(partial);
    expect(message).toMatch(/Partial.*TEST_SUPABASE_PROJECT_REF, TEST_SUPABASE_ALLOWED_HOSTS/);
    expect(message).not.toContain(SERVICE);
    expect(error({ TEST_SUPABASE_DB_URL: "postgresql://x@127.0.0.1/postgres" })).toMatch(/Partial/);
    expect(() => requireDisposableTarget(partial)).toThrow(/Partial/);
  });

  describe("refuses the production project in every variable", () => {
    const prodHost = `${PRODUCTION_PROJECT_REF}.supabase.co`;
    it.each([
      ["URL", { TEST_SUPABASE_URL: `https://${prodHost}`, TEST_SUPABASE_ALLOWED_HOSTS: prodHost }],
      [
        "URL, upper case",
        { TEST_SUPABASE_URL: `https://${PRODUCTION_PROJECT_REF.toUpperCase()}.supabase.co` },
      ],
      ["project ref", { TEST_SUPABASE_PROJECT_REF: PRODUCTION_PROJECT_REF }],
      ["allowlist", { TEST_SUPABASE_ALLOWED_HOSTS: `${REF}.supabase.co,${prodHost}` }],
      ["service key JWT", { TEST_SUPABASE_SERVICE_ROLE_KEY: PROD_JWT }],
      [
        "anon key JWT",
        { TEST_SUPABASE_ANON_KEY: jwt({ ref: PRODUCTION_PROJECT_REF, role: "anon" }) },
      ],
      [
        "direct DB URL",
        { TEST_SUPABASE_DB_URL: `postgresql://postgres:pw@db.${prodHost}:5432/postgres` },
      ],
      [
        "pooler DB URL",
        {
          TEST_SUPABASE_DB_URL: `postgresql://postgres.${PRODUCTION_PROJECT_REF}:pw@aws-0-x.pooler.supabase.com:5432/postgres`,
        },
      ],
      [
        "percent-encoded pooler user",
        {
          TEST_SUPABASE_DB_URL: `postgresql://postgres%2E${PRODUCTION_PROJECT_REF.slice(0, 4)}%${PRODUCTION_PROJECT_REF.charCodeAt(4).toString(16)}${PRODUCTION_PROJECT_REF.slice(5)}:pw@aws-0-x.pooler.supabase.com:5432/postgres`,
        },
      ],
    ])("%s", (_label, over) => {
      const message = error({ ...hosted, ...over });
      expect(message).toMatch(/PRODUCTION/);
      expect(message).not.toContain(PRODUCTION_PROJECT_REF);
      expect(() => requireDisposableTarget({ ...hosted, ...over })).toThrow(/PRODUCTION/);
    });
  });

  it.each([
    [
      "host does not match the declared ref",
      {
        TEST_SUPABASE_URL: `https://${OTHER}.supabase.co`,
        TEST_SUPABASE_ALLOWED_HOSTS: `${OTHER}.supabase.co`,
      },
      /does not match TEST_SUPABASE_PROJECT_REF/,
    ],
    [
      "host not allowlisted",
      { TEST_SUPABASE_ALLOWED_HOSTS: "127.0.0.1" },
      /not in TEST_SUPABASE_ALLOWED_HOSTS/,
    ],
    [
      "allowlist suffix trick",
      { TEST_SUPABASE_ALLOWED_HOSTS: `x${REF}.supabase.co` },
      /not in TEST_SUPABASE_ALLOWED_HOSTS/,
    ],
    [
      "plain http for a hosted project",
      { TEST_SUPABASE_URL: `http://${REF}.supabase.co` },
      /https/,
    ],
    [
      "URL with a path",
      { TEST_SUPABASE_URL: `https://${REF}.supabase.co/rest/v1` },
      /bare project origin/,
    ],
    [
      "URL with credentials",
      { TEST_SUPABASE_URL: `https://u:p@${REF}.supabase.co` },
      /bare project origin/,
    ],
    ["malformed ref", { TEST_SUPABASE_PROJECT_REF: "abc" }, /20-letter project ref/],
    [
      "service JWT of another project",
      { TEST_SUPABASE_SERVICE_ROLE_KEY: jwt({ ref: OTHER, role: "service_role" }) },
      /different project/,
    ],
    [
      "anon JWT used as the service key",
      { TEST_SUPABASE_SERVICE_ROLE_KEY: ANON },
      /different role/,
    ],
    [
      "publishable key as the service key",
      { TEST_SUPABASE_SERVICE_ROLE_KEY: "sb_publishable_abc" },
      /publishable/,
    ],
    ["secret key as the anon key", { TEST_SUPABASE_ANON_KEY: "sb_secret_abc" }, /secret key/],
    [
      "anon key equal to the service key",
      { TEST_SUPABASE_ANON_KEY: SERVICE },
      /different role|must differ/,
    ],
    [
      "DB URL of another project",
      {
        TEST_SUPABASE_DB_URL: `postgresql://postgres.${OTHER}:pw@aws-0-x.pooler.supabase.com:5432/postgres`,
      },
      /does not identify/,
    ],
    [
      "DB URL on a foreign host",
      { TEST_SUPABASE_DB_URL: `postgresql://postgres.${REF}:pw@evil.example.com:5432/postgres` },
      /does not identify/,
    ],
    [
      "DB URL not postgres",
      { TEST_SUPABASE_DB_URL: `https://${REF}.supabase.co` },
      /postgresql:\/\//,
    ],
  ])("refuses: %s", (_label, over, pattern) => {
    expect(error({ ...hosted, ...over })).toMatch(pattern);
  });

  it("refuses non-loopback and hosted keys for a local target", () => {
    expect(error({ ...local, TEST_SUPABASE_URL: `https://${REF}.supabase.co` })).toMatch(
      /loopback/,
    );
    expect(error({ ...local, TEST_SUPABASE_SERVICE_ROLE_KEY: SERVICE })).toMatch(
      /hosted-project JWT/,
    );
    expect(
      error({
        ...local,
        TEST_SUPABASE_DB_URL: `postgresql://postgres:pw@db.${REF}.supabase.co/postgres`,
      }),
    ).toMatch(/must be local/);
  });
});

describe("npm run cms:purge (runDisposablePurge)", () => {
  function setup(env: Partial<Record<string, string>>) {
    const out: string[] = [];
    const err: string[] = [];
    const purge = vi.fn(async () => 0);
    const count = vi.fn(async () => 3);
    const policy: RetentionPolicy = {
      id: "rate-limits",
      label: "Rate-limit records",
      policy: "",
      count,
      purge,
    };
    const createClient = vi.fn(() => ({}) as SupabaseClient);
    const run = (args: string[]) =>
      runDisposablePurge(args, env, {
        createClient,
        log: (l) => out.push(l),
        error: (l) => err.push(l),
        policies: [policy],
      });
    return { run, out, err, purge, count, createClient };
  }

  it("refuses production before creating any client (exit 4)", async () => {
    for (const env of [
      { ...hosted, TEST_SUPABASE_URL: `https://${PRODUCTION_PROJECT_REF}.supabase.co` },
      { ...hosted, TEST_SUPABASE_SERVICE_ROLE_KEY: PROD_JWT },
      { ...hosted, TEST_SUPABASE_PROJECT_REF: PRODUCTION_PROJECT_REF },
    ]) {
      const t = setup(env);
      expect(await t.run(["--live"])).toBe(EXIT.refused);
      expect(t.createClient).not.toHaveBeenCalled();
      expect(t.purge).not.toHaveBeenCalled();
      expect(t.err.join("\n")).not.toContain(PRODUCTION_PROJECT_REF);
    }
  });

  it("refuses the app's own credentials in the shell — never mixes them (exit 4)", async () => {
    for (const extra of [
      { SUPABASE_URL: `https://${OTHER}.supabase.co` },
      { SUPABASE_SERVICE_ROLE_KEY: "some-key-value" },
    ]) {
      const t = setup({ ...hosted, ...extra });
      expect(await t.run([])).toBe(EXIT.refused);
      expect(t.createClient).not.toHaveBeenCalled();
      expect(t.err.join("\n")).toMatch(/Refusing: SUPABASE_/);
      expect(t.err.join("\n")).not.toContain("some-key-value");
    }
  });

  it("refuses partial and missing configuration (exit 4)", async () => {
    const partial = setup({
      TEST_SUPABASE_URL: hosted.TEST_SUPABASE_URL,
      TEST_SUPABASE_SERVICE_ROLE_KEY: SERVICE,
    });
    expect(await partial.run([])).toBe(EXIT.refused);
    expect(partial.err.join("\n")).toMatch(/Partial/);
    const none = setup({});
    expect(await none.run([])).toBe(EXIT.refused);
    expect(none.err.join("\n")).toMatch(/no disposable target.*\.env files are not read/);
    expect(none.createClient).not.toHaveBeenCalled();
  });

  it("unknown options are a usage error before anything else (exit 2)", async () => {
    const t = setup({});
    expect(await t.run(["--all"])).toBe(EXIT.usage);
  });

  it("a verified disposable target: dry run by default, --live required to delete", async () => {
    const dry = setup(hosted);
    expect(await dry.run([])).toBe(EXIT.ok);
    expect(dry.createClient).toHaveBeenCalledWith({
      url: `https://${REF}.supabase.co`,
      serviceRoleKey: SERVICE,
    });
    expect(dry.count).toHaveBeenCalled();
    expect(dry.purge).not.toHaveBeenCalled();
    expect(dry.out.join("\n")).toContain(`Target: disposable project "${REF}"`);
    expect(dry.out.join("\n")).toContain("DRY RUN");

    const live = setup(hosted);
    await live.run(["--live"]);
    expect(live.purge).toHaveBeenCalled();
  });

  it("the script reads no .env file and uses only the disposable entry point", () => {
    const script = readFileSync("scripts/cms-purge.mts", "utf8");
    expect(script).toContain("runDisposablePurge");
    expect(script).not.toMatch(/loadEnvFile\(|requireSupabaseCredentials|readSupabaseCredentials/);
  });
});

describe("live test wiring", () => {
  it("cms-supabase.test.ts is guarded and reads no app credentials or .env file", () => {
    const text = readFileSync("tests/supabase/cms-supabase.test.ts", "utf8");
    expect(text).toContain("requireDisposableTarget()");
    expect(text).not.toMatch(/loadEnvFile\(|readSupabaseCredentials\(|process\.env\.SUPABASE_/);
  });

  it("every live test file resolves its target through the guard", () => {
    for (const file of [
      "tests/supabase/cms-supabase.test.ts",
      "tests/supabase/rate-limit-concurrency.test.ts",
      "tests/supabase/rate-limit-permissions.test.ts",
    ]) {
      const text = readFileSync(file, "utf8");
      expect(text, file).toMatch(/requireDisposableTarget\(\)/);
      expect(text, file).not.toMatch(/process\.env\.(TEST_)?SUPABASE_/);
    }
  });
});

describe("supabase CLI arguments (live catalog checks)", () => {
  const url = `postgresql://postgres.${REF}:pw@aws-0-x.pooler.supabase.com:5432/postgres`;

  it("targets the database with --remote=<url>, pinned to CLI 3.5.0", () => {
    const args = supabaseQueryArgs(url, "q.sql", { readOnly: true });
    expect(args).toEqual([
      "db",
      "query",
      `--remote=${url}`,
      "--file",
      "q.sql",
      "--output-format",
      "json",
      "--read-only",
    ]);
    expect(SUPABASE_CLI_PACKAGE).toBe("supabase@3.5.0");
  });

  it("never produces a bare --remote, --linked, --db-url, --local or --project-ref", () => {
    for (const args of [
      supabaseQueryArgs(url, "q.sql"),
      supabaseQueryArgs(url, "q.sql", { readOnly: true }),
    ]) {
      expect(args).not.toContain("--remote");
      for (const flag of ["--linked", "--db-url", "--local", "--project-ref"])
        expect(args.some((a) => a.startsWith(flag))).toBe(false);
    }
    expect(() => supabaseQueryArgs(undefined, "q.sql")).toThrow(/bare --remote/);
    expect(() => supabaseQueryArgs("   ", "q.sql")).toThrow(/bare --remote/);
    expect(() => supabaseQueryArgs(`https://${REF}.supabase.co`, "q.sql")).toThrow(/postgresql/);
  });
});
