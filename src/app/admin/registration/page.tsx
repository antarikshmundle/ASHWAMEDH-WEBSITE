import type { Metadata } from "next";
import Link from "next/link";
import { CmsUnavailable, PublishingNotice } from "@/components/admin/cms-notices";
import { RegistrationManager } from "@/components/admin/registration-manager";
import { departments } from "@/data/departments";
import { getEventsByVertical } from "@/data/events";
import { getVertical } from "@/data/verticals";
import type { EventVertical } from "@/types/festival";
import { requireAdmin } from "@/lib/admin/auth";
import { loadRegistrationForAdmin, type AdminRegistration } from "@/lib/cms/registration";

export const metadata: Metadata = { title: "Registration" };

const EVENT_VERTICALS: readonly EventVertical[] = ["technomedh", "cultural", "sports"];

/**
 * Registration: the global registration mode, per-event modes and the Department President
 * directory shown by "Contact Dept. President to Register" (owner 2026-12-17).
 */
export default async function AdminRegistrationPage() {
  await requireAdmin();
  let data: AdminRegistration | null | undefined;
  try {
    data = await loadRegistrationForAdmin();
  } catch (error) {
    console.error(`[cms] loading the registration settings failed: ${(error as Error).message}`);
  }
  return (
    <div>
      <Link
        href="/admin"
        className="inline-flex min-h-11 items-center type-meta text-fg-secondary hover:text-fg"
      >
        ← Dashboard
      </Link>
      <h1 className="mt-2 type-h2 text-fg">Registration</h1>
      <p className="mt-2 type-body-sm text-fg-secondary">
        What the registration button on each event page does, and the department presidents shown by
        &ldquo;Contact Dept. President to Register&rdquo;.
      </p>
      <PublishingNotice />
      {data === undefined && <CmsUnavailable />}
      {data === null && (
        <p
          role="alert"
          className="mt-6 rounded-md border border-accent bg-surface-2 px-4 py-3 type-body-sm text-fg"
        >
          Registration settings are not set up in the database yet. Apply the registration
          migration, then reload. Until then every event page uses the default mode (Contact Dept.
          President to Register) without president details.
        </p>
      )}
      {data && (
        <RegistrationManager
          defaultMode={data.defaultMode}
          settingsVersion={data.settingsVersion}
          eventModes={data.eventModes}
          groups={EVENT_VERTICALS.map((id) => ({
            vertical: getVertical(id).name,
            events: getEventsByVertical(id).map((e) => ({
              slug: e.slug,
              name: e.name,
              department: e.department,
            })),
          }))}
          presidents={departments.map((d) => {
            const row = data.presidents.find((p) => p.department_id === d.id);
            return {
              departmentId: d.id,
              departmentName: d.name,
              name: row?.president_name ?? "",
              phone: row?.phone ?? "",
              published: row?.is_published === true,
              version: row?.updated_at ?? null,
            };
          })}
        />
      )}
    </div>
  );
}
