import type { Metadata } from "next";
import Link from "next/link";
import { CmsUnavailable, PublishingNotice } from "@/components/admin/cms-notices";
import { EmergencyManager } from "@/components/admin/emergency-manager";
import { requireAdmin } from "@/lib/admin/auth";
import { listEmergencyForAdmin, type AdminEmergency } from "@/lib/cms/emergency";

export const metadata: Metadata = { title: "Emergency Contacts" };

/**
 * Emergency Contacts: National Emergency Helplines and Festival Emergency Contacts — add, edit,
 * delete, enable / disable, order and the public section's visibility.
 */
export default async function AdminEmergencyContactsPage() {
  await requireAdmin();
  let data: AdminEmergency | null | undefined;
  try {
    data = await listEmergencyForAdmin();
  } catch (error) {
    console.error(`[cms] loading the emergency contacts failed: ${(error as Error).message}`);
  }
  return (
    <div>
      <Link
        href="/admin"
        className="inline-flex min-h-11 items-center type-meta text-fg-secondary hover:text-fg"
      >
        ← Dashboard
      </Link>
      <h1 className="mt-2 type-h2 text-fg">Emergency Contacts</h1>
      <p className="mt-2 type-body-sm text-fg-secondary">
        The public Emergency Contacts page: national emergency helplines and festival emergency
        contacts. Only numbers that are officially confirmed, each with its source. Only official
        desk or service numbers — no personal phone numbers unless officially authorized for this
        purpose.
      </p>
      <PublishingNotice />
      {data === undefined && <CmsUnavailable />}
      {data === null && (
        <p
          role="alert"
          className="mt-6 rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          Emergency contacts are not set up in the database yet. Apply the emergency contacts
          migration, then reload. Until then the public page shows the verified national helplines
          from the repository.
        </p>
      )}
      {data && (
        <EmergencyManager
          settings={{ visible: data.visible, version: data.visibilityVersion }}
          contacts={data.contacts.map((c) => ({
            id: c.id,
            version: c.updated_at,
            contactType: c.contact_type === "national" ? "national" : "festival",
            category: c.category,
            name: c.name,
            designation: c.designation ?? "",
            phone: c.phone,
            description: c.description ?? "",
            enabled: c.is_enabled,
            sourceKind: c.source_kind,
            sourceReference: c.source_reference,
            sourceDate: c.source_date,
          }))}
        />
      )}
    </div>
  );
}
