import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import { SiteFooter } from "@/components/layout/site-footer";
import { privacyNotice } from "@/data/privacy";
import { footerLegalLinks, footerQuickLinks } from "@/data/navigation";
import { placeholders } from "@/lib/display";

/** Phase 0 privacy: the draft is never published; /privacy and the footer link exist. */

const html = (node: React.ReactNode) => renderToString(node).replace(/<!-- -->/g, "");

describe("privacy notice (Phase 0)", () => {
  it("is not approved: privacyNotice is null", () => {
    expect(privacyNotice).toBeNull();
  });

  it("/privacy shows the placeholder, not the draft", () => {
    const out = html(<PrivacyPage />);
    expect(out).toContain(placeholders.privacy);
    expect(out).not.toContain("DRAFT");
    expect(out).not.toContain("password-protected");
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
