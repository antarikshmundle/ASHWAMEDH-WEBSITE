"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import {
  createSponsorAction,
  deleteSponsorAction,
  finalizeSponsorLogoUploadAction,
  reorderSponsorsAction,
  requestSponsorLogoUploadAction,
  saveSponsorAction,
} from "@/app/admin/sponsors/actions";
import { SOCIAL_KINDS, SOCIAL_LABELS, SPONSOR_LIMITS } from "@/lib/sponsors";
import type { AdminSponsorCategoryView, AdminSponsorView } from "@/types/admin-sponsors";
import {
  ResultMessage,
  RowControls,
  SourceInputs,
  formObject,
  moved,
  primaryButton,
  secondaryButton,
  useCollectionAction,
  type Outcome,
} from "./collection-ui";
import { Section, SelectField, TextField } from "./fields";
import { SponsorCategoryManager } from "./sponsor-categories";
import { sendFile } from "./send-file";

/**
 * Sponsors & Partners manager. Categories first (sponsor-categories.tsx), then the sponsors of
 * each category in their display order. A new sponsor starts as a Draft without a logo; it can be
 * published once a logo (JPEG, PNG or WebP — never SVG) is uploaded through the 10.4 pipeline.
 * Only official sponsors with a verified source — nothing invented.
 */

const EMPTY_SOURCE = { sourceKind: "", sourceReference: "", sourceDate: "" };
const STATUS_LABEL = { draft: "Draft", published: "Published", hidden: "Hidden" } as const;

const statusOptions = (hasLogo: boolean) => [
  { value: "draft", label: "Draft — not shown on the site" },
  {
    value: "published",
    label: hasLogo ? "Published — shown on the site" : "Published — upload a logo first",
    disabled: !hasLogo,
  },
  { value: "hidden", label: "Hidden — taken off the site" },
];

type SponsorFieldValues = Omit<AdminSponsorView, "id" | "version" | "logoUrl" | "logoAlt">;

function SponsorFields({
  idPrefix,
  values,
  errors,
  categories,
  hasLogo,
}: {
  idPrefix: string;
  values: SponsorFieldValues;
  errors: Record<string, string>;
  categories: AdminSponsorCategoryView[];
  hasLogo: boolean;
}) {
  const plateId = `${idPrefix}-lightPlate`;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id={`${idPrefix}-name`}
          name="name"
          label="Sponsor name"
          maxLength={SPONSOR_LIMITS.name}
          hint="Exactly as the sponsor is officially named."
          defaultValue={values.name}
          error={errors.name}
        />
        <SelectField
          id={`${idPrefix}-category`}
          name="categoryId"
          label="Category"
          options={categories.map((c) => ({
            value: c.id,
            label: c.enabled ? c.name : `${c.name} (OFF)`,
          }))}
          defaultValue={values.categoryId}
          error={errors.categoryId}
        />
        <SelectField
          id={`${idPrefix}-status`}
          name="status"
          label="Status"
          options={statusOptions(hasLogo)}
          defaultValue={values.status}
          hint={hasLogo ? undefined : "Publishing needs a logo: upload one first."}
          error={errors.status}
        />
        <TextField
          id={`${idPrefix}-website`}
          name="websiteUrl"
          type="url"
          label="Website (optional)"
          maxLength={SPONSOR_LIMITS.url}
          placeholder="https://"
          hint="The logo links here. https:// only."
          defaultValue={values.websiteUrl}
          error={errors.websiteUrl}
        />
        {SOCIAL_KINDS.map((kind) => (
          <TextField
            key={kind}
            id={`${idPrefix}-${kind}`}
            name={`${kind}Url`}
            type="url"
            label={`${SOCIAL_LABELS[kind]} (optional)`}
            maxLength={SPONSOR_LIMITS.url}
            placeholder={`https://${kind}.com/…`}
            defaultValue={values[`${kind}Url`]}
            error={errors[`${kind}Url`]}
          />
        ))}
      </div>
      <TextField
        id={`${idPrefix}-description`}
        name="description"
        label="Description (optional)"
        maxLength={SPONSOR_LIMITS.description}
        hint="Only official wording. Shown under the larger logos."
        defaultValue={values.description}
        error={errors.description}
      />
      <div className="flex items-start gap-3">
        <input
          id={plateId}
          name="lightPlate"
          type="checkbox"
          defaultChecked={values.lightPlate}
          aria-describedby={`${plateId}-hint`}
          className="mt-1 size-5 accent-[var(--accent)]"
        />
        <div>
          <label htmlFor={plateId} className="type-label text-fg-secondary">
            Show the logo on a light plate
          </label>
          <p id={`${plateId}-hint`} className="mt-1 type-meta text-fg-muted">
            For dark logos that would disappear on the dark site. Only this sponsor&apos;s logo gets
            the light background.
          </p>
        </div>
      </div>
      <SourceInputs idPrefix={idPrefix} values={values} errors={errors} />
    </div>
  );
}

function AddSponsor({ categories }: { categories: AdminSponsorCategoryView[] }) {
  const { pending, result, run, errors } = useCollectionAction();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        run(
          () => createSponsorAction(formObject(form)),
          () => form.reset(),
        );
      }}
      className="flex flex-col gap-4"
      noValidate
    >
      <SponsorFields
        idPrefix="new-sponsor"
        values={{
          categoryId: categories[0]?.id ?? "",
          name: "",
          websiteUrl: "",
          instagramUrl: "",
          facebookUrl: "",
          linkedinUrl: "",
          youtubeUrl: "",
          description: "",
          status: "draft",
          lightPlate: false,
          ...EMPTY_SOURCE,
        }}
        errors={errors}
        categories={categories}
        hasLogo={false}
      />
      <div className="flex flex-wrap items-center gap-4" aria-live="polite">
        <button type="submit" disabled={pending} className={primaryButton}>
          {pending ? "Adding…" : "Add sponsor"}
        </button>
        <ResultMessage
          result={result}
          success="Sponsor added as a Draft. Upload its logo below, then publish it."
        />
      </div>
    </form>
  );
}

/** Upload or replace one sponsor's logo (signed staging upload, validated on the server). */
function LogoUpload({
  sponsor,
  maxBytes,
  types,
}: {
  sponsor: AdminSponsorView;
  maxBytes: number;
  types: string[];
}) {
  const router = useRouter();
  const fileId = useId();
  const altId = useId();
  const [phase, setPhase] = useState<"idle" | "preparing" | "uploading" | "checking">("idle");
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<Outcome | null>(null);
  const busy = phase !== "idle";
  const replacing = Boolean(sponsor.logoUrl);
  const stop = (outcome: Outcome) => {
    setPhase("idle");
    setProgress(0);
    setResult(outcome);
  };

  async function upload(form: HTMLFormElement) {
    const file = (form.elements.namedItem("file") as HTMLInputElement).files?.[0];
    if (!file) return stop({ ok: false, error: "Choose a logo file." });
    if (!types.includes(file.type) || file.size === 0 || file.size > maxBytes)
      return stop({ ok: false, error: "Use a JPEG, PNG or WebP image up to 5 MB (no SVG)." });
    const altText = String(formObject(form).altText ?? "");
    setResult(null);
    setPhase("preparing");
    try {
      const ticket = await requestSponsorLogoUploadAction({
        sponsorId: sponsor.id,
        version: sponsor.version,
        filename: file.name,
        type: file.type,
        size: file.size,
      });
      if (!ticket.ok) return stop({ ok: false, error: ticket.error });
      setPhase("uploading");
      if (!(await sendFile(ticket.uploadUrl, file, ticket.contentType, setProgress)))
        return stop({
          ok: false,
          error: "The upload did not complete. Check the connection and try again.",
        });
      setPhase("checking");
      const done = await finalizeSponsorLogoUploadAction({
        sponsorId: sponsor.id,
        version: sponsor.version,
        ticketId: ticket.ticketId,
        altText,
      });
      if (!done.ok) return stop({ ok: false, error: done.error });
      form.reset();
      stop({ ok: true });
      router.refresh();
    } catch {
      stop({ ok: false, error: "Something went wrong. Check the connection and try again." });
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void upload(event.currentTarget);
      }}
      aria-busy={busy || undefined}
      className="flex flex-col gap-3 rounded-md border border-line-subtle p-3"
      noValidate
    >
      <div>
        <label htmlFor={fileId} className="type-label text-fg-secondary">
          {replacing ? "Replace logo" : "Logo"}
        </label>
        <p id={`${fileId}-hint`} className="mt-1 type-meta text-fg-muted">
          JPEG, PNG or WebP (transparent PNG / WebP works best), up to 5 MB, at most 4096 pixels per
          side. SVG is not accepted.
          {replacing && " The previous logo is removed from the site at once and deleted later."}
        </p>
        <input
          id={fileId}
          name="file"
          type="file"
          accept={types.join(",")}
          disabled={busy}
          aria-describedby={`${fileId}-hint`}
          className="mt-1.5 block w-full type-body-sm text-fg file:mr-3 file:h-11 file:rounded-md file:border file:border-line-control file:bg-surface-2 file:px-4 file:text-fg"
        />
      </div>
      <div>
        <label htmlFor={altId} className="type-label text-fg-secondary">
          Logo alt text (optional)
        </label>
        <p id={`${altId}-hint`} className="mt-1 type-meta text-fg-muted">
          Empty: “{sponsor.name} logo”.
        </p>
        <input
          id={altId}
          name="altText"
          maxLength={SPONSOR_LIMITS.alt}
          defaultValue=""
          aria-describedby={`${altId}-hint`}
          className="mt-1.5 block h-12 w-full rounded-md border border-line-control bg-base px-3 type-body text-fg"
        />
      </div>
      <div className="flex flex-wrap items-center gap-4" aria-live="polite">
        <button type="submit" disabled={busy} className={secondaryButton}>
          {busy ? "Uploading…" : replacing ? "Upload new logo" : "Upload logo"}
          <span className="sr-only">: {sponsor.name}</span>
        </button>
        {phase === "preparing" && (
          <span className="type-body-sm text-fg">Preparing the upload…</span>
        )}
        {phase === "checking" && <span className="type-body-sm text-fg">Checking the logo…</span>}
        {!busy && <ResultMessage result={result} success="Logo uploaded." />}
      </div>
      {phase === "uploading" && (
        <div
          role="progressbar"
          aria-label={`Uploading the logo of ${sponsor.name}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          aria-valuetext={`${progress}%`}
          className="h-2 w-full overflow-hidden rounded-full bg-surface-2"
        >
          <div className="h-full bg-accent-strong" style={{ width: `${progress}%` }} />
        </div>
      )}
    </form>
  );
}

function SponsorRow({
  sponsor,
  index,
  order,
  category,
  categories,
  maxBytes,
  types,
}: {
  sponsor: AdminSponsorView;
  index: number;
  order: string[];
  category: AdminSponsorCategoryView;
  categories: AdminSponsorCategoryView[];
  maxBytes: number;
  types: string[];
}) {
  const { pending, result, run, errors } = useCollectionAction();
  const hasLogo = Boolean(sponsor.logoUrl);
  const hiddenByCategory = sponsor.status === "published" && !category.enabled;
  return (
    <li className="rounded-lg border border-line-subtle p-4">
      <div className="flex flex-wrap items-start gap-4">
        <div
          className={`relative h-24 w-40 shrink-0 overflow-hidden rounded-md border border-line-subtle ${sponsor.lightPlate ? "bg-plate" : "bg-surface-2"}`}
        >
          {sponsor.logoUrl ? (
            <Image
              src={sponsor.logoUrl}
              alt={sponsor.logoAlt || `${sponsor.name} logo`}
              fill
              sizes="160px"
              className="object-contain p-3"
            />
          ) : (
            <span className="flex size-full items-center justify-center type-meta text-fg-muted">
              No logo yet
            </span>
          )}
        </div>
        <div>
          <p className="type-body text-fg">
            {index + 1}. {sponsor.name}
          </p>
          <p className="type-meta text-fg-muted">
            {STATUS_LABEL[sponsor.status]}
            {sponsor.lightPlate && " · light plate"}
          </p>
        </div>
      </div>
      {hiddenByCategory && (
        <p
          role="note"
          className="mt-3 rounded-md border border-accent bg-surface-2 px-3 py-2 type-body-sm text-fg"
        >
          Published, but not visible on the site: the category “{category.name}” is OFF.
        </p>
      )}
      <div className="mt-3">
        <LogoUpload sponsor={sponsor} maxBytes={maxBytes} types={types} />
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          run(() => saveSponsorAction(sponsor.id, sponsor.version, formObject(form)));
        }}
        className="mt-3 flex flex-col gap-4"
        noValidate
      >
        <SponsorFields
          idPrefix={`s-${sponsor.id}`}
          values={sponsor}
          errors={errors}
          categories={categories}
          hasLogo={hasLogo}
        />
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button type="submit" disabled={pending} className={primaryButton}>
            Save<span className="sr-only">: {sponsor.name}</span>
          </button>
          <ResultMessage result={result} success="Saved." />
        </div>
      </form>
      <div className="mt-3">
        <RowControls
          label={sponsor.name}
          index={index}
          count={order.length}
          disabled={pending}
          onMove={(by) => run(() => reorderSponsorsAction(category.id, moved(order, index, by)))}
          onDelete={() => {
            if (
              window.confirm(
                `Delete the sponsor “${sponsor.name}”? It disappears from the site; its logo file is removed after 24 hours. This cannot be undone.`,
              )
            )
              run(() => deleteSponsorAction(sponsor.id, sponsor.version));
          }}
        />
      </div>
    </li>
  );
}

export function SponsorsManager({
  categories,
  sponsors,
  maxBytes,
  types,
}: {
  categories: AdminSponsorCategoryView[];
  sponsors: AdminSponsorView[];
  maxBytes: number;
  types: string[];
}) {
  return (
    <div>
      <SponsorCategoryManager categories={categories} />

      <section aria-labelledby="sponsors-title" className="mt-12">
        <h2 id="sponsors-title" className="type-title text-fg">
          Sponsors ({sponsors.length})
        </h2>
        <p className="mt-1 type-body-sm text-fg-muted">
          A sponsor appears on the homepage only when it is Published, has a logo and its category
          is ON. Order applies within each category.
        </p>
        {categories.length === 0 ? (
          <p className="mt-4 type-body-sm text-fg-muted">
            Add a category first; every sponsor belongs to one.
          </p>
        ) : (
          <>
            <Section
              title="Add a sponsor"
              description="Official sponsors only, with the source of the information. It is added as a Draft; upload its logo, then publish it."
            >
              <AddSponsor categories={categories} />
            </Section>
            {categories.map((category) => {
              const list = sponsors.filter((s) => s.categoryId === category.id);
              const order = list.map((s) => s.id);
              return (
                <section
                  key={category.id}
                  aria-labelledby={`sponsors-${category.id}`}
                  className="mt-10"
                >
                  <h3 id={`sponsors-${category.id}`} className="type-title text-fg">
                    {category.name} ({list.length})
                    {!category.enabled && <span className="ml-2 type-meta text-fg-muted">OFF</span>}
                  </h3>
                  {list.length === 0 ? (
                    <p className="mt-3 type-body-sm text-fg-muted">No sponsors in this category.</p>
                  ) : (
                    <ol className="mt-3 flex flex-col gap-4">
                      {list.map((sponsor, i) => (
                        <SponsorRow
                          key={`${sponsor.id}-${sponsor.version}`}
                          sponsor={sponsor}
                          index={i}
                          order={order}
                          category={category}
                          categories={categories}
                          maxBytes={maxBytes}
                          types={types}
                        />
                      ))}
                    </ol>
                  )}
                </section>
              );
            })}
          </>
        )}
      </section>
    </div>
  );
}
