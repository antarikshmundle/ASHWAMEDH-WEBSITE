import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EventDetail } from "@/components/sections/event-detail";
import { getEventBySlug } from "@/data/events";
import { departments } from "@/data/departments";
import { REGISTRATION_OPENING_SOON, placeholders } from "@/lib/display";
import {
  CONTACT_PRESIDENT_LABEL,
  DEFAULT_REGISTRATION_MODE,
  REGISTRATION_MODES,
  departmentIdOf,
  eventRegistrationCta,
  normalizeMobile,
  presidentLinks,
  type PublicRegistration,
} from "@/lib/registration";
import { validateEventModes, validatePresident } from "@/lib/cms/registration-form";

import { buildRegistration, fallbackRegistration } from "@/lib/cms/registration";

vi.mock("@/lib/admin/auth", () => ({ requireAdmin: async () => ({ sub: "admin" }) }));

/** Registration modes and the Department President directory (owner 2026-12-17). */

const html = (node: ReactNode) =>
  renderToString(node)
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'");
const zeroCode = getEventBySlug("zero-code")!; // Information Technology
const eventWithoutDepartment = (() => {
  for (const slug of ["cricket", "football", "kabaddi", "chess", "volleyball"]) {
    const e = getEventBySlug(slug);
    if (e && !e.department) return e;
  }
  throw new Error("no event without a department found");
})();
const president = {
  departmentName: "Information Technology",
  name: "Test President",
  phone: "+91 98765 43210",
  telHref: "tel:+919876543210",
  whatsappHref: "https://wa.me/919876543210",
};
const registration = (over: Partial<PublicRegistration> = {}): PublicRegistration => ({
  defaultMode: "contact_president",
  eventModes: {},
  presidents: {},
  ...over,
});

describe("phone numbers", () => {
  it("accepts Indian mobile numbers with common formatting; stores the 10 digits", () => {
    for (const input of [
      "9876543210",
      "98765 43210",
      "+91 98765-43210",
      "919876543210",
      "09876543210",
    ])
      expect(normalizeMobile(input)).toEqual({ ok: true, phone: "9876543210" });
  });

  it("rejects anything else — nothing is guessed", () => {
    for (const input of [
      "",
      "12345",
      "5876543210",
      "+44 7911 123456",
      "98765432101",
      "98765abc10",
      "tel:9876543210",
    ])
      expect(normalizeMobile(input).ok).toBe(false);
  });

  it("builds safe Call and WhatsApp links from the digits only", () => {
    expect(presidentLinks("9876543210")).toEqual({
      display: "+91 98765 43210",
      telHref: "tel:+919876543210",
      whatsappHref: "https://wa.me/919876543210",
    });
    expect(presidentLinks("javascript:alert(1)")).toBeNull();
    expect(presidentLinks(null)).toBeNull();
  });
});

describe("the event page CTA", () => {
  it("the default mode is contact_president", () => {
    expect(DEFAULT_REGISTRATION_MODE).toBe("contact_president");
    expect(fallbackRegistration().defaultMode).toBe("contact_president");
    expect(REGISTRATION_MODES).toEqual(["open", "opening_soon", "contact_president", "closed"]);
  });

  it("contact_president with a published president: the contact CTA", () => {
    const id = departmentIdOf(zeroCode.department)!;
    expect(id).toBe("information-technology");
    expect(
      eventRegistrationCta(zeroCode, registration({ presidents: { [id]: president } })),
    ).toEqual({ kind: "contact", label: CONTACT_PRESIDENT_LABEL, president });
  });

  it("contact_president without a published president: pending, never Opening Soon", () => {
    expect(eventRegistrationCta(zeroCode, registration())).toEqual({
      kind: "contact-pending",
      label: CONTACT_PRESIDENT_LABEL,
    });
  });

  it("events without a department fall back to their own registration status", () => {
    expect(eventWithoutDepartment.department).toBeNull();
    expect(eventRegistrationCta(eventWithoutDepartment, registration()).kind).not.toMatch(
      /contact/,
    );
  });

  it("per-event modes override the default; open uses the event's own status", () => {
    const r = registration({
      eventModes: { "zero-code": "closed" },
      presidents: { "information-technology": president },
    });
    expect(eventRegistrationCta(zeroCode, r)).toEqual({
      kind: "closed",
      label: "Registration Closed",
    });
    expect(
      eventRegistrationCta(zeroCode, registration({ eventModes: { "zero-code": "opening_soon" } })),
    ).toEqual({ kind: "opening-soon", label: REGISTRATION_OPENING_SOON });
    expect(eventRegistrationCta(zeroCode, registration({ defaultMode: "open" })).kind).toBe(
      zeroCode.status === "open"
        ? "open"
        : zeroCode.status === "closed"
          ? "closed"
          : "opening-soon",
    );
  });

  it("every department in the master list maps from its name", () => {
    for (const d of departments) expect(departmentIdOf(d.name)).toBe(d.id);
    expect(departmentIdOf(null)).toBeNull();
    expect(departmentIdOf("Unknown")).toBeNull();
  });
});

describe("public data", () => {
  it("only published presidents with a valid number; unknown modes dropped", () => {
    const built = buildRegistration(
      "bogus",
      [
        { event_slug: "zero-code", mode: "closed" },
        { event_slug: "x", mode: "nope" },
      ],
      [
        {
          department_id: "information-technology",
          president_name: "A",
          phone: "9876543210",
          is_published: true,
        },
        {
          department_id: "civil-engineering",
          president_name: "B",
          phone: "9876543210",
          is_published: false,
        },
        { department_id: "biotechnology", president_name: "C", phone: "12345", is_published: true },
        {
          department_id: "not-a-department",
          president_name: "D",
          phone: "9876543210",
          is_published: true,
        },
      ],
    );
    expect(built.defaultMode).toBe("contact_president");
    expect(built.eventModes).toEqual({ "zero-code": "closed" });
    expect(Object.keys(built.presidents)).toEqual(["information-technology"]);
    expect(built.presidents["information-technology"]).toEqual({
      departmentName: "Information Technology",
      name: "A",
      phone: "+91 98765 43210",
      telHref: "tel:+919876543210",
      whatsappHref: "https://wa.me/919876543210",
    });
  });
});

describe("admin validation", () => {
  it("a president needs a department, a name and an Indian mobile number; draft by default", () => {
    expect(
      validatePresident({
        departmentId: "civil-engineering",
        name: "  Test  Name ",
        phone: "+91 98765 43210",
      }),
    ).toEqual({
      ok: true,
      payload: {
        department_id: "civil-engineering",
        president_name: "Test Name",
        phone: "9876543210",
        is_published: false,
      },
    });
    const bad = validatePresident({ departmentId: "x", name: "", phone: "123", status: "maybe" });
    expect(bad.ok).toBe(false);
    if (!bad.ok)
      expect(Object.keys(bad.errors).sort()).toEqual(["departmentId", "name", "phone", "status"]);
  });

  it("per-event modes: live events only; 'default' removes the event's own mode", () => {
    expect(validateEventModes({ "zero-code": "closed", "blind-c": "default" })).toEqual({
      ok: true,
      payload: { upsert: [{ event_slug: "zero-code", mode: "closed" }], reset: ["blind-c"] },
    });
    expect(validateEventModes({ "not-an-event": "open" }).ok).toBe(false);
    expect(validateEventModes({ "zero-code": "maybe" }).ok).toBe(false);
  });
});

describe("event page rendering", () => {
  it("contact mode: a real button and a dialog with Call and WhatsApp — no Opening Soon", () => {
    const out = html(
      <EventDetail
        event={zeroCode}
        registration={{ kind: "contact", label: CONTACT_PRESIDENT_LABEL, president }}
      />,
    );
    expect(out).toContain(CONTACT_PRESIDENT_LABEL);
    expect(out).toContain('aria-haspopup="dialog"');
    expect(out).toContain("<dialog");
    expect(out).toContain('href="tel:+919876543210"');
    expect(out).toContain('href="https://wa.me/919876543210"');
    expect(out).toContain("Test President");
    expect(out).toContain("Information Technology");
    expect(out).not.toContain(REGISTRATION_OPENING_SOON);
  });

  it("contact mode without a president: the label as a status and the pending note", () => {
    const out = html(
      <EventDetail
        event={zeroCode}
        registration={{ kind: "contact-pending", label: CONTACT_PRESIDENT_LABEL }}
      />,
    );
    expect(out).toContain(CONTACT_PRESIDENT_LABEL);
    expect(out).toContain(placeholders.presidentContact);
    expect(out).not.toContain("<dialog");
    expect(out).not.toContain(REGISTRATION_OPENING_SOON);
  });
});

/* ---------- the migration on a real PostgreSQL ---------- */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const MIGRATION = "20261219120000_cms_registration.sql";
let db: PGlite;
async function fails(sql: string, params: unknown[] = []): Promise<string> {
  try {
    await db.query(sql, params);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

describe("migration", () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema storage;
      create table storage.buckets (id text primary key, name text not null, public boolean,
        file_size_limit bigint, allowed_mime_types text[]);`);
    const files = readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    expect(files).toContain(MIGRATION);
    for (const file of files) await db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
    await db.exec("insert into public.events_content (event_slug) values ('zero-code')");
  }, 60_000);
  afterAll(() => db?.close());

  it("one settings row, default contact_president; nothing else seeded", async () => {
    const settings = await db.query<{ default_mode: string }>(
      "select default_mode from public.registration_settings",
    );
    expect(settings.rows).toEqual([{ default_mode: "contact_president" }]);
    expect(await fails("insert into public.registration_settings (id) values (2)")).toMatch(
      /check/,
    );
    expect(await fails("update public.registration_settings set default_mode = 'maybe'")).toMatch(
      /check/,
    );
    const counts = await db.query<{ p: number; m: number }>(
      "select (select count(*)::int from public.department_presidents) p, (select count(*)::int from public.event_registration_modes) m",
    );
    expect(counts.rows).toEqual([{ p: 0, m: 0 }]);
  });

  it("presidents: known departments only, 10-digit Indian mobile, draft by default", async () => {
    expect(
      await fails(
        "insert into public.department_presidents (department_id, president_name, phone) values ('information-technology', 'Test', '9876543210')",
      ),
    ).toBe("");
    const row = await db.query<{ is_published: boolean }>(
      "select is_published from public.department_presidents where department_id = 'information-technology'",
    );
    expect(row.rows).toEqual([{ is_published: false }]);
    expect(
      await fails(
        "insert into public.department_presidents (department_id, president_name, phone) values ('nope', 'Test', '9876543210')",
      ),
    ).toMatch(/foreign key/);
    for (const phone of ["+919876543210", "12345", "5876543210", "98765 43210"])
      expect(
        await fails(
          "insert into public.department_presidents (department_id, president_name, phone) values ('civil-engineering', 'Test', $1)",
          [phone],
        ),
      ).toMatch(/check/);
    expect(
      await fails(
        "insert into public.department_presidents (department_id, president_name, phone) values ('civil-engineering', ' Padded ', '9876543210')",
      ),
    ).toMatch(/check/);
  });

  it("per-event modes: existing events and known modes only", async () => {
    expect(
      await fails(
        "insert into public.event_registration_modes (event_slug, mode) values ('zero-code', 'closed')",
      ),
    ).toBe("");
    expect(
      await fails(
        "insert into public.event_registration_modes (event_slug, mode) values ('unknown', 'closed')",
      ),
    ).toMatch(/foreign key/);
    expect(
      await fails(
        "update public.event_registration_modes set mode = 'maybe' where event_slug = 'zero-code'",
      ),
    ).toMatch(/check/);
  });
});
