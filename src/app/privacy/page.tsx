import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { ComingSoonPanel } from "@/components/sections/coming-soon-panel";
import { PageHeader } from "@/components/sections/page-header";
import { privacyNotice } from "@/data/privacy";
import { placeholders } from "@/lib/display";

export const metadata: Metadata = {
  title: "Privacy",
  alternates: { canonical: "/privacy" },
};

/**
 * Privacy notice (Phase 0). Until the owner approves the legally reviewed text,
 * `privacyNotice` is null and this page only says the notice is being finalised — the draft in
 * docs/privacy/ is never published. Public forms stay disabled meanwhile.
 */
export default function PrivacyPage() {
  return (
    <>
      <PageHeader title="Privacy" />
      <div className="container-site max-w-3xl pb-16 lg:pb-24">
        {privacyNotice ? (
          <article className="flex flex-col gap-8">
            <p className="type-meta text-fg-muted">
              Version {privacyNotice.version} · effective {privacyNotice.effectiveDate}
            </p>
            {privacyNotice.sections.map((section) => (
              <section key={section.heading}>
                <h2 className="type-title text-fg">{section.heading}</h2>
                {section.paragraphs.map((p) => (
                  <p key={p} className="mt-2 type-body text-fg-secondary">
                    {p}
                  </p>
                ))}
              </section>
            ))}
          </article>
        ) : (
          <ComingSoonPanel
            icon={<ShieldCheck aria-hidden strokeWidth={1.5} className="size-5 text-fg-muted" />}
          >
            {placeholders.privacy}
          </ComingSoonPanel>
        )}
      </div>
    </>
  );
}
