import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { MessageSquareOff, Star } from "lucide-react";
import { ComingSoonPanel } from "@/components/sections/coming-soon-panel";
import { FeedbackForm } from "@/components/sections/feedback-form";
import type { HelpDeskEventGroup } from "@/components/sections/help-desk-form";
import { PageHeader } from "@/components/sections/page-header";
import { eventInventory } from "@/data/events";
import { helpDeskLink } from "@/data/navigation";
import { privacyNotice } from "@/data/privacy";
import { verticals } from "@/data/verticals";
import { feedbackFormState, loadPublishedFeedback } from "@/lib/cms/feedback";
import { placeholders } from "@/lib/display";
import type { PublicFeedback } from "@/lib/feedback";

export const metadata: Metadata = {
  title: "Feedback",
  description: "Tell the ASHWAMEDH 2026 organisers how the festival or an event went for you.",
  alternates: { canonical: "/feedback" },
};

const DATE = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

/**
 * Feedback (Feature 6): what the form is for, the form — shown only while every security
 * prerequisite is met and the administrator accepts feedback — and, below it, feedback the
 * administrator has published (only entries whose authors allowed it). Never names or contact
 * details: none are collected. Rendered per request: the prerequisites are runtime settings.
 */
export default async function FeedbackPage() {
  await connection();
  const form = await feedbackFormState();
  let published: PublicFeedback[] = [];
  try {
    published = await loadPublishedFeedback();
  } catch (error) {
    console.error(`[cms] reading published feedback failed: ${(error as Error).message}`);
  }
  const eventGroups: HelpDeskEventGroup[] = verticals
    .map((v) => ({
      label: v.shortName,
      events: eventInventory
        .filter((e) => e.category === v.id)
        .map((e) => ({ slug: e.slug, name: e.name })),
    }))
    .filter((g) => g.events.length > 0);

  return (
    <>
      <PageHeader title="Feedback" />
      <div data-vertical="brand" className="container-site max-w-4xl pb-16 lg:pb-24">
        <section aria-labelledby="feedback-give">
          <h2 id="feedback-give" className="type-h3 text-fg">
            Share your feedback
          </h2>
          <p className="mt-3 type-body text-fg-secondary">
            Tell the organisers how ASHWAMEDH 2026 or one of its events went for you. Your feedback
            is private: it is read by the organising team and is shown on this website only if you
            allow it and the team has reviewed it. Questions or problems? Use the{" "}
            <Link
              href={helpDeskLink.href}
              className="text-fg underline underline-offset-4 hover:text-accent"
            >
              {helpDeskLink.label}
            </Link>
            .
          </p>
          <div className="mt-5">
            {form.open && privacyNotice ? (
              <div className="rounded-xl border border-line bg-surface p-5 sm:p-8">
                <FeedbackForm noticeVersion={privacyNotice.version} eventGroups={eventGroups} />
              </div>
            ) : (
              <ComingSoonPanel
                icon={
                  <MessageSquareOff
                    aria-hidden
                    strokeWidth={1.5}
                    className="size-5 text-fg-muted"
                  />
                }
              >
                {placeholders.feedbackClosed}
              </ComingSoonPanel>
            )}
          </div>
        </section>

        {published.length > 0 && (
          <section aria-labelledby="feedback-published" className="mt-12 lg:mt-16">
            <h2 id="feedback-published" className="type-h3 text-fg">
              What participants said
            </h2>
            <p className="mt-2 type-body-sm text-fg-muted">
              Shared with their authors&apos; permission, after review by the organisers.
            </p>
            <ul className="mt-5 grid gap-3 sm:grid-cols-2">
              {published.map((f, i) => (
                <li
                  key={i}
                  className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5"
                >
                  <p className="flex items-center gap-1" aria-label={`Rated ${f.rating} out of 5`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <Star
                        key={n}
                        aria-hidden
                        strokeWidth={1.75}
                        className={`size-4 ${n <= f.rating ? "fill-current text-accent" : "text-fg-muted"}`}
                      />
                    ))}
                  </p>
                  <blockquote className="type-body break-words whitespace-pre-wrap text-fg">
                    {f.comment}
                  </blockquote>
                  <p className="mt-auto type-meta text-fg-muted">
                    {f.eventName ?? "The festival"} · {DATE.format(new Date(f.publishedAt))}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}
