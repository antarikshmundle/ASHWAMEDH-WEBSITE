import { PageHeader } from "@/components/sections/page-header";

/**
 * Loading state of the Team page while the directory is read: the page title and neutral card
 * outlines in the directory's 4 : 5 frame. No names or faces — nothing that looks like a profile.
 */
export default function TeamLoading() {
  return (
    <>
      <PageHeader title="Team" />
      <div className="container-site max-w-5xl pb-16 lg:pb-24">
        <p role="status" className="sr-only">
          Loading the team…
        </p>
        <ul aria-hidden className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <li key={i} className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="aspect-[4/5] w-full animate-pulse bg-surface-2 motion-reduce:animate-none" />
              <div className="flex flex-col gap-2 px-5 py-4">
                <span className="h-4 w-2/3 rounded bg-surface-2" />
                <span className="h-3 w-1/2 rounded bg-surface-2" />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
