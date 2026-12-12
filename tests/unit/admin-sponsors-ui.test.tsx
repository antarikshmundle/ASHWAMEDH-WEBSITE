import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AdminSponsorCategoryView, AdminSponsorView } from "@/types/admin-sponsors";

/**
 * Admin Sponsors & Partners manager, rendered on the server: category controls and counts, the
 * OFF warnings, publish-without-logo blocking, the light-plate toggle and logo upload / replace.
 * Interactive flows (upload, confirm) are exercised manually (see the report's checklist).
 */

vi.mock("@/app/admin/sponsors/actions", () => ({
  createSponsorCategoryAction: vi.fn(),
  saveSponsorCategoryAction: vi.fn(),
  setSponsorCategoryEnabledAction: vi.fn(),
  deleteSponsorCategoryAction: vi.fn(),
  reorderSponsorCategoriesAction: vi.fn(),
  createSponsorAction: vi.fn(),
  saveSponsorAction: vi.fn(),
  deleteSponsorAction: vi.fn(),
  reorderSponsorsAction: vi.fn(),
  requestSponsorLogoUploadAction: vi.fn(),
  finalizeSponsorLogoUploadAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const html = (node: ReactNode) => renderToString(node).replace(/<!-- -->/g, "");
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const LOGO = `https://abcdefghijklmnop.supabase.co/storage/v1/object/public/ashwamedh-images/logos/${U(50)}.png`;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

const category = (over: Partial<AdminSponsorCategoryView> = {}): AdminSponsorCategoryView => ({
  id: U(1),
  version: "v1",
  name: "Title Sponsor",
  slug: "title-sponsor",
  description: "",
  displayStyle: "featured",
  enabled: true,
  sponsorCount: 0,
  publishedCount: 0,
  ...over,
});
const sponsor = (over: Partial<AdminSponsorView> = {}): AdminSponsorView => ({
  id: U(10),
  version: "s1",
  categoryId: U(1),
  name: "Acme Corp",
  websiteUrl: "",
  instagramUrl: "",
  facebookUrl: "",
  linkedinUrl: "",
  youtubeUrl: "",
  description: "",
  status: "draft",
  lightPlate: false,
  logoUrl: null,
  logoAlt: "",
  sourceKind: "owner-confirmed",
  sourceReference: "Sponsorship letter",
  sourceDate: "2026-12-01",
  ...over,
});

async function manager(categories: AdminSponsorCategoryView[], sponsors: AdminSponsorView[]) {
  const { SponsorsManager } = await import("@/components/admin/sponsors-manager");
  return html(
    <SponsorsManager
      categories={categories}
      sponsors={sponsors}
      maxBytes={5 * 1024 * 1024}
      types={TYPES}
    />,
  );
}

describe("admin Sponsors & Partners manager", () => {
  it("empty: asks for a category first; no sponsor form", async () => {
    const markup = await manager([], []);
    expect(markup).toContain("Categories (0)");
    expect(markup).toContain("No categories yet.");
    expect(markup).toContain("Add category");
    expect(markup).toContain("Add a category first; every sponsor belongs to one.");
    expect(markup).not.toContain("Add sponsor");
  });

  it("categories: counts, ON / OFF switch, display styles, delete guidance for non-empty ones", async () => {
    const markup = await manager(
      [
        category({ sponsorCount: 2, publishedCount: 1 }),
        category({ id: U(2), name: "Media Partner", enabled: false, displayStyle: "compact" }),
      ],
      [],
    );
    expect(markup).toContain("ON — shown on the homepage");
    expect(markup).toContain("OFF — not shown on the site");
    expect(markup).toContain("2 sponsors (1 published)");
    expect(markup).toMatch(/aria-pressed="true"[^>]*>Turn off/);
    expect(markup).toMatch(/aria-pressed="false"[^>]*>Turn on/);
    for (const style of ["featured", "large", "medium", "compact"])
      expect(markup).toContain(`value="${style}"`);
    expect(markup).toContain("Only an empty category can be deleted");
  });

  it("a published sponsor in an OFF category is flagged as not visible (row and category)", async () => {
    const markup = await manager(
      [category({ enabled: false, sponsorCount: 1, publishedCount: 1 })],
      [sponsor({ status: "published", logoUrl: LOGO })],
    );
    expect(markup).toContain(
      "Published, but not visible on the site: the category “Title Sponsor” is OFF.",
    );
    expect(markup).toContain("This category is OFF: its 1 published sponsor is not visible");
    expect(markup).toContain("Title Sponsor (OFF)");
  });

  it("without a logo, Published cannot be chosen; with one it can", async () => {
    const without = await manager([category({ sponsorCount: 1 })], [sponsor()]);
    expect(without).toMatch(
      /<option value="published" disabled="">Published — upload a logo first/,
    );
    expect(without).toContain("Publishing needs a logo: upload one first.");
    expect(without).toContain("No logo yet");
    expect(without).toContain("Upload logo");
    // the add form never offers publishing either
    expect(without.match(/value="published" disabled=""/g)!.length).toBe(2);

    const withLogo = await manager(
      [category({ sponsorCount: 1, publishedCount: 1 })],
      [sponsor({ status: "published", logoUrl: LOGO, logoAlt: "Acme" })],
    );
    expect(withLogo).toMatch(/<option value="published" selected="">Published — shown on the site/);
    expect(withLogo).toContain("Replace logo");
    expect(withLogo).toContain("Upload new logo");
    expect(withLogo).toContain('alt="Acme"');
    expect(withLogo).toMatch(/class="object-contain/);
  });

  it("light plate: a checkbox per sponsor; the preview uses the plate only when it is on", async () => {
    const markup = await manager(
      [category({ sponsorCount: 2 })],
      [
        sponsor({ lightPlate: true, logoUrl: LOGO }),
        sponsor({ id: U(11), name: "Beta Ltd", lightPlate: false, logoUrl: LOGO }),
      ],
    );
    const boxes = [...markup.matchAll(/<input[^>]*name="lightPlate"[^>]*>/g)].map((m) => m[0]);
    expect(boxes).toHaveLength(3); // add form + 2 rows
    expect(boxes.every((b) => b.includes('type="checkbox"'))).toBe(true);
    expect(boxes.filter((b) => /\schecked=""/.test(b))).toHaveLength(1);
    expect(markup.match(/bg-plate/g)).toHaveLength(1);
    expect(markup).toContain("Show the logo on a light plate");
  });

  it("logo upload accepts JPEG, PNG and WebP only (never SVG); links and status labels are present", async () => {
    const markup = await manager([category({ sponsorCount: 1 })], [sponsor()]);
    expect(markup).toContain('accept="image/jpeg,image/png,image/webp"');
    expect(markup).not.toContain("svg+xml");
    expect(markup).toContain("SVG is not accepted.");
    for (const label of [
      "Website (optional)",
      "Instagram (optional)",
      "Facebook (optional)",
      "LinkedIn (optional)",
      "YouTube (optional)",
    ])
      expect(markup).toContain(label);
    for (const value of ["draft", "published", "hidden"])
      expect(markup).toContain(`value="${value}"`);
    expect(markup).toContain("Move up");
    expect(markup).toContain("Delete");
  });
});

describe("dashboard", () => {
  it("links the Sponsors & Partners card", async () => {
    vi.doMock("@/lib/admin/auth", () => ({ requireAdmin: async () => ({ sub: "admin" }) }));
    vi.doMock("@/app/admin/actions", () => ({ logoutAction: vi.fn() }));
    vi.doMock("next/link", () => ({
      default: ({
        href,
        children,
        className,
      }: {
        href: string;
        children: ReactNode;
        className?: string;
      }) => (
        <a href={href} className={className}>
          {children}
        </a>
      ),
    }));
    const { default: Dashboard } = await import("@/app/admin/page");
    const markup = html(await Dashboard());
    expect(markup).toMatch(
      /<a href="\/admin\/sponsors"[^>]*><span[^>]*>Sponsors &amp; Partners<\/span>/,
    );
  });
});
