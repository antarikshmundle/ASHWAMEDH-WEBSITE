"use client";

import { useState } from "react";
import {
  createEmergencyContactAction,
  deleteEmergencyContactAction,
  reorderEmergencyContactsAction,
  saveEmergencyContactAction,
  setEmergencyContactEnabledAction,
  setEmergencyVisibleAction,
} from "@/app/admin/emergency-contacts/actions";
import {
  CATEGORIES,
  CONTACT_TYPE_LABELS,
  PHONE_MAX,
  categoryLabel,
  type ContactType,
} from "@/lib/emergency";
import type {
  AdminEmergencyContactView,
  AdminEmergencySettingsView,
} from "@/types/admin-emergency";
import {
  ResultMessage,
  RowControls,
  formObject,
  moved,
  primaryButton,
  secondaryButton,
  useCollectionAction,
} from "./collection-ui";
import { Section, SelectField, TextAreaField, TextField } from "./fields";

/**
 * Emergency Contacts manager: National Emergency Helplines and Festival Emergency Contacts. Every
 * number needs its official source; new contacts start disabled; disabled contacts are never shown
 * and the whole section can be hidden. Contacts move only within their own category (the site
 * groups them by category in a fixed order).
 */

const LIMITS = { name: 120, designation: 120, description: 300, reference: 300 };
const TYPE_OPTIONS = [
  { value: "festival", label: "Festival emergency contact" },
  { value: "national", label: "National emergency helpline" },
] as const;
const ENABLED_OPTIONS = [
  { value: "disabled", label: "Disabled — not shown on the site" },
  { value: "enabled", label: "Enabled — shown on the site" },
] as const;
const SOURCE_OPTIONS = [
  { value: "", label: "Choose…" },
  { value: "official-website", label: "Official government / institution website" },
  { value: "official-pdf", label: "Official PDF / notice" },
  { value: "official-form", label: "Official Google Form" },
  { value: "owner-confirmed", label: "Officially confirmed by the organisers" },
] as const;

type FieldValues = Pick<
  AdminEmergencyContactView,
  | "contactType"
  | "category"
  | "name"
  | "designation"
  | "phone"
  | "description"
  | "sourceKind"
  | "sourceReference"
  | "sourceDate"
> & { enabled: "enabled" | "disabled" };

function ContactFields({
  idPrefix,
  values,
  errors,
}: {
  idPrefix: string;
  values: FieldValues;
  errors: Record<string, string>;
}) {
  const [type, setType] = useState<ContactType>(values.contactType);
  const categoryOptions = [
    { value: "", label: "Choose…" },
    ...CATEGORIES[type].map((c) => ({ value: c.value, label: c.label })),
  ];
  return (
    // The type decides which categories apply.
    <div
      className="grid gap-4 sm:grid-cols-2"
      onChange={(event) => {
        const target = event.target as unknown as HTMLSelectElement;
        if (target.name === "contactType")
          setType(target.value === "national" ? "national" : "festival");
      }}
    >
      <SelectField
        id={`${idPrefix}-type`}
        name="contactType"
        label="Type"
        options={TYPE_OPTIONS}
        defaultValue={values.contactType}
        error={errors.contactType}
      />
      <SelectField
        // A new list of categories for each type: the previous choice does not carry over.
        key={type}
        id={`${idPrefix}-category`}
        name="category"
        label="Category"
        options={categoryOptions}
        defaultValue={type === values.contactType ? values.category : ""}
        error={errors.category}
      />
      <TextField
        id={`${idPrefix}-name`}
        name="name"
        label="Name / service name"
        maxLength={LIMITS.name}
        hint="E.g. the desk or service, as officially named."
        defaultValue={values.name}
        error={errors.name}
      />
      <TextField
        id={`${idPrefix}-designation`}
        name="designation"
        label="Designation (optional)"
        maxLength={LIMITS.designation}
        defaultValue={values.designation}
        error={errors.designation}
      />
      <TextField
        id={`${idPrefix}-phone`}
        name="phone"
        type="tel"
        label="Phone number"
        maxLength={PHONE_MAX}
        hint="As officially published: digits, an optional leading +, spaces, hyphens or brackets."
        defaultValue={values.phone}
        error={errors.phone}
      />
      <SelectField
        id={`${idPrefix}-enabled`}
        name="enabled"
        label="Visibility of this contact"
        options={ENABLED_OPTIONS}
        defaultValue={values.enabled}
        error={errors.enabled}
      />
      <div className="sm:col-span-2">
        <TextAreaField
          id={`${idPrefix}-description`}
          name="description"
          label="Short description (optional)"
          hint={`Only official wording, at most ${LIMITS.description} characters.`}
          rows={2}
          defaultValue={values.description}
          error={errors.description}
        />
      </div>
      <SelectField
        id={`${idPrefix}-sourceKind`}
        name="sourceKind"
        label="Official source"
        options={SOURCE_OPTIONS}
        defaultValue={values.sourceKind}
        error={errors.sourceKind}
      />
      <TextField
        id={`${idPrefix}-sourceDate`}
        name="sourceDate"
        type="date"
        label="Date confirmed"
        defaultValue={values.sourceDate}
        error={errors.sourceDate}
      />
      <div className="sm:col-span-2">
        <TextField
          id={`${idPrefix}-sourceReference`}
          name="sourceReference"
          label="Source reference"
          maxLength={LIMITS.reference}
          hint="The document or web page (an https:// address is linked on the site), or who officially confirmed the number."
          defaultValue={values.sourceReference}
          error={errors.sourceReference}
        />
      </div>
    </div>
  );
}

function AddContact() {
  const { pending, result, run, errors } = useCollectionAction();
  const [formKey, setFormKey] = useState(0);
  return (
    <form
      key={formKey}
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        run(
          () => createEmergencyContactAction(formObject(form)),
          () => setFormKey((k) => k + 1),
        );
      }}
      className="flex flex-col gap-4"
      noValidate
    >
      <ContactFields
        idPrefix="new"
        values={{
          contactType: "festival",
          category: "",
          name: "",
          designation: "",
          phone: "",
          description: "",
          enabled: "disabled",
          sourceKind: "",
          sourceReference: "",
          sourceDate: "",
        }}
        errors={errors}
      />
      <div className="flex flex-wrap items-center gap-4" aria-live="polite">
        <button type="submit" disabled={pending} className={primaryButton}>
          {pending ? "Adding…" : "Add contact"}
        </button>
        <ResultMessage result={result} success="Contact added." />
      </div>
    </form>
  );
}

function ContactRow({
  contact,
  index,
  list,
}: {
  contact: AdminEmergencyContactView;
  index: number;
  /** The contacts of this type, in display order. */
  list: AdminEmergencyContactView[];
}) {
  const { pending, result, run, errors } = useCollectionAction();
  const label = `${contact.name} (${contact.phone})`;
  const ids = list.map((c) => c.id);
  return (
    <li className="rounded-lg border border-line-subtle p-4">
      <p className="type-body text-fg">
        {index + 1}. {contact.name} — <span className="tabular-nums">{contact.phone}</span>
      </p>
      <p className="type-meta text-fg-muted">
        {categoryLabel(contact.contactType, contact.category)} ·{" "}
        {contact.enabled ? "Enabled — shown" : "Disabled — not shown"}
      </p>
      <p className="mt-1 type-meta break-words text-fg-muted">
        Source: {contact.sourceReference} ({contact.sourceDate})
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2" aria-live="polite">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            run(() =>
              setEmergencyContactEnabledAction(contact.id, contact.version, !contact.enabled),
            )
          }
          className={primaryButton}
        >
          {contact.enabled ? "Disable" : "Enable"}
          <span className="sr-only">: {label}</span>
        </button>
        <RowControls
          label={label}
          index={index}
          count={list.length}
          disabled={pending}
          // Contacts stay in their category: they move only among the same category.
          fixedAbove={list[index - 1]?.category !== contact.category}
          fixedBelow={list[index + 1]?.category !== contact.category}
          onMove={(by) =>
            run(() => reorderEmergencyContactsAction(contact.contactType, moved(ids, index, by)))
          }
          onDelete={() => {
            if (
              window.confirm(
                `Delete ${label}? It disappears from the site at once. This cannot be undone.`,
              )
            )
              run(() => deleteEmergencyContactAction(contact.id, contact.version));
          }}
        />
      </div>
      <details className="mt-3">
        <summary className="inline-flex min-h-11 cursor-pointer items-center type-meta text-fg-secondary hover:text-fg">
          Edit details<span className="sr-only">: {label}</span>
        </summary>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            run(() => saveEmergencyContactAction(contact.id, contact.version, formObject(form)));
          }}
          className="mt-3 flex flex-col gap-4"
          noValidate
        >
          <ContactFields
            idPrefix={`c-${contact.id}`}
            values={{ ...contact, enabled: contact.enabled ? "enabled" : "disabled" }}
            errors={errors}
          />
          <div className="flex flex-wrap items-center gap-4">
            <button type="submit" disabled={pending} className={primaryButton}>
              Save<span className="sr-only">: {label}</span>
            </button>
          </div>
        </form>
      </details>
      <div className="mt-2" aria-live="polite">
        <ResultMessage result={result} success="Saved." />
      </div>
    </li>
  );
}

function VisibilitySwitch({ settings }: { settings: AdminEmergencySettingsView }) {
  const { pending, result, run } = useCollectionAction();
  return (
    <Section
      title="Section visibility"
      description={
        settings.visible
          ? "Visible: the Emergency Contacts page shows the enabled contacts (national helplines first)."
          : "Hidden: the Emergency Contacts page shows no contacts, only a short notice."
      }
    >
      {settings.version === null ? (
        <p role="alert" className="type-body-sm text-fg">
          The visibility setting is missing in the database. Re-apply the emergency contacts
          migration.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(() => setEmergencyVisibleAction(!settings.visible, settings.version))
            }
            className={settings.visible ? secondaryButton : primaryButton}
          >
            {settings.visible ? "Hide the section" : "Show the section"}
          </button>
          <ResultMessage result={result} success="Saved." />
        </div>
      )}
    </Section>
  );
}

function ContactList({
  type,
  description,
  list,
}: {
  type: ContactType;
  description: string;
  list: AdminEmergencyContactView[];
}) {
  const id = `${type}-contacts-title`;
  return (
    <section aria-labelledby={id} className="mt-10">
      <h2 id={id} className="type-title text-fg">
        {CONTACT_TYPE_LABELS[type]} ({list.length})
      </h2>
      <p className="mt-1 type-body-sm text-fg-muted">{description}</p>
      {list.length === 0 ? (
        <p className="mt-4 type-body-sm text-fg-muted">None yet.</p>
      ) : (
        <ol className="mt-4 flex flex-col gap-4">
          {list.map((contact, i) => (
            <ContactRow
              key={`${contact.id}-${contact.version}`}
              contact={contact}
              index={i}
              list={list}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

export function EmergencyManager({
  contacts,
  settings,
}: {
  /** In display order: national helplines, then festival contacts, each by category. */
  contacts: AdminEmergencyContactView[];
  settings: AdminEmergencySettingsView;
}) {
  return (
    <div>
      <VisibilitySwitch settings={settings} />
      <Section
        title="Add a contact"
        description="Only officially confirmed numbers, each with its source. New contacts start disabled; enable them once checked."
      >
        <AddContact />
      </Section>
      <ContactList
        type="national"
        description="Shown first on the page. Government helplines verified against an official source."
        list={contacts.filter((c) => c.contactType === "national")}
      />
      <ContactList
        type="festival"
        description="Shown after the national helplines, grouped by category (Organising Committee, Security, Medical / First Aid, Help Desk, Venue, Other)."
        list={contacts.filter((c) => c.contactType === "festival")}
      />
    </div>
  );
}
