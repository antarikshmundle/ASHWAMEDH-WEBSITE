import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin/auth";
import { contentSourceMode } from "@/lib/cms/config";
import type { CollectionOutcome } from "@/lib/cms/collections";
import { expireLostFound } from "@/lib/cms/revalidate";
import { CMS_TABLES, LOST_FOUND_TAG } from "@/lib/cms/schema";
import { cmsAdminClient, cmsPublicReadClient } from "@/lib/cms/server";
import {
  isClaimStatus,
  isItemStatus,
  isLostFoundCategory,
  isReportType,
  newLostFoundReference,
  validateApproval,
  validateClaim,
  validateNote,
  validateReport,
  type ClaimStatus,
  type ItemStatus,
  type LostFoundCategory,
  type LostFoundOutcome,
  type Moderation,
  type PublicLostFoundItem,
  type ReportType,
} from "@/lib/lost-found";
import {
  guardPublicWrite,
  publicWritesStatus,
  type PublicWriteDeps,
} from "@/lib/security/public-write";
import type { PublicForm } from "@/lib/security/limits";

/**
 * Lost & Found (Feature 8) — server only.
 *
 * Public: the page reads the "accepting submissions" switch and the APPROVED items' public columns
 * (PUBLIC_SELECT — never the reporter's text, location, name, contact details, reference or note;
 * cached, tag cms:lost-found). Reports and claims are accepted only when every security prerequisite
 * holds (publicWritesStatus) AND the administrator has switched submissions on; each then goes
 * through guardPublicWrite (honeypot, size, consent, client address, Turnstile, database rate limit —
 * buckets "lost-report" / "lost-claim") before anything is written. The client IP is never stored;
 * logs carry error codes only.
 *
 * Admin: review (approve with public text / reject), item status, notes, claims (verify / reject /
 * hand over), delete, the switch — each re-checks the session; updates are version-checked
 * (updated_at). The audit trail is written by the database.
 */

type DbError = { code?: string; message: string };
const missingTable = (code?: string) => code === "PGRST205" || code === "42P01";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ---------- public ---------- */

/** The administrator's switch. Never throws: unknown (repository mode, no table, error) = off. */
export const lostFoundAccepting = cache(async (): Promise<boolean> => {
  if (contentSourceMode() === "repository") return false;
  try {
    const { client } = cmsPublicReadClient([LOST_FOUND_TAG]);
    const { data, error } = await client
      .from(CMS_TABLES.lostFoundSettings)
      .select("accepting_submissions")
      .eq("id", 1)
      .maybeSingle();
    return (
      !error && (data as { accepting_submissions: boolean } | null)?.accepting_submissions === true
    );
  } catch {
    return false;
  }
});

export type LostFoundFormState =
  { open: true } | { open: false; reason: "prerequisites" | "paused" };

export async function lostFoundFormState(): Promise<LostFoundFormState> {
  if (!publicWritesStatus().available) return { open: false, reason: "prerequisites" };
  return (await lostFoundAccepting()) ? { open: true } : { open: false, reason: "paused" };
}

/** The ONLY columns the public side ever reads. */
export const PUBLIC_SELECT =
  "id, report_type, category, public_title, public_location, public_description, item_date, status, moderation";

interface PublicRow {
  id: string;
  report_type: string;
  category: string;
  public_title: string | null;
  public_location: string | null;
  public_description: string | null;
  item_date: string;
  status: string;
  moderation?: string;
}

/** Rows → public items. Defensive second line: anything not approved or incomplete is dropped. */
export function buildPublicItems(rows: readonly PublicRow[]): PublicLostFoundItem[] {
  return rows.flatMap((r) =>
    r.moderation === "approved" &&
    UUID.test(r.id) &&
    r.public_title &&
    r.public_location &&
    isReportType(r.report_type) &&
    isLostFoundCategory(r.category) &&
    isItemStatus(r.status) &&
    /^\d{4}-\d{2}-\d{2}$/.test(r.item_date)
      ? [
          {
            id: r.id,
            type: r.report_type,
            category: r.category,
            title: r.public_title,
            location: r.public_location,
            description: r.public_description || null,
            date: r.item_date,
            status: r.status,
          },
        ]
      : [],
  );
}

/** At most this many items are listed (newest approval first). */
export const PUBLIC_LISTING_LIMIT = 300;

/** Approved items for /lost-found. Repository mode or before the migration → []. Other errors throw. */
export const loadLostFoundListing = cache(async (): Promise<PublicLostFoundItem[]> => {
  if (contentSourceMode() === "repository") return [];
  const { client } = cmsPublicReadClient([LOST_FOUND_TAG]);
  const { data, error } = await client
    .from(CMS_TABLES.lostFoundItems)
    .select(PUBLIC_SELECT)
    .eq("moderation", "approved")
    .order("approved_at", { ascending: false })
    .limit(PUBLIC_LISTING_LIMIT);
  if (error) {
    if (missingTable(error.code)) return [];
    throw new Error(`Reading the Lost & Found listing failed (${error.code ?? "no code"})`);
  }
  return buildPublicItems(data as unknown as PublicRow[]);
});

const UNAVAILABLE =
  "Online Lost & Found reports and claims are not open right now. Please use the official contacts on the Contact page.";
const SUBMIT_FAILED = "Your submission could not be saved. Please try again in a few minutes.";
const NOT_CLAIMABLE =
  "This item can no longer be claimed online. Please use the official contacts on the Contact page.";

export interface LostFoundSubmitDeps extends Partial<Omit<PublicWriteDeps, "client">> {
  client?: () => SupabaseClient;
  reference?: () => string;
  today?: Date;
}

/** Shared steps: prerequisites → (validated by the caller) → guard → the switch, read fresh. */
async function admit(
  form: PublicForm,
  data: FormData,
  headers: Headers,
  deps: LostFoundSubmitDeps,
): Promise<
  | { ok: true; db: SupabaseClient; consent: { consent_version: string; consented_at: string } }
  | { ok: false; error: string }
> {
  const env = deps.env ?? process.env;
  const client = deps.client ?? (() => cmsAdminClient().client);
  const guard = await guardPublicWrite({ form, data, headers }, { ...deps, env, client });
  if (!guard.ok) return { ok: false, error: guard.message };
  const db = client();
  const settings = await db
    .from(CMS_TABLES.lostFoundSettings)
    .select("accepting_submissions")
    .eq("id", 1)
    .maybeSingle();
  if (
    settings.error ||
    (settings.data as { accepting_submissions: boolean } | null)?.accepting_submissions !== true
  ) {
    if (settings.error)
      console.error(`[lost-found] reading the switch failed (${settings.error.code ?? "no code"})`);
    return { ok: false, error: UNAVAILABLE };
  }
  return { ok: true, db, consent: guard.consent };
}

/** Inserts with a fresh reference; a collision (40 random bits) is retried. Logs codes only. */
async function insertWithReference(
  db: SupabaseClient,
  table: string,
  row: object,
  reference: () => string,
  what: string,
): Promise<LostFoundOutcome> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const ref = reference();
    const { error } = await db.from(table).insert({ ...row, reference: ref });
    if (!error) return { ok: true, reference: ref };
    if (error.message?.includes("cms_lost_found_not_claimable"))
      return { ok: false, error: NOT_CLAIMABLE };
    if (error.code !== "23505" || !error.message?.includes("reference")) {
      console.error(`[lost-found] saving a ${what} failed (${error.code ?? "no code"})`);
      return { ok: false, error: SUBMIT_FAILED };
    }
  }
  console.error(`[lost-found] saving a ${what} failed (reference collisions)`);
  return { ok: false, error: SUBMIT_FAILED };
}

/**
 * A public report of a lost or found item. Order: prerequisites → field validation (nothing
 * counted, no network) → guardPublicWrite ("lost-report") → the switch → insert (always pending).
 */
export async function submitLostFoundReport(
  data: FormData,
  headers: Headers,
  deps: LostFoundSubmitDeps = {},
): Promise<LostFoundOutcome> {
  const env = deps.env ?? process.env;
  if (!publicWritesStatus(env, deps.notice, deps.siteKey).available)
    return { ok: false, error: UNAVAILABLE };
  const field = (name: string) => data.get(name);
  const checked = validateReport(
    {
      reportType: field("reportType"),
      category: field("category"),
      itemDate: field("itemDate"),
      title: field("title"),
      location: field("location"),
      description: field("description"),
      name: field("name"),
      email: field("email"),
      phone: field("phone"),
    },
    deps.today ?? deps.now ?? new Date(),
  );
  if (!checked.ok)
    return { ok: false, error: "Please fix the marked fields.", errors: checked.errors };
  const admitted = await admit("lost-report", data, headers, deps);
  if (!admitted.ok) return admitted;
  return insertWithReference(
    admitted.db,
    CMS_TABLES.lostFoundItems,
    { ...checked.payload, ...admitted.consent },
    deps.reference ?? (() => newLostFoundReference("LF")),
    "report",
  );
}

/**
 * A public claim ("this is mine" / "I found this") on a listed item. Order: prerequisites →
 * validation → guardPublicWrite ("lost-claim") → the switch → the item must be approved and not
 * returned (the database checks again) → insert (always "new").
 */
export async function submitLostFoundClaim(
  data: FormData,
  headers: Headers,
  deps: LostFoundSubmitDeps = {},
): Promise<LostFoundOutcome> {
  const env = deps.env ?? process.env;
  if (!publicWritesStatus(env, deps.notice, deps.siteKey).available)
    return { ok: false, error: UNAVAILABLE };
  const checked = validateClaim({
    itemId: data.get("itemId"),
    name: data.get("name"),
    email: data.get("email"),
    phone: data.get("phone"),
    message: data.get("message"),
  });
  if (!checked.ok) {
    if (checked.errors.itemId) return { ok: false, error: NOT_CLAIMABLE };
    return { ok: false, error: "Please fix the marked fields.", errors: checked.errors };
  }
  const admitted = await admit("lost-claim", data, headers, deps);
  if (!admitted.ok) return admitted;
  const target = await admitted.db
    .from(CMS_TABLES.lostFoundItems)
    .select("moderation, status")
    .eq("id", checked.payload.item_id)
    .maybeSingle();
  const row = target.data as { moderation: string; status: string } | null;
  if (target.error || row?.moderation !== "approved" || row.status === "returned") {
    if (target.error)
      console.error(`[lost-found] reading an item failed (${target.error.code ?? "no code"})`);
    return { ok: false, error: target.error ? SUBMIT_FAILED : NOT_CLAIMABLE };
  }
  return insertWithReference(
    admitted.db,
    CMS_TABLES.lostFoundClaims,
    { ...checked.payload, ...admitted.consent },
    deps.reference ?? (() => newLostFoundReference("LC")),
    "claim",
  );
}

/* ---------- admin ---------- */

export interface AdminLostFoundItemRow {
  id: string;
  reference: string;
  report_type: ReportType;
  category: LostFoundCategory;
  item_date: string;
  title: string;
  location: string;
  description: string;
  reporter_name: string;
  contact_email: string | null;
  contact_phone: string | null;
  public_title: string | null;
  public_location: string | null;
  public_description: string | null;
  moderation: Moderation;
  status: ItemStatus;
  approved_at: string | null;
  admin_note: string | null;
  consent_version: string;
  created_at: string;
  updated_at: string;
}
export interface AdminLostFoundClaimRow {
  id: string;
  item_id: string;
  reference: string;
  claimant_name: string;
  contact_email: string | null;
  contact_phone: string | null;
  message: string;
  status: ClaimStatus;
  handed_over_at: string | null;
  admin_note: string | null;
  created_at: string;
  updated_at: string;
}
export interface AdminLostFoundHistoryRow {
  item_id: string;
  claim_id: string | null;
  change: string;
  from_value: string | null;
  to_value: string | null;
  changed_at: string;
}
export interface AdminLostFound {
  items: AdminLostFoundItemRow[];
  claims: AdminLostFoundClaimRow[];
  history: AdminLostFoundHistoryRow[];
  accepting: boolean;
  settingsVersion: string | null;
}

const ITEM_SELECT =
  "id, reference, report_type, category, item_date, title, location, description, reporter_name, contact_email, contact_phone, public_title, public_location, public_description, moderation, status, approved_at, admin_note, consent_version, created_at, updated_at";
const CLAIM_SELECT =
  "id, item_id, reference, claimant_name, contact_email, contact_phone, message, status, handed_over_at, admin_note, created_at, updated_at";
const HISTORY_SELECT = "item_id, claim_id, change, from_value, to_value, changed_at";

/** Everything for /admin/lost-found. `null` before the migration. */
export async function listLostFoundForAdmin(): Promise<AdminLostFound | null> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const [items, claims, history, settings] = await Promise.all([
    client
      .from(CMS_TABLES.lostFoundItems)
      .select(ITEM_SELECT)
      .order("created_at", { ascending: false }),
    client
      .from(CMS_TABLES.lostFoundClaims)
      .select(CLAIM_SELECT)
      .order("created_at", { ascending: true }),
    client
      .from(CMS_TABLES.lostFoundHistory)
      .select(HISTORY_SELECT)
      .order("changed_at", { ascending: true }),
    client
      .from(CMS_TABLES.lostFoundSettings)
      .select("accepting_submissions, updated_at")
      .eq("id", 1)
      .maybeSingle(),
  ]);
  for (const r of [items, claims, history, settings]) {
    if (r.error) {
      if (missingTable(r.error.code)) return null;
      throw new Error(`Loading Lost & Found failed (${r.error.code ?? "no code"})`);
    }
  }
  const row = settings.data as { accepting_submissions: boolean; updated_at: string } | null;
  return {
    items: items.data as unknown as AdminLostFoundItemRow[],
    claims: claims.data as unknown as AdminLostFoundClaimRow[],
    history: history.data as unknown as AdminLostFoundHistoryRow[],
    accepting: row?.accepting_submissions === true,
    settingsVersion: row?.updated_at ?? null,
  };
}

const CONFLICT = "This record was changed elsewhere. Reload the page and try again.";
const FAILED = "Something went wrong — nothing was changed. Please try again.";
const fail = (reason: "conflict" | "failed", error = reason === "conflict" ? CONFLICT : FAILED) =>
  ({ ok: false, reason, error }) as const;
const invalid = (
  errors: Record<string, string>,
  error = "Please fix the marked fields.",
): CollectionOutcome => ({ ok: false, reason: "invalid", error, errors });
const NOT_VALID = () => invalid({}, "This request is not valid.");

/** The database's refusals in plain words; anything else is a generic failure (code logged). */
function refusal(error: DbError): string {
  const text = error.message ?? "";
  if (text.includes("cms_lost_found_invalid_transition"))
    return "Claims move New → Verified → Handed over, or to Rejected (a rejected claim can be reopened). A handover is final.";
  if (text.includes("cms_lost_found_immutable"))
    return "What the reporter or claimant submitted cannot be changed.";
  if (text.includes("lost_found_items_public"))
    return "Write a public title and an approximate location before approving.";
  // At most one verified or handed-over claim per item (lost_found_claims_one_active).
  if (error.code === "23505" && text.includes("one_active"))
    return "Another claim for this item is already verified or handed over. Reject it first.";
  console.error(`[lost-found] an admin change failed (${error.code ?? "no code"})`);
  return FAILED;
}

async function versioned(
  table: string,
  id: string,
  version: string,
  change: { update: object } | { delete: true },
): Promise<CollectionOutcome> {
  const { client } = cmsAdminClient();
  const base = client.from(table);
  const query = "delete" in change ? base.delete() : base.update(change.update);
  const { data, error } = await query.eq("id", id).eq("updated_at", version).select("id");
  if (error) return fail("failed", refusal(error));
  if (!(data as unknown[] | null)?.length) return fail("conflict");
  await expireLostFound();
  return { ok: true };
}

const validRecord = (id: string, version: string) => UUID.test(id) && !!version;

/** Approve (or, when already approved, update) the public listing text (never the report itself). */
export async function approveLostFoundItem(
  id: string,
  version: string,
  values: Record<string, unknown>,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!validRecord(id, version)) return NOT_VALID();
  const checked = validateApproval(values);
  if (!checked.ok) return invalid(checked.errors);
  return versioned(CMS_TABLES.lostFoundItems, id, version, {
    update: { ...checked.payload, moderation: "approved" },
  });
}

/** Reject (not listed) or back to "awaiting review". */
export async function setLostFoundModeration(
  id: string,
  version: string,
  moderation: "pending" | "rejected",
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!validRecord(id, version) || (moderation !== "pending" && moderation !== "rejected"))
    return NOT_VALID();
  return versioned(CMS_TABLES.lostFoundItems, id, version, { update: { moderation } });
}

export async function setLostFoundStatus(
  id: string,
  version: string,
  status: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!validRecord(id, version)) return NOT_VALID();
  if (!isItemStatus(status)) return invalid({ status: "Choose a status." });
  return versioned(CMS_TABLES.lostFoundItems, id, version, { update: { status } });
}

export async function saveLostFoundNote(
  id: string,
  version: string,
  note: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!validRecord(id, version)) return NOT_VALID();
  const checked = validateNote(note);
  if (!checked.ok) return invalid(checked.errors);
  return versioned(CMS_TABLES.lostFoundItems, id, version, { update: checked.payload });
}

/** Deletes a report now, with its claims and history (spam, or a person's deletion request). */
export async function deleteLostFoundItem(id: string, version: string): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!validRecord(id, version)) return NOT_VALID();
  return versioned(CMS_TABLES.lostFoundItems, id, version, { delete: true });
}

/** Claim status and note. The database enforces the lifecycle and updates the item's status. */
export async function updateLostFoundClaim(
  id: string,
  version: string,
  values: { status: unknown; note: unknown },
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!validRecord(id, version)) return NOT_VALID();
  const errors: Record<string, string> = {};
  if (!isClaimStatus(values.status)) errors.status = "Choose a status.";
  const note = validateNote(values.note);
  if (!note.ok) Object.assign(errors, note.errors);
  if (Object.keys(errors).length || !note.ok) return invalid(errors);
  return versioned(CMS_TABLES.lostFoundClaims, id, version, {
    update: { status: values.status, ...note.payload },
  });
}

export async function deleteLostFoundClaim(
  id: string,
  version: string,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!validRecord(id, version)) return NOT_VALID();
  return versioned(CMS_TABLES.lostFoundClaims, id, version, { delete: true });
}

export async function setLostFoundAccepting(
  accepting: boolean,
  version: string,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof accepting !== "boolean") return invalid({ accepting: "Choose On or Off." });
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(CMS_TABLES.lostFoundSettings)
    .update({ accepting_submissions: accepting })
    .eq("id", "1")
    .eq("updated_at", version)
    .select("id");
  if (error) return fail("failed");
  if (!(data as unknown[] | null)?.length)
    return fail("conflict", "The switch was changed elsewhere. Reload the page.");
  await expireLostFound();
  return { ok: true };
}
