import type { Metadata } from "next";
import Link from "next/link";
import { CertificatesManager } from "@/components/admin/certificates-manager";
import { CmsUnavailable } from "@/components/admin/cms-notices";
import { eventInventory } from "@/data/events";
import { verticals } from "@/data/verticals";
import { requireAdmin } from "@/lib/admin/auth";
import { toCertificateViews } from "@/lib/cms/certificate-view";
import {
  listCertificatesForAdmin,
  verificationPrerequisites,
  type AdminCertificates,
} from "@/lib/cms/certificates";
import { REQUIREMENT_LABELS } from "@/lib/cms/help-desk-view";

export const metadata: Metadata = { title: "Certificates" };

/**
 * Certificates: records of officially awarded certificates, each with a random certificate ID,
 * and the public verification switch. No certificate files are stored (no private storage).
 */
export default async function AdminCertificatesPage() {
  await requireAdmin();
  let data: AdminCertificates | null | undefined;
  try {
    data = await listCertificatesForAdmin();
  } catch (error) {
    console.error(`[cms] loading the certificates failed: ${(error as Error).message}`);
  }
  const missing = verificationPrerequisites().map((m) => REQUIREMENT_LABELS[m]);
  const events = verticals.flatMap((v) =>
    eventInventory
      .filter((e) => e.category === v.id)
      .map((e) => ({ value: e.slug, label: `${v.shortName} — ${e.name}` })),
  );
  return (
    <div>
      <Link
        href="/admin"
        className="inline-flex min-h-11 items-center type-meta text-fg-secondary hover:text-fg"
      >
        ← Dashboard
      </Link>
      <h1 className="mt-2 type-h2 text-fg">Certificates</h1>
      <p className="mt-2 type-body-sm text-fg-secondary">
        Records of certificates the organisers have officially awarded, so anyone can check a
        certificate&apos;s ID on /verify-certificate. Verification shows only the name, certificate
        type, event and issue date. No contact details are stored. Certificate files are not
        uploaded here — print each certificate&apos;s ID (and, if wanted, its verification link) on
        the certificate itself.
      </p>
      {data === undefined && <CmsUnavailable />}
      {data === null && (
        <p
          role="alert"
          className="mt-6 rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          Certificates are not set up in the database yet. Apply the certificates migration, then
          reload. Until then public verification stays unavailable.
        </p>
      )}
      {data && (
        <CertificatesManager
          settings={{ enabled: data.enabled, version: data.settingsVersion, missing }}
          certificates={toCertificateViews(data.certificates)}
          events={events}
        />
      )}
    </div>
  );
}
