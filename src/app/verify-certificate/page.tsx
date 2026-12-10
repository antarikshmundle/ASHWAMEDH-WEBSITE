import type { Metadata } from "next";
import { headers } from "next/headers";
import { BadgeCheck, ShieldOff, ShieldX } from "lucide-react";
import { ComingSoonPanel } from "@/components/sections/coming-soon-panel";
import { PageHeader } from "@/components/sections/page-header";
import { CODE_INPUT_MAX, type VerificationResult } from "@/lib/certificates";
import { verificationAvailable, verifyCertificate } from "@/lib/cms/certificates";
import { placeholders } from "@/lib/display";

export const metadata: Metadata = {
  title: "Verify a certificate",
  description: "Check that an ASHWAMEDH 2026 certificate is genuine using its certificate ID.",
  alternates: { canonical: "/verify-certificate" },
  // Results contain a participant's name: keep any shared verification link out of search engines.
  robots: { index: false, follow: false },
};

const DATE = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "Asia/Kolkata" });
const formatDate = (iso: string) => DATE.format(new Date(`${iso}T00:00:00+05:30`));

/**
 * Certificate verification (Feature 7). A plain GET form (works without JavaScript and from a
 * printed / QR link). Shows only what confirms a certificate: name, type, event, issue date — or
 * that it was revoked. Unavailable (a notice, no form) until the database, the rate-limit secret,
 * an approved privacy notice and the administrator's switch are all in place.
 */
export default async function VerifyCertificatePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const raw = typeof params.code === "string" ? params.code : "";
  const available = await verificationAvailable();
  const result: VerificationResult | null =
    available && raw ? await verifyCertificate(raw, await headers()) : null;

  return (
    <>
      <PageHeader title="Verify a certificate" />
      <div data-vertical="brand" className="container-site max-w-3xl pb-16 lg:pb-24">
        {!available ? (
          <ComingSoonPanel
            icon={<ShieldOff aria-hidden strokeWidth={1.5} className="size-5 text-fg-muted" />}
          >
            {placeholders.certificatesUnavailable}
          </ComingSoonPanel>
        ) : (
          <>
            <p className="type-body text-fg-secondary">
              Enter the certificate ID printed on an ASHWAMEDH 2026 certificate. Verification shows
              only what is needed to confirm it: the name, the certificate, the event and the issue
              date.
            </p>
            <form
              method="get"
              action="/verify-certificate"
              className="mt-6 flex flex-col gap-3 rounded-xl border border-line bg-surface p-5 sm:flex-row sm:items-end sm:p-6"
            >
              <div className="flex-1">
                <label htmlFor="certificate-code" className="type-label text-fg-secondary">
                  Certificate ID
                </label>
                <input
                  id="certificate-code"
                  name="code"
                  required
                  defaultValue={raw.slice(0, CODE_INPUT_MAX)}
                  maxLength={CODE_INPUT_MAX}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  aria-describedby="certificate-code-hint"
                  className="mt-1.5 block h-11 w-full rounded-md border border-line-control bg-base px-3 type-body font-mono tracking-wide text-fg"
                />
                <span id="certificate-code-hint" className="mt-1 block type-meta text-fg-muted">
                  Format: ASH- followed by four groups of four letters or digits.
                </span>
              </div>
              <button
                type="submit"
                className="inline-flex h-11 items-center justify-center rounded-md bg-accent-strong px-6 type-button text-on-accent transition-colors hover:bg-accent"
              >
                Verify
              </button>
            </form>
            {result && <ResultPanel result={result} />}
          </>
        )}
      </div>
    </>
  );
}

function ResultPanel({ result }: { result: VerificationResult }) {
  const box = "mt-6 rounded-xl border px-5 py-6 sm:px-6";
  switch (result.kind) {
    case "valid":
      return (
        <section
          role="status"
          aria-labelledby="verify-result"
          className={`${box} border-accent bg-surface`}
        >
          <h2 id="verify-result" className="flex items-center gap-2 type-title text-fg">
            <BadgeCheck aria-hidden strokeWidth={1.75} className="size-5 text-accent" />
            This certificate is genuine.
          </h2>
          <dl className="mt-4 grid gap-x-6 gap-y-2 type-body sm:grid-cols-[auto_1fr]">
            <dt className="text-fg-muted">Certificate ID</dt>
            <dd className="font-mono text-fg">{result.code}</dd>
            <dt className="text-fg-muted">Awarded to</dt>
            <dd className="break-words text-fg">{result.name}</dd>
            <dt className="text-fg-muted">Certificate</dt>
            <dd className="text-fg">{result.type}</dd>
            {result.event && (
              <>
                <dt className="text-fg-muted">Event</dt>
                <dd className="text-fg">{result.event}</dd>
              </>
            )}
            <dt className="text-fg-muted">Issued on</dt>
            <dd className="text-fg">{formatDate(result.issueDate)}</dd>
          </dl>
        </section>
      );
    case "revoked":
      return (
        <section
          role="status"
          aria-labelledby="verify-result"
          className={`${box} border-line-control bg-surface-2`}
        >
          <h2 id="verify-result" className="flex items-center gap-2 type-title text-fg">
            <ShieldX aria-hidden strokeWidth={1.75} className="size-5 text-fg-muted" />
            This certificate has been revoked and is no longer valid.
          </h2>
          <p className="mt-2 type-body-sm text-fg-muted">
            Certificate ID <span className="font-mono">{result.code}</span>. Contact the organisers
            through the Help Desk if you have questions.
          </p>
        </section>
      );
    default:
      return (
        <p role="alert" className={`${box} border-line-control bg-surface-2 type-body text-fg`}>
          {MESSAGES[result.kind]}
        </p>
      );
  }
}

const MESSAGES: Record<Exclude<VerificationResult["kind"], "valid" | "revoked">, string> = {
  "not-found":
    "No issued certificate matches this ID. Check that it was typed exactly as printed and try again.",
  "invalid-format":
    "This is not a valid certificate ID. It starts with ASH- followed by four groups of four letters or digits.",
  "rate-limited": "Too many checks right now. Please wait a few minutes and try again.",
  unavailable: "Certificate verification is unavailable right now. Please try again later.",
};
