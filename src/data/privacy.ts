/**
 * Privacy notice for the public forms.
 *
 * APPROVED by the owner on 2026-12-16 (decisions-log, "Privacy notice v1.0"). Setting this to a
 * non-null value is what turns the public forms on (together with the runtime configuration checked
 * in src/lib/security/public-write.ts), so it must match what the website really does — including
 * the retention periods in src/lib/cms/retention.ts. Change the text only with owner approval, and
 * bump `version` when you do: that makes earlier consents invalid for new submissions.
 */

export interface PrivacyNotice {
  /** Changing the version makes earlier consents invalid for new submissions. */
  version: string;
  /** YYYY-MM-DD */
  effectiveDate: string;
  sections: readonly { heading: string; paragraphs: readonly string[] }[];
}

export const privacyNotice: PrivacyNotice | null = {
  version: "1.0",
  effectiveDate: "2026-12-16",
  sections: [
    {
      heading: "Who we are",
      paragraphs: [
        "This website is run by the ASHWAMEDH 2026 organising committee of Priyadarshini College of Engineering (PCE), Nagpur.",
        "This notice explains what we collect through the forms on this website and how we use it. Event registration uses external forms with their own terms and is not covered here.",
      ],
    },
    {
      heading: "Help Desk",
      paragraphs: [
        "We collect your name, an email address or phone number, the event your query is about (optional) and your message. We use them only to answer your query.",
      ],
    },
    {
      heading: "Feedback",
      paragraphs: [
        "We collect a rating, the event (optional) and an optional comment. We do not ask for your name or contact details. We use feedback to improve the festival.",
        "Only if you tick the separate, optional box, the organisers may show your comment and rating on this website, without any name, after reviewing it. You can ask for it to be removed at any time.",
      ],
    },
    {
      heading: "Lost & Found",
      paragraphs: [
        "When you report or claim an item, we collect what the item is, its category, where and when it was lost or found, a description, and your name and email address or phone number. We use them only to return items to their owners.",
        "Your name, contact details and exact description are never shown publicly. If the organisers list an item, the website shows only a short general description written by them, the category, an approximate area, the date and whether the item is open, claimed or returned. No photos are collected.",
      ],
    },
    {
      heading: "Certificate verification",
      paragraphs: [
        "We keep a record of each certificate we issue: the participant's name, the certificate type, the event, the issue date and a certificate ID.",
        "Anyone who enters a valid certificate ID on this website sees that name, certificate type, event and issue date, so the certificate can be checked. Nothing else is shown, and no contact details are collected. Revoked certificates show only that they were revoked.",
      ],
    },
    {
      heading: "Moderation and who can see your data",
      paragraphs: [
        "Every submission is reviewed by the organisers through a password-protected administrator account before anything is shown publicly. Nothing you submit is published automatically.",
        "Our service providers, Supabase (database) and Cloudflare (hosting and spam protection), process this data on our behalf. We do not sell your data or use it for advertising.",
      ],
    },
    {
      heading: "Spam protection and IP addresses",
      paragraphs: [
        "To stop automated spam, forms use Cloudflare Turnstile, which receives your IP address when you submit a form.",
        "To limit repeated submissions, our database stores a keyed hash of your IP address, never the raw address. We treat this hash as personal data. These records become eligible for deletion one hour after their time window ends.",
      ],
    },
    {
      heading: "How long we keep it",
      paragraphs: [
        "Help Desk queries are deleted within 90 days after the query is closed.",
        "Feedback, and Lost & Found reports and claims, are deleted within 30 days after the festival ends.",
        "Certificate records remain active for as long as certificate verification is offered on this website, so that certificates can still be checked.",
        "Deletions are carried out by the organisers using the website's retention tools.",
      ],
    },
    {
      heading: "Your choices",
      paragraphs: [
        "Submitting a form is voluntary. You give consent by ticking the checkbox on each form.",
        "To see, correct or delete your data, or to withdraw your consent, contact the organisers through the Help Desk on this website.",
      ],
    },
    {
      heading: "Changes to this notice",
      paragraphs: [
        "If this notice changes, we will update the version and date above, and the forms will ask for your consent to the new version.",
      ],
    },
  ],
};
