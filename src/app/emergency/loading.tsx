import { PageHeader } from "@/components/sections/page-header";

/**
 * Loading state of the Emergency Contacts page: the title and neutral card outlines. No names or
 * numbers — nothing that could be mistaken for a real contact.
 */
export default function EmergencyLoading() {
  return (
    <>
      <PageHeader title="Emergency Contacts" />
      <div className="container-site max-w-6xl pb-16 lg:pb-24">
        <p role="status" className="sr-only">
          Loading the emergency contacts…
        </p>
        <ul aria-hidden className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <li
              key={i}
              className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5"
            >
              <span className="h-3 w-1/3 rounded bg-surface-2" />
              <span className="h-5 w-2/3 rounded bg-surface-2" />
              <span className="h-6 w-1/2 rounded bg-surface-2" />
              <span className="h-12 w-full animate-pulse rounded-md bg-surface-2 motion-reduce:animate-none" />
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
