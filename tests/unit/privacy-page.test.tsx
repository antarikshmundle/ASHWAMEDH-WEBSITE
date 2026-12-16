import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import { SiteFooter } from "@/components/layout/site-footer";
import { privacyNotice } from "@/data/privacy";
import { footerLegalLinks, footerQuickLinks } from "@/data/navigation";
import { placeholders } from "@/lib/display";

/** Privacy: the owner-approved notice v1.0 (2026-12-16) is published; /privacy and the footer link exist. */

const html = (node: React.ReactNode) => renderToString(node).replace(/<!-- -->/g, "");

describe("privacy notice", () => {
  it("is the approved v1.0 with the owner's retention periods", () => {
    expect(privacyNotice).not.toBeNull();
    expect(privacyNotice!.version).toBe("1.0");
    expect(privacyNotice!.effectiveDate).toBe("2026-12-16");
    const text = privacyNotice!.sections.flatMap((s) => [s.heading, ...s.paragraphs]).join(" ");
    expect(text).toContain(
      "Help Desk queries are deleted within 90 days after the query is closed.",
    );
    expect(text).toContain(
      "Feedback, and Lost & Found reports and claims, are deleted within 30 days after the festival ends.",
    );
    expect(text).toMatch(/Certificate records remain active/);
    for (const form of ["Help Desk", "Feedback", "Lost & Found", "Certificate verification"]) {
      expect(privacyNotice!.sections.map((s) => s.heading)).toContain(form);
    }
    // Never published with review markers or placeholders.
    expect(text).not.toMatch(/DRAFT|\[|owner to|TBA/);
  });

  it("/privacy shows the approved notice, not the placeholder", () => {
    const out = html(<PrivacyPage />);
    expect(out).not.toContain(placeholders.privacy);
    expect(out).not.toContain("DRAFT");
    expect(out).toContain("Version 1.0");
    expect(out).toContain("2026-12-16");
    expect(out).toContain("How long we keep it");
  });

  it("the footer links to /privacy outside the locked Quick Links", async () => {
    expect(footerLegalLinks).toEqual([{ label: "Privacy", href: "/privacy" }]);
    expect(footerQuickLinks.some((l) => l.href === "/privacy")).toBe(false);
    const out = html(await SiteFooter());
    expect(out).toContain('aria-label="Legal"');
    expect(out).toContain('href="/privacy"');
    // Repository mode: the Results leaderboard is not public, so no footer link (R2-6, fails safe).
    expect(out).not.toContain('href="/leaderboard"');
  });

  it("the review draft describes IP handling and manual deletion accurately (M3, M4)", () => {
    const draft = readFileSync("docs/privacy/privacy-notice-draft.md", "utf8").replace(/\s+/g, " ");
    expect(draft).not.toMatch(/deleted about one hour/i);
    expect(draft).not.toMatch(/one-way-hashed/i);
    expect(draft).not.toMatch(/We do not store raw IP addresses\./);
    expect(draft).toContain("eligible for deletion");
    expect(draft).toContain("manually runs the website's purge tool");
    expect(draft).toContain("Deletion is **not automatic**");
    expect(draft).toContain("keyed hash (HMAC)");
    expect(draft).toContain("pseudonymisation, not anonymisation");
    expect(draft).toMatch(/Cloudflare, our hosting provider, processes your IP address/);
    expect(draft).toContain("Turnstile");
  });

  it("the review draft states admin access accurately (no 'only the admin' claim)", () => {
    const draft = readFileSync("docs/privacy/privacy-notice-draft.md", "utf8").replace(/\s+/g, " ");
    expect(draft).toContain("DRAFT — FOR OWNER REVIEW");
    expect(draft).toContain(
      "Website ke administrator interface ka access ek password-protected administrator account tak restricted hai. Database aur hosting infrastructure ko authorised service operators bhi technically process kar sakte hain.",
    );
  });
});
