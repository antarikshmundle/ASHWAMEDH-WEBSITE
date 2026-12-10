"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import {
  createTeamMemberAction,
  deleteTeamMemberAction,
  finalizeTeamPhotoUploadAction,
  removeTeamPhotoAction,
  reorderTeamAction,
  requestTeamPhotoUploadAction,
  saveTeamMemberAction,
  setTeamDirectoryVisibleAction,
} from "@/app/admin/team/actions";
import {
  AUTHORITY_TIERS,
  AUTHORITY_TIER_LABELS,
  PROFILE_TYPE_LABELS,
  initials,
  type ProfileType,
} from "@/lib/team-directory";
import type { AdminTeamDirectoryView, AdminTeamMemberView } from "@/types/admin-collections";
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
import { Section, SelectField, TextAreaField, TextField } from "./fields";
import { sendFile } from "./send-file";

/**
 * Leadership & Team Directory manager: Higher Authorities and the Ashwamedh Team. Official people
 * only, each with the source of their details; a photo only with its recorded official
 * authorization; no personal contact details. Disabled (Draft) profiles are never shown, and the
 * whole directory can be hidden.
 */

const EMPTY_SOURCE = { sourceKind: "", sourceReference: "", sourceDate: "" };
const TYPE_OPTIONS = [
  { value: "authority", label: PROFILE_TYPE_LABELS.authority },
  { value: "team", label: PROFILE_TYPE_LABELS.team },
] as const;
const TIER_OPTIONS = [
  { value: "", label: "Choose…" },
  ...AUTHORITY_TIERS.map((tier) => ({ value: tier, label: AUTHORITY_TIER_LABELS[tier] })),
];
const STATUS_OPTIONS = [
  { value: "published", label: "Enabled — shown on the site" },
  { value: "draft", label: "Disabled — not shown (draft)" },
] as const;
const LIMITS = { name: 120, role: 120, group: 80, description: 300, authorization: 200, alt: 300 };

type FieldValues = Pick<
  AdminTeamMemberView,
  "profileType" | "authorityTier" | "name" | "role" | "groupLabel" | "description" | "status"
>;

function MemberFields({
  idPrefix,
  values,
  errors,
}: {
  idPrefix: string;
  values: FieldValues;
  errors: Record<string, string>;
}) {
  const [type, setType] = useState<ProfileType>(values.profileType);
  const authority = type === "authority";
  return (
    // The type decides which fields apply (the tier exists for authorities only).
    <div
      className="grid gap-4 sm:grid-cols-2"
      onChange={(event) => {
        const target = event.target as unknown as HTMLSelectElement;
        if (target.name === "profileType")
          setType(target.value === "authority" ? "authority" : "team");
      }}
    >
      <SelectField
        id={`${idPrefix}-type`}
        name="profileType"
        label="Profile type"
        options={TYPE_OPTIONS}
        defaultValue={values.profileType}
        error={errors.profileType}
      />
      {authority ? (
        <SelectField
          id={`${idPrefix}-tier`}
          name="authorityTier"
          label="Position in the hierarchy"
          hint="Authorities appear in this order: Principal, Vice Principal, HOD, Faculty Coordinators, others."
          options={TIER_OPTIONS}
          defaultValue={values.authorityTier}
          error={errors.authorityTier}
        />
      ) : (
        <div aria-hidden className="hidden sm:block" />
      )}
      <TextField
        id={`${idPrefix}-name`}
        name="name"
        label="Full name"
        maxLength={LIMITS.name}
        defaultValue={values.name}
        error={errors.name}
      />
      <TextField
        id={`${idPrefix}-role`}
        name="role"
        label={authority ? "Designation" : "Designation / responsibility"}
        maxLength={LIMITS.role}
        defaultValue={values.role}
        error={errors.role}
      />
      <TextField
        id={`${idPrefix}-group`}
        name="groupLabel"
        label={authority ? "Department / institution" : "Team / department category"}
        maxLength={LIMITS.group}
        hint={
          authority
            ? "As stated officially, e.g. the department name."
            : "As stated officially, e.g. the committee name. The site groups the team by this."
        }
        defaultValue={values.groupLabel}
        error={errors.groupLabel}
      />
      <SelectField
        id={`${idPrefix}-status`}
        name="status"
        label="Visibility of this profile"
        options={STATUS_OPTIONS}
        defaultValue={values.status}
        error={errors.status}
      />
      <div className="sm:col-span-2">
        <TextAreaField
          id={`${idPrefix}-description`}
          name="description"
          label="Short description (optional)"
          hint={`Only official wording, at most ${LIMITS.description} characters.`}
          rows={3}
          defaultValue={values.description}
          error={errors.description}
        />
      </div>
    </div>
  );
}

function AddMember() {
  const { pending, result, run, errors } = useCollectionAction();
  const [formKey, setFormKey] = useState(0);
  return (
    <form
      key={formKey}
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        run(
          () => createTeamMemberAction(formObject(form)),
          () => setFormKey((k) => k + 1),
        );
      }}
      className="flex flex-col gap-4"
      noValidate
    >
      <MemberFields
        idPrefix="new"
        values={{
          profileType: "team",
          authorityTier: "",
          name: "",
          role: "",
          groupLabel: "",
          description: "",
          status: "draft",
        }}
        errors={errors}
      />
      <SourceInputs idPrefix="new" values={EMPTY_SOURCE} errors={errors} />
      <div className="flex flex-wrap items-center gap-4" aria-live="polite">
        <button type="submit" disabled={pending} className={primaryButton}>
          {pending ? "Adding…" : "Add profile"}
        </button>
        <ResultMessage result={result} success="Profile added." />
      </div>
    </form>
  );
}

function Portrait({ member, size }: { member: AdminTeamMemberView; size: string }) {
  return (
    <div
      className={`relative ${size} shrink-0 overflow-hidden rounded-lg border border-line-subtle bg-surface-2`}
    >
      {member.photoUrl ? (
        <Image
          src={member.photoUrl}
          alt={member.photoAlt || `Photo of ${member.name}`}
          fill
          sizes="96px"
          className="object-cover"
        />
      ) : (
        <span
          aria-hidden
          className="flex size-full items-center justify-center type-title text-fg-muted"
        >
          {initials(member.name)}
        </span>
      )}
    </div>
  );
}

function PhotoUpload({
  member,
  maxBytes,
  types,
}: {
  member: AdminTeamMemberView;
  maxBytes: number;
  types: string[];
}) {
  const router = useRouter();
  const fileId = useId();
  const authId = useId();
  const altId = useId();
  const [phase, setPhase] = useState<"idle" | "preparing" | "uploading" | "checking">("idle");
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<Outcome | null>(null);
  const busy = phase !== "idle";
  const replacing = Boolean(member.photoUrl);
  const stop = (outcome: Outcome) => {
    setPhase("idle");
    setProgress(0);
    setResult(outcome);
  };

  async function upload(form: HTMLFormElement) {
    const file = (form.elements.namedItem("file") as HTMLInputElement).files?.[0];
    const fields = formObject(form);
    const authorization = String(fields.authorization ?? "").trim();
    if (!authorization)
      return stop({ ok: false, error: "Enter who officially authorized publishing this photo." });
    if (!file) return stop({ ok: false, error: "Choose a photo." });
    if (!types.includes(file.type) || file.size === 0 || file.size > maxBytes)
      return stop({ ok: false, error: "Use a JPEG, PNG or WebP image up to 5 MB." });
    const altText = String(fields.altText ?? "");
    setResult(null);
    setPhase("preparing");
    try {
      const ticket = await requestTeamPhotoUploadAction({
        memberId: member.id,
        version: member.version,
        authorization,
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
      const done = await finalizeTeamPhotoUploadAction({
        memberId: member.id,
        version: member.version,
        ticketId: ticket.ticketId,
        authorization,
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
        <label htmlFor={authId} className="type-label text-fg-secondary">
          Photo authorization (required)
        </label>
        <p id={`${authId}-hint`} className="mt-1 type-meta text-fg-muted">
          Who officially approved publishing this person&apos;s photo, and where that is recorded
          (e.g. “Approved by the Principal&apos;s office, letter of 2 Dec 2026”).
        </p>
        <input
          id={authId}
          name="authorization"
          maxLength={LIMITS.authorization}
          defaultValue=""
          disabled={busy}
          aria-describedby={`${authId}-hint`}
          className="mt-1.5 block h-12 w-full rounded-md border border-line-control bg-base px-3 type-body text-fg"
        />
      </div>
      <div>
        <label htmlFor={fileId} className="type-label text-fg-secondary">
          {replacing ? "Replace photo" : "Photo"}
        </label>
        <p id={`${fileId}-hint`} className="mt-1 type-meta text-fg-muted">
          The official photo of this person only. JPEG, PNG or WebP, up to 5 MB, at most 4096 pixels
          per side; shown in a 4 : 5 portrait frame, centred.
          {replacing && " The previous photo is removed from the site at once and deleted later."}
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
          Photo alt text (optional)
        </label>
        <p id={`${altId}-hint`} className="mt-1 type-meta text-fg-muted">
          Empty: the name next to the photo describes it.
        </p>
        <input
          id={altId}
          name="altText"
          maxLength={LIMITS.alt}
          defaultValue=""
          disabled={busy}
          aria-describedby={`${altId}-hint`}
          className="mt-1.5 block h-12 w-full rounded-md border border-line-control bg-base px-3 type-body text-fg"
        />
      </div>
      <div className="flex flex-wrap items-center gap-4" aria-live="polite">
        <button type="submit" disabled={busy} className={secondaryButton}>
          {busy ? "Uploading…" : replacing ? "Upload new photo" : "Upload photo"}
          <span className="sr-only">: {member.name}</span>
        </button>
        {phase === "preparing" && (
          <span className="type-body-sm text-fg">Preparing the upload…</span>
        )}
        {phase === "checking" && <span className="type-body-sm text-fg">Checking the photo…</span>}
        {!busy && <ResultMessage result={result} success="Photo uploaded." />}
      </div>
      {phase === "uploading" && (
        <div
          role="progressbar"
          aria-label={`Uploading the photo of ${member.name}`}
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

function MemberRow({
  member,
  index,
  list,
  fullOrder,
  maxBytes,
  types,
}: {
  member: AdminTeamMemberView;
  index: number;
  /** The profiles of this section, in order. */
  list: AdminTeamMemberView[];
  /** Every profile id (authorities, then team): the order is saved for the whole list at once. */
  fullOrder: (section: string[]) => string[];
  maxBytes: number;
  types: string[];
}) {
  const { pending, result, run, errors } = useCollectionAction();
  const label = `${member.name} (${member.role})`;
  const ids = list.map((m) => m.id);
  const tierOf = (m?: AdminTeamMemberView) => m?.authorityTier ?? "";
  const authority = member.profileType === "authority";
  const tierLabel =
    authority && member.authorityTier in AUTHORITY_TIER_LABELS
      ? AUTHORITY_TIER_LABELS[member.authorityTier as keyof typeof AUTHORITY_TIER_LABELS]
      : null;
  return (
    <li className="rounded-lg border border-line-subtle p-4">
      <div className="flex flex-wrap items-start gap-4">
        <Portrait member={member} size="h-24 w-20" />
        <div>
          <p className="type-body text-fg">
            {index + 1}. {member.name}
          </p>
          <p className="type-meta text-fg-muted">
            {member.status === "published" ? "Enabled" : "Disabled (draft)"}
            {tierLabel && ` · ${tierLabel}`}
            {member.photoUrl ? " · photo authorized" : " · no photo"}
          </p>
          {member.photoUrl && (
            <p className="mt-1 type-meta text-fg-muted">
              Authorization: {member.photoAuthorization}
            </p>
          )}
        </div>
      </div>
      <div className="mt-3">
        <PhotoUpload member={member} maxBytes={maxBytes} types={types} />
        {member.photoUrl && (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (
                window.confirm(
                  `Remove the photo of ${member.name}? It disappears from the site at once; the file is deleted after 24 hours.`,
                )
              )
                run(() => removeTeamPhotoAction(member.id, member.version));
            }}
            className={`mt-2 ${secondaryButton}`}
          >
            Remove photo<span className="sr-only">: {member.name}</span>
          </button>
        )}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          run(() => saveTeamMemberAction(member.id, member.version, formObject(form)));
        }}
        className="mt-3 flex flex-col gap-4"
        noValidate
      >
        <MemberFields idPrefix={`m-${member.id}`} values={member} errors={errors} />
        <SourceInputs idPrefix={`m-${member.id}`} values={member} errors={errors} />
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
          count={list.length}
          disabled={pending}
          // Authorities stay in their hierarchy: they move only among the same position.
          fixedAbove={authority && tierOf(list[index - 1]) !== member.authorityTier}
          fixedBelow={authority && tierOf(list[index + 1]) !== member.authorityTier}
          onMove={(by) => run(() => reorderTeamAction(fullOrder(moved(ids, index, by))))}
          onDelete={() => {
            if (
              window.confirm(
                `Delete ${label}? The profile disappears from the site; its photo file is removed after 24 hours. This cannot be undone.`,
              )
            )
              run(() => deleteTeamMemberAction(member.id, member.version));
          }}
        />
      </div>
    </li>
  );
}

function VisibilitySwitch({ directory }: { directory: AdminTeamDirectoryView }) {
  const { pending, result, run } = useCollectionAction();
  return (
    <Section
      title="Directory visibility"
      description={
        directory.visible
          ? "Visible: the Team page shows the enabled profiles (Higher Authorities first)."
          : "Hidden: the Team page shows “Organising committee will be announced.” and no profiles."
      }
    >
      {directory.version === null ? (
        <p role="alert" className="type-body-sm text-fg">
          The visibility setting is missing in the database. Re-apply the team directory migration.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(() => setTeamDirectoryVisibleAction(!directory.visible, directory.version))
            }
            className={primaryButton}
          >
            {directory.visible ? "Hide the directory" : "Show the directory"}
          </button>
          <ResultMessage result={result} success="Saved." />
        </div>
      )}
    </Section>
  );
}

function ProfileList({
  id,
  title,
  description,
  list,
  fullOrder,
  maxBytes,
  types,
}: {
  id: string;
  title: string;
  description: string;
  list: AdminTeamMemberView[];
  fullOrder: (section: string[]) => string[];
  maxBytes: number;
  types: string[];
}) {
  return (
    <section aria-labelledby={id} className="mt-10">
      <h2 id={id} className="type-title text-fg">
        {title} ({list.length})
      </h2>
      <p className="mt-1 type-body-sm text-fg-muted">{description}</p>
      {list.length === 0 ? (
        <p className="mt-4 type-body-sm text-fg-muted">None yet.</p>
      ) : (
        <ol className="mt-4 flex flex-col gap-4">
          {list.map((member, i) => (
            <MemberRow
              key={`${member.id}-${member.version}`}
              member={member}
              index={i}
              list={list}
              fullOrder={fullOrder}
              maxBytes={maxBytes}
              types={types}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

export function TeamManager({
  members,
  directory,
  maxBytes,
  types,
}: {
  /** In the directory order: authorities (by hierarchy), then the team. */
  members: AdminTeamMemberView[];
  directory: AdminTeamDirectoryView;
  maxBytes: number;
  types: string[];
}) {
  const authorities = members.filter((m) => m.profileType === "authority");
  const team = members.filter((m) => m.profileType !== "authority");
  const authorityIds = authorities.map((m) => m.id);
  const teamIds = team.map((m) => m.id);
  return (
    <div>
      <VisibilitySwitch directory={directory} />
      <Section
        title="Add a profile"
        description="Official people and details only, each with its source. New profiles start disabled (draft); add the photo after saving."
      >
        <AddMember />
      </Section>
      <ProfileList
        id="authorities-title"
        title="Higher Authorities"
        description="Shown first on the Team page, by position (Principal, Vice Principal, HOD, Faculty Coordinators, others), then in this order."
        list={authorities}
        fullOrder={(section) => [...section, ...teamIds]}
        maxBytes={maxBytes}
        types={types}
      />
      <ProfileList
        id="team-title"
        title="Ashwamedh Team"
        description="Shown after the authorities, grouped by category in the order of each category's first profile, then in this order."
        list={team}
        fullOrder={(section) => [...authorityIds, ...section]}
        maxBytes={maxBytes}
        types={types}
      />
    </div>
  );
}
