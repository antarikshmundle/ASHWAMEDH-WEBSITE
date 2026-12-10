"use client";

import {
  createSponsorCategoryAction,
  deleteSponsorCategoryAction,
  reorderSponsorCategoriesAction,
  saveSponsorCategoryAction,
  setSponsorCategoryEnabledAction,
} from "@/app/admin/sponsors/actions";
import { DISPLAY_STYLES, DISPLAY_STYLE_LABELS, SPONSOR_LIMITS, slugFromName } from "@/lib/sponsors";
import type { AdminSponsorCategoryView } from "@/types/admin-sponsors";
import {
  ResultMessage,
  RowControls,
  formObject,
  moved,
  primaryButton,
  secondaryButton,
  useCollectionAction,
} from "./collection-ui";
import { Section, SelectField, TextField } from "./fields";

/**
 * Sponsor categories: created by the admin (none are built in), each with a name, a slug, an
 * optional description, a display style (visual prominence on the homepage) and an ON / OFF
 * switch. New categories start OFF. Only an empty category can be deleted.
 */

const STYLE_OPTIONS = DISPLAY_STYLES.map((value) => ({
  value,
  label: DISPLAY_STYLE_LABELS[value],
}));

/** An empty slug is filled from the name (the server validates it either way). */
function withSlug(form: HTMLFormElement) {
  const values = formObject(form);
  if (!String(values.slug ?? "").trim()) values.slug = slugFromName(String(values.name ?? ""));
  return values;
}

function CategoryFields({
  idPrefix,
  values,
  errors,
}: {
  idPrefix: string;
  values: { name: string; slug: string; description: string; displayStyle: string };
  errors: Record<string, string>;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField
        id={`${idPrefix}-name`}
        name="name"
        label="Category name"
        maxLength={SPONSOR_LIMITS.categoryName}
        hint="Shown as the heading on the homepage, e.g. as named by the organisers."
        defaultValue={values.name}
        error={errors.name}
      />
      <TextField
        id={`${idPrefix}-slug`}
        name="slug"
        label="Slug"
        maxLength={SPONSOR_LIMITS.categorySlug}
        hint="Lowercase letters, numbers and hyphens. Left empty, it is made from the name."
        defaultValue={values.slug}
        error={errors.slug}
      />
      <SelectField
        id={`${idPrefix}-style`}
        name="displayStyle"
        label="Display style"
        options={STYLE_OPTIONS}
        defaultValue={values.displayStyle}
        error={errors.displayStyle}
      />
      <TextField
        id={`${idPrefix}-description`}
        name="description"
        label="Description (optional)"
        maxLength={SPONSOR_LIMITS.categoryDescription}
        hint="A short line under the heading. Leave empty unless officially worded."
        defaultValue={values.description}
        error={errors.description}
      />
    </div>
  );
}

function AddCategory() {
  const { pending, result, run, errors } = useCollectionAction();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        run(
          () => createSponsorCategoryAction(withSlug(form)),
          () => form.reset(),
        );
      }}
      className="flex flex-col gap-4"
      noValidate
    >
      <CategoryFields
        idPrefix="new-category"
        values={{ name: "", slug: "", description: "", displayStyle: "medium" }}
        errors={errors}
      />
      <div className="flex flex-wrap items-center gap-4" aria-live="polite">
        <button type="submit" disabled={pending} className={primaryButton}>
          {pending ? "Adding…" : "Add category"}
        </button>
        <ResultMessage result={result} success="Category added. It is OFF until you turn it on." />
      </div>
    </form>
  );
}

function CategoryRow({
  category,
  index,
  order,
}: {
  category: AdminSponsorCategoryView;
  index: number;
  order: string[];
}) {
  const { pending, result, run, errors } = useCollectionAction();
  const label = `category ${category.name}`;
  const hiddenPublished = !category.enabled && category.publishedCount > 0;
  return (
    <li className="rounded-lg border border-line-subtle p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="type-body text-fg">
            {index + 1}. {category.name}
          </p>
          <p className="type-meta text-fg-muted">
            {category.enabled ? "ON — shown on the homepage" : "OFF — not shown on the site"} ·{" "}
            {category.sponsorCount} {category.sponsorCount === 1 ? "sponsor" : "sponsors"} (
            {category.publishedCount} published)
          </p>
        </div>
        <button
          type="button"
          disabled={pending}
          aria-pressed={category.enabled}
          onClick={() =>
            run(() =>
              setSponsorCategoryEnabledAction(category.id, category.version, !category.enabled),
            )
          }
          className={secondaryButton}
        >
          {category.enabled ? "Turn off" : "Turn on"}
          <span className="sr-only">: {label}</span>
        </button>
      </div>
      {hiddenPublished && (
        <p
          role="note"
          className="mt-3 rounded-md border border-accent bg-surface-2 px-3 py-2 type-body-sm text-fg"
        >
          This category is OFF: its {category.publishedCount} published{" "}
          {category.publishedCount === 1 ? "sponsor is" : "sponsors are"} not visible on the site.
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          run(() => saveSponsorCategoryAction(category.id, category.version, withSlug(form)));
        }}
        className="mt-3 flex flex-col gap-4"
        noValidate
      >
        <CategoryFields idPrefix={`c-${category.id}`} values={category} errors={errors} />
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button type="submit" disabled={pending} className={primaryButton}>
            Save<span className="sr-only">: {label}</span>
          </button>
          <ResultMessage result={result} success="Saved." />
        </div>
      </form>
      <div className="mt-3">
        <RowControls
          label={label}
          index={index}
          count={order.length}
          disabled={pending}
          onMove={(by) => run(() => reorderSponsorCategoriesAction(moved(order, index, by)))}
          onDelete={() => {
            if (category.sponsorCount > 0) {
              window.alert(
                `“${category.name}” still has sponsors. Move them to another category or delete them first.`,
              );
              return;
            }
            if (window.confirm(`Delete the empty category “${category.name}”?`))
              run(() => deleteSponsorCategoryAction(category.id, category.version));
          }}
        />
        {category.sponsorCount > 0 && (
          <p className="mt-2 type-meta text-fg-muted">
            Only an empty category can be deleted: move or delete its sponsors first.
          </p>
        )}
      </div>
    </li>
  );
}

export function SponsorCategoryManager({ categories }: { categories: AdminSponsorCategoryView[] }) {
  const order = categories.map((c) => c.id);
  return (
    <section aria-labelledby="categories-title" className="mt-10">
      <h2 id="categories-title" className="type-title text-fg">
        Categories ({categories.length})
      </h2>
      <p className="mt-1 type-body-sm text-fg-muted">
        The homepage shows ON categories in this order, each with its published sponsors. A category
        without published sponsors is not shown at all.
      </p>
      {categories.length === 0 ? (
        <p className="mt-4 type-body-sm text-fg-muted">No categories yet.</p>
      ) : (
        <ol className="mt-4 flex flex-col gap-4">
          {categories.map((category, i) => (
            <CategoryRow
              key={`${category.id}-${category.version}`}
              category={category}
              index={i}
              order={order}
            />
          ))}
        </ol>
      )}
      <Section
        title="Add a category"
        description="New categories start OFF. Choose the display style for how prominent its logos are."
      >
        <AddCategory />
      </Section>
    </section>
  );
}
