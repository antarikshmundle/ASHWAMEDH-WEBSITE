/** Shown while the Results admin data loads. No names, ranks or points. */
export default function AdminResultsLoading() {
  return (
    <div role="status" aria-live="polite">
      <h1 className="type-h2 text-fg">Results &amp; Trophies</h1>
      <p className="mt-4 type-body-sm text-fg-secondary">Loading results…</p>
    </div>
  );
}
