import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EmergencyContacts } from "@/components/sections/emergency-contacts";
import { verifiedNationalHelplines } from "@/data/emergency";
import { emergencyLink, footerQuickLinks } from "@/data/navigation";
import { validateEmergencyContact } from "@/lib/cms/emergency-form";
import { buildEmergency, fallbackEmergency, sourceUrlOf } from "@/lib/cms/emergency";
import {
  CATEGORIES,
  contactOrder,
  emergencyTelHref,
  isCategoryFor,
  normalizePhone,
} from "@/lib/emergency";

/** Emergency Contacts: validation, order, public loader, admin services / actions, pages. */

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TODAY = new Date("2026-12-09T06:00:00Z");
const SOURCE = {
  sourceKind: "owner-confirmed",
  sourceReference: "Organising committee notice",
  sourceDate: "2026-12-01",
};
const VALID = {
  contactType: "festival",
  category: "help-desk",
  name: "Help Desk",
  phone: "0712 222 2333",
  ...SOURCE,
};
const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");

describe("phone numbers and tel: links", () => {
  it("accepts short codes and full numbers, tidies spaces, guesses nothing", () => {
    expect(normalizePhone("112")).toEqual({ ok: true, phone: "112" });
    expect(normalizePhone("  +91   712 222-2333 ")).toEqual({
      ok: true,
      phone: "+91 712 222-2333",
    });
    expect(normalizePhone("(0712) 222 2333")).toEqual({ ok: true, phone: "(0712) 222 2333" });
    for (const bad of [
      "",
      "12",
      "+91 112",
      "call 112",
      "112 ext 4",
      "1234567890123456",
      "tel:112",
      "javascript:alert(1)",
      "112;",
      "١١٢",
      null,
      112,
    ])
      expect(normalizePhone(bad).ok).toBe(false);
  });

  it("builds tel: from the digits only (and a leading +); nothing for invalid values", () => {
    expect(emergencyTelHref("112")).toBe("tel:112");
    expect(emergencyTelHref("+91 712 222-2333")).toBe("tel:+917122222333");
    expect(emergencyTelHref("(0712) 222 2333")).toBe("tel:07122222333");
    expect(emergencyTelHref("javascript:alert(1)")).toBeNull();
    expect(emergencyTelHref("112\nhttps://x")).toBeNull();
    expect(emergencyTelHref("")).toBeNull();
    expect(emergencyTelHref(null)).toBeNull();
  });
});

describe("categorization", () => {
  it("festival and national categories are separate lists", () => {
    expect(CATEGORIES.festival.map((c) => c.label)).toEqual([
      "Organising Committee",
      "Security",
      "Medical / First Aid",
      "Help Desk",
      "Venue Emergency Contact",
      "Other",
    ]);
    expect(CATEGORIES.national.map((c) => c.label)).toEqual([
      "National Emergency Response",
      "Police",
      "Fire",
      "Ambulance",
      "Other verified helplines",
    ]);
    expect(isCategoryFor("festival", "help-desk")).toBe(true);
    expect(isCategoryFor("national", "help-desk")).toBe(false);
    expect(isCategoryFor("festival", "police")).toBe(false);
    expect(isCategoryFor("national", "other")).toBe(true);
  });
});

describe("validation", () => {
  it("a valid festival contact; disabled unless chosen; optional fields become null", () => {
    expect(validateEmergencyContact(VALID, TODAY)).toEqual({
      ok: true,
      payload: {
        contact_type: "festival",
        category: "help-desk",
        name: "Help Desk",
        designation: null,
        phone: "0712 222 2333",
        description: null,
        is_enabled: false,
        source_kind: "owner-confirmed",
        source_reference: "Organising committee notice",
        source_date: "2026-12-01",
      },
    });
    const enabled = validateEmergencyContact(
      { ...VALID, enabled: "enabled", designation: " Coordinator ", description: "Main gate." },
      TODAY,
    );
    expect(enabled).toMatchObject({
      ok: true,
      payload: { is_enabled: true, designation: "Coordinator", description: "Main gate." },
    });
  });

  it("a national helpline needs a national category and may cite an official website", () => {
    expect(
      validateEmergencyContact(
        { ...VALID, contactType: "national", category: "police", sourceKind: "official-website" },
        TODAY,
      ),
    ).toMatchObject({ ok: true, payload: { contact_type: "national", category: "police" } });
    expect(validateEmergencyContact({ ...VALID, contactType: "national" }, TODAY)).toMatchObject({
      ok: false,
      errors: { category: expect.stringContaining("national") },
    });
  });

  it("every rule: type, category, name, phone, lengths, source and its date", () => {
    const result = validateEmergencyContact(
      {
        contactType: "state",
        category: "x",
        name: " ",
        designation: "d".repeat(121),
        phone: "call us",
        description: "d".repeat(301),
        enabled: "maybe",
        sourceKind: "rumour",
        sourceReference: "",
        sourceDate: "2026-12-12",
      },
      TODAY,
    );
    expect(result.ok).toBe(false);
    expect(Object.keys(!result.ok ? result.errors : {}).sort()).toEqual(
      [
        "contactType",
        "name",
        "designation",
        "phone",
        "description",
        "enabled",
        "sourceKind",
        "sourceReference",
        "sourceDate",
      ].sort(),
    );
    expect(validateEmergencyContact({ ...VALID, sourceDate: "soon" }, TODAY)).toMatchObject({
      ok: false,
      errors: { sourceDate: expect.any(String) },
    });
  });
});

const row = (n: number, over: Record<string, unknown> = {}) => ({
  id: U(n),
  contact_type: "festival",
  category: "help-desk",
  name: `Contact ${n}`,
  designation: null,
  phone: `0712 222 ${String(n).padStart(4, "0")}`,
  description: null,
  sort_order: n,
  is_enabled: true,
  source_reference: "Organising committee notice",
  ...over,
});

describe("order and the public view", () => {
  it("national before festival; categories in their fixed order; then the admin's order", () => {
    const ordered = contactOrder([
      { contactType: "festival", category: "other", sortOrder: 0 },
      { contactType: "festival", category: "organising-committee", sortOrder: 9 },
      { contactType: "national", category: "ambulance", sortOrder: 1 },
      { contactType: "national", category: "emergency-response", sortOrder: 7 },
      { contactType: "national", category: "ambulance", sortOrder: 0 },
    ]);
    expect(ordered.map((c) => `${c.contactType}:${c.category}:${c.sortOrder}`)).toEqual([
      "national:emergency-response:7",
      "national:ambulance:0",
      "national:ambulance:1",
      "festival:organising-committee:9",
      "festival:other:0",
    ]);
  });

  it("disabled, mis-categorised or unsafe contacts are dropped; groups follow the order", () => {
    const view = buildEmergency([
      row(1),
      row(2, { is_enabled: false }),
      row(3, { category: "security" }),
      row(4, { contact_type: "national", category: "help-desk" }),
      row(5, { phone: "javascript:alert(1)" }),
      row(6, { contact_type: "national", category: "police", phone: "100" }),
      row(7, { contact_type: "other" }),
    ]);
    expect(view.fallback).toBe(false);
    expect(view.national.map((g) => [g.label, g.contacts.map((c) => c.id)])).toEqual([
      ["Police", [U(6)]],
    ]);
    expect(view.festival.map((g) => [g.label, g.contacts.map((c) => c.id)])).toEqual([
      ["Security", [U(3)]],
      ["Help Desk", [U(1)]],
    ]);
    expect(view.national[0]!.contacts[0]!.telHref).toBe("tel:100");
  });

  it("source links: only https addresses", () => {
    expect(sourceUrlOf('NCDC: "112" — https://ncdc.mohfw.gov.in/uploads/pdf/extreme4.pdf')).toBe(
      "https://ncdc.mohfw.gov.in/uploads/pdf/extreme4.pdf",
    );
    expect(sourceUrlOf("See (https://nhm.gov.in/index1.php?lang=1&level=2).")).toBe(
      "https://nhm.gov.in/index1.php?lang=1&level=2",
    );
    expect(sourceUrlOf("http://example.org")).toBeNull();
    expect(sourceUrlOf("javascript:alert(1)")).toBeNull();
    expect(sourceUrlOf("Confirmed by the organising committee")).toBeNull();
  });

  it("the fallback is exactly the verified national list, with sources; no festival contacts", () => {
    const view = fallbackEmergency();
    expect(view.fallback).toBe(true);
    expect(view.festival).toEqual([]);
    const contacts = view.national.flatMap((g) => g.contacts);
    expect(contacts.map((c) => c.phone)).toEqual(verifiedNationalHelplines.map((h) => h.phone));
    expect(contacts.every((c) => c.sourceUrl?.startsWith("https://"))).toBe(true);
    expect(view.national.map((g) => g.label)).toEqual([
      "National Emergency Response",
      "Police",
      "Fire",
      "Ambulance",
    ]);
  });
});

/* ---------- database (mocked) ---------- */

class Redirect extends Error {}
let signedIn = true;
vi.mock("@/lib/admin/auth", () => ({
  requireAdmin: async () => {
    if (!signedIn) throw new Redirect("/admin/login");
    return { sub: "admin" };
  },
}));
const updateTag = vi.fn();
vi.mock("next/cache", () => ({ updateTag: (t: string) => updateTag(t) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

type Reply = { data: unknown; error: { message: string; code?: string } | null };
interface Call {
  table: string;
  op: string;
  select?: string;
  payload?: unknown;
  filters: [string, string, unknown][];
  tags?: string[];
}
const calls: Call[] = [];
let respond: (call: Call) => Reply;
const query = (table: string, tags?: string[]) => {
  const call: Call = { table, op: "select", filters: [], tags };
  const b = {
    select: (s?: string) => ((call.select = s), b),
    insert: (p: unknown) => ((call.op = "insert"), (call.payload = p), b),
    update: (p: unknown) => ((call.op = "update"), (call.payload = p), b),
    delete: () => ((call.op = "delete"), b),
    eq: (c: string, v: unknown) => (call.filters.push(["eq", c, v]), b),
    order: () => b,
    limit: () => b,
    maybeSingle: () => b,
    then: (resolve: (r: Reply) => unknown) => {
      calls.push(call);
      return Promise.resolve(respond(call)).then(resolve);
    },
  };
  return b;
};
const rpc = vi.fn<(fn: string, args: Record<string, unknown>) => Promise<Reply>>();
const client = {
  from: (t: string) => query(t),
  rpc: (fn: string, args: Record<string, unknown>) => rpc(fn, args),
};
vi.mock("@/lib/cms/server", () => ({
  cmsAdminClient: () => ({
    client,
    credentials: { url: "https://x.supabase.co", serviceRoleKey: "k" },
  }),
  cmsPublicReadClient: (tags: string[]) => ({
    client: { ...client, from: (t: string) => query(t, tags) },
    credentials: { url: "https://x.supabase.co", serviceRoleKey: "k" },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  calls.length = 0;
  signedIn = true;
  respond = () => ({ data: [], error: null });
  rpc.mockResolvedValue({ data: null, error: null });
});

const loader = async () => {
  vi.resetModules();
  vi.stubEnv("CMS_CONTENT_SOURCE", "database");
  return (await import("@/lib/cms/emergency")).loadEmergencyContacts;
};

describe("public loader", () => {
  it("repository mode: the verified national helplines, no database", async () => {
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "repository");
    const { loadEmergencyContacts } = await import("@/lib/cms/emergency");
    const view = await loadEmergencyContacts();
    expect(view?.fallback).toBe(true);
    expect(view?.national.flatMap((g) => g.contacts)).toHaveLength(5);
    expect(calls).toEqual([]);
  });

  it("enabled contacts only, through cms:emergency; no source dates or kinds read", async () => {
    respond = (call) =>
      call.table === "emergency_settings"
        ? { data: { is_visible: true }, error: null }
        : { data: [row(1), row(2, { is_enabled: false })], error: null };
    const view = await (await loader())();
    expect(view!.festival.flatMap((g) => g.contacts.map((c) => c.id))).toEqual([U(1)]);
    const contacts = calls.find((c) => c.table === "emergency_contacts")!;
    expect(contacts.filters).toEqual([["eq", "is_enabled", true]]);
    expect(contacts.tags).toEqual(["cms:emergency"]);
    expect(contacts.select).not.toMatch(/source_kind|source_date|updated_at/);
  });

  it("hidden section: null, and the contacts are not even read", async () => {
    respond = (call) =>
      call.table === "emergency_settings"
        ? { data: { is_visible: false }, error: null }
        : { data: [row(1)], error: null };
    expect(await (await loader())()).toBeNull();
    expect(calls.map((c) => c.table)).toEqual(["emergency_settings"]);
  });

  it("before the migration: the fallback; other errors are thrown", async () => {
    respond = () => ({ data: null, error: { message: "missing", code: "PGRST205" } });
    expect((await (await loader())())?.fallback).toBe(true);
    respond = () => ({ data: null, error: { message: "missing", code: "42P01" } });
    expect((await (await loader())())?.fallback).toBe(true);
    respond = () => ({ data: null, error: { message: "down", code: "57P01" } });
    await expect((await loader())()).rejects.toThrow(/emergency settings failed/);
  });
});

describe("admin services and actions", () => {
  it("every action and service needs the admin session; nothing is read or written without it", async () => {
    signedIn = false;
    const a = await import("@/app/admin/emergency-contacts/actions");
    for (const run of [
      () => a.createEmergencyContactAction(VALID),
      () => a.saveEmergencyContactAction(U(1), "v", VALID),
      () => a.setEmergencyContactEnabledAction(U(1), "v", true),
      () => a.deleteEmergencyContactAction(U(1), "v"),
      () => a.reorderEmergencyContactsAction("festival", [U(1)]),
      () => a.setEmergencyVisibleAction(false, "v"),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    const svc = await import("@/lib/cms/emergency");
    for (const run of [
      () => svc.listEmergencyForAdmin(),
      () => svc.createEmergencyContact(VALID),
      () => svc.saveEmergencyContact(U(1), "v", VALID),
      () => svc.setEmergencyContactEnabled(U(1), "v", true),
      () => svc.deleteEmergencyContact(U(1), "v"),
      () => svc.reorderEmergencyContacts("festival", [U(1)]),
      () => svc.setEmergencyVisible(true, "v"),
    ])
      await expect(run()).rejects.toBeInstanceOf(Redirect);
    expect(calls).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
    expect(updateTag).not.toHaveBeenCalled();
  });

  it("create: validated on the server, appended to its type, cache refreshed", async () => {
    const svc = await import("@/lib/cms/emergency");
    expect(await svc.createEmergencyContact({ ...VALID, phone: "call us" })).toMatchObject({
      ok: false,
      reason: "invalid",
      errors: { phone: expect.any(String) },
    });
    expect(calls).toEqual([]);
    respond = (call) =>
      call.op === "select"
        ? { data: [{ sort_order: 3 }], error: null }
        : { data: null, error: null };
    expect(await svc.createEmergencyContact(VALID)).toEqual({ ok: true });
    expect(calls[0]!.filters).toEqual([["eq", "contact_type", "festival"]]);
    expect(calls[1]).toMatchObject({
      table: "emergency_contacts",
      op: "insert",
      payload: { contact_type: "festival", is_enabled: false, sort_order: 4 },
    });
    expect(updateTag).toHaveBeenCalledWith("cms:emergency");
  });

  it("save, enable / disable and delete are version-checked; a stale version is a conflict", async () => {
    const svc = await import("@/lib/cms/emergency");
    respond = () => ({ data: [{ id: U(1) }], error: null });
    expect(await svc.saveEmergencyContact(U(1), "v1", VALID)).toEqual({ ok: true });
    expect(await svc.setEmergencyContactEnabled(U(1), "v2", false)).toEqual({ ok: true });
    expect(await svc.deleteEmergencyContact(U(1), "v3")).toEqual({ ok: true });
    expect(calls.map((c) => [c.op, c.filters])).toEqual([
      [
        "update",
        [
          ["eq", "id", U(1)],
          ["eq", "updated_at", "v1"],
        ],
      ],
      [
        "update",
        [
          ["eq", "id", U(1)],
          ["eq", "updated_at", "v2"],
        ],
      ],
      [
        "delete",
        [
          ["eq", "id", U(1)],
          ["eq", "updated_at", "v3"],
        ],
      ],
    ]);
    expect(calls[1]!.payload).toEqual({ is_enabled: false });
    expect(updateTag).toHaveBeenCalledTimes(3);
    respond = () => ({ data: [], error: null });
    expect(await svc.deleteEmergencyContact(U(1), "old")).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(await svc.setEmergencyVisible(false, "old")).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(updateTag).toHaveBeenCalledTimes(3);
  });

  it("reorder: one type at once through the RPC; a stale list is a conflict", async () => {
    const svc = await import("@/lib/cms/emergency");
    expect(await svc.reorderEmergencyContacts("national", [U(2), U(1)])).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("cms_reorder_emergency_contacts", {
      p_type: "national",
      p_ids: [U(2), U(1)],
    });
    rpc.mockResolvedValue({ data: null, error: { message: "cms_invalid_order" } });
    expect(await svc.reorderEmergencyContacts("national", [U(1)])).toMatchObject({
      ok: false,
      reason: "conflict",
    });
    expect(await svc.reorderEmergencyContacts("state", [U(1)])).toMatchObject({ ok: false });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("actions reject malformed input before reaching the service", async () => {
    const a = await import("@/app/admin/emergency-contacts/actions");
    expect(await a.setEmergencyContactEnabledAction(U(1), "v", "yes")).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(await a.setEmergencyVisibleAction("no", "v")).toMatchObject({ ok: false });
    expect(await a.reorderEmergencyContactsAction("festival", "x")).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });

  it("list for the admin: every contact, the visibility and its version; null before the migration", async () => {
    const svc = await import("@/lib/cms/emergency");
    respond = (call) =>
      call.table === "emergency_settings"
        ? { data: { is_visible: false, updated_at: "s1" }, error: null }
        : { data: [row(1), row(2, { is_enabled: false })], error: null };
    expect(await svc.listEmergencyForAdmin()).toMatchObject({
      contacts: [{ id: U(1) }, { id: U(2), is_enabled: false }],
      visible: false,
      visibilityVersion: "s1",
    });
    respond = () => ({ data: null, error: { message: "missing", code: "PGRST205" } });
    expect(await svc.listEmergencyForAdmin()).toBeNull();
  });
});

/* ---------- public page ---------- */

describe("public page", () => {
  const view = buildEmergency([
    row(1, { designation: "Festival office", description: "Main gate desk." }),
    row(6, { contact_type: "national", category: "emergency-response", phone: "112" }),
  ]);

  it("national helplines first, clearly labelled; Call Now with safe tel: links", () => {
    const markup = html(<EmergencyContacts contacts={view} />);
    const national = markup.indexOf("National Emergency Helplines");
    const festival = markup.indexOf("Festival Emergency Contacts");
    expect(national).toBeGreaterThan(-1);
    expect(festival).toBeGreaterThan(national);
    expect(markup).toContain('href="tel:112"');
    expect(markup).toContain('href="tel:07122220001"');
    expect(markup.match(/Call Now/g)).toHaveLength(2);
    expect(markup).toContain("National helpline");
    expect(markup).toContain("Festival office");
    expect(markup).toContain("Main gate desk.");
    expect(markup).not.toMatch(/mailto:|@/);
  });

  it("no festival contacts: the placeholder, never a fake contact", () => {
    const markup = html(<EmergencyContacts contacts={fallbackEmergency()} />);
    expect(markup).toContain("Festival emergency contacts will be announced.");
    expect(markup.match(/Call Now/g)).toHaveLength(5);
    expect(markup).toContain('href="https://ncdc.mohfw.gov.in/uploads/pdf/extreme4.pdf"');
  });

  it("the page: hidden = notice only; error = verified national list with a notice", async () => {
    respond = (call) =>
      call.table === "emergency_settings"
        ? { data: { is_visible: false }, error: null }
        : { data: [row(1)], error: null };
    await loader();
    let page = html(await (await import("@/app/emergency/page")).default());
    expect(page).toContain("Emergency contacts will be published here.");
    expect(page).not.toContain("tel:");

    respond = () => ({ data: null, error: { message: "down", code: "57P01" } });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await loader();
    page = html(await (await import("@/app/emergency/page")).default());
    expect(error).toHaveBeenCalled();
    expect(page).toContain("could not be loaded right now");
    expect(page).toContain('href="tel:112"');
    expect(page).not.toContain("Contact 1");

    respond = (call) =>
      call.table === "emergency_settings"
        ? { data: { is_visible: true }, error: null }
        : { data: [row(1)], error: null };
    await loader();
    page = html(await (await import("@/app/emergency/page")).default());
    expect(page).toContain("Contact 1");
    expect(page).not.toContain("could not be loaded");
  });

  it("the loading state shows no names or numbers", async () => {
    const loading = html((await import("@/app/emergency/loading")).default());
    expect(loading).toContain("Loading the emergency contacts");
    expect(loading).not.toMatch(/tel:|Call Now|112/);
  });

  it("reachable from the Contact page; Quick Links unchanged", async () => {
    expect(emergencyLink).toEqual({ label: "Emergency Contacts", href: "/emergency" });
    expect(footerQuickLinks.some((l) => l.href === "/emergency")).toBe(false);
    vi.resetModules();
    vi.stubEnv("CMS_CONTENT_SOURCE", "repository");
    const page = html(await (await import("@/app/contact/page")).default());
    expect(page).toContain('href="/emergency"');
  });
});

/* ---------- admin manager ---------- */

describe("admin manager", () => {
  const item = (n: number, over: object = {}) => ({
    id: U(n),
    version: `v${n}`,
    contactType: "festival" as const,
    category: "help-desk",
    name: `Contact ${n}`,
    designation: "",
    phone: "0712 222 2333",
    description: "",
    enabled: false,
    ...SOURCE,
    ...over,
  });

  it("visibility switch, add form, national then festival; moves only within a category", async () => {
    const { EmergencyManager } = await import("@/components/admin/emergency-manager");
    const markup = html(
      <EmergencyManager
        settings={{ visible: true, version: "s1" }}
        contacts={[
          item(1, { contactType: "national", category: "police", enabled: true }),
          item(2),
          item(3, { category: "other" }),
        ]}
      />,
    );
    expect(markup).toContain("Hide the section");
    expect(markup).toContain("Add contact");
    expect(markup.indexOf("National Emergency Helplines (1)")).toBeLessThan(
      markup.indexOf("Festival Emergency Contacts (2)"),
    );
    expect(markup).toContain("Enabled — shown");
    expect(markup).toContain("Disabled — not shown");
    expect(markup).toMatch(/>Disable<span/);
    expect(markup).toMatch(/>Enable<span/);
    // Help Desk and Other are different categories: neither can move past the other.
    const moves = [...markup.matchAll(/<button([^>]*)>Move (up|down)/g)];
    expect(moves.every((m) => m[1]!.includes("disabled"))).toBe(true);
    expect(markup).toContain("Official government / institution website");
  });

  it("a missing settings row disables the switch", async () => {
    const { EmergencyManager } = await import("@/components/admin/emergency-manager");
    const markup = html(
      <EmergencyManager settings={{ visible: true, version: null }} contacts={[]} />,
    );
    expect(markup).toContain("visibility setting is missing");
    expect(markup).not.toContain("Hide the section");
    expect(markup.match(/None yet\./g)).toHaveLength(2);
  });
});
