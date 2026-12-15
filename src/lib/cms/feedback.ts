import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { eventInventory } from "@/data/events";
import { requireAdmin } from "@/lib/admin/auth";
import { contentSourceMode } from "@/lib/cms/config";
import type { CollectionOutcome } from "@/lib/cms/collections";
import { expireFeedback } from "@/lib/cms/revalidate";
import { CMS_TABLES, FEEDBACK_TAG } from "@/lib/cms/schema";
import { cmsAdminClient, cmsPublicReadClient } from "@/lib/cms/server";
import {
  PUBLISH_CONSENT_FIELD,
  validateFeedback,
  validateModeration,
  type FeedbackOutcome,
  type FeedbackStatus,
  type PublicFeedback,
  type Rating,
} from "@/lib/feedback";
import {
  guardPublicWrite,
  publicWritesStatus,
  type PublicWriteDeps,
} from "@/lib/security/public-write";

/**
 * Feedback (Feature 6) — server only.
 *
 * Private by default. The public page reads only the "accepting feedback" switch and PUBLISHED
 * entries (rating, event, comment, publication time — cached, tag cms:feedback). An entry is
 * published only by an administrator, only if its author ticked the separate publication box, it
 * has a comment and it was marked reviewed (also enforced by the database).
 *
 * A submission is accepted only when every security prerequisite holds (publicWritesStatus) AND the
 * administrator has switched the form on; it then goes through guardPublicWrite (honeypot, size,
 * consent, client address, Turnstile, database rate limit — bucket "feedback") before anything is
 * written. No name, contact details or IP address are stored; logs never contain form contents.
 */

type DbError = { code?: string; message: string };
const missingTable = (code?: string) => code === "PGRST205" || code === "42P01";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_NAMES = new Map<string, string>(eventInventory.map((e) => [e.slug, e.name]));

/* ---------- public ---------- */

/** The administrator's switch. Never throws: unknown (repository mode, no table, error) = off. */
export const feedbackAccepting = cache(async (): Promise<boolean> => {
  if (contentSourceMode() === "repository") return false;
  try {
    const { client } = cmsPublicReadClient([FEEDBACK_TAG]);
    const { data, error } = await client
      .from(CMS_TABLES.feedbackSettings)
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

export type FeedbackFormState =
  { open: true } | { open: false; reason: "prerequisites" | "paused" };

export async function feedbackFormState(): Promise<FeedbackFormState> {
  if (!publicWritesStatus().available) return { open: false, reason: "prerequisites" };
  return (await feedbackAccepting()) ? { open: true } : { open: false, reason: "paused" };
}

interface PublishedRow {
  rating: number;
  event_slug: string | null;
  comment: string | null;
  published_at: string | null;
  is_published?: boolean;
  /** Internal only (never part of PublicFeedback): the visitor agreed to publication. */
  publish_consent: boolean;
  /** Internal only (never part of PublicFeedback): moderation status. */
  status: "new" | "reviewed" | "flagged";
}

const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/**
 * Published rows → what the page shows. Defence in depth (the public client uses the service-role
 * key, so it does not rely on the query or the database alone): a row is shown only when it is
 * published, the visitor consented to publication, it has been reviewed, it has a non-empty comment
 * and a valid publication time, and its rating is a whole number from 1 to 5. Anything else is
 * dropped (the query and the database constraints already exclude it; this is the last line).
 */
export function buildPublicFeedback(rows: readonly PublishedRow[]): PublicFeedback[] {
  return rows.flatMap((r) =>
    r.is_published === true &&
    r.publish_consent === true &&
    r.status === "reviewed" &&
    nonEmpty(r.comment) &&
    nonEmpty(r.published_at) &&
    Number.isFinite(Date.parse(r.published_at)) &&
    Number.isInteger(r.rating) &&
    r.rating >= 1 &&
    r.rating <= 5
      ? [
          {
            rating: r.rating as Rating,
            eventName: r.event_slug ? (EVENT_NAMES.get(r.event_slug) ?? null) : null,
            comment: r.comment,
            publishedAt: r.published_at,
          },
        ]
      : [],
  );
}

/** At most this many published entries are shown, newest first. */
export const PUBLIC_FEEDBACK_LIMIT = 30;

/**
 * Published feedback for /feedback. Repository mode or before the migration → []. Other errors are
 * thrown (the page then leaves the section out). Filters on publication, consent and review status
 * (the database's publication rules, repeated here); `publish_consent` and `status` are read only
 * for the builder's check and never returned.
 */
export const loadPublishedFeedback = cache(async (): Promise<PublicFeedback[]> => {
  if (contentSourceMode() === "repository") return [];
  const { client } = cmsPublicReadClient([FEEDBACK_TAG]);
  const { data, error } = await client
    .from(CMS_TABLES.feedbackEntries)
    .select("rating, event_slug, comment, published_at, is_published, publish_consent, status")
    .eq("is_published", true)
    .eq("publish_consent", true)
    .eq("status", "reviewed")
    .order("published_at", { ascending: false })
    .limit(PUBLIC_FEEDBACK_LIMIT);
  if (error) {
    if (missingTable(error.code)) return [];
    throw new Error(`Reading the published feedback failed: ${error.message}`);
  }
  return buildPublicFeedback(data as unknown as PublishedRow[]);
});

const UNAVAILABLE =
  "Online feedback is not open right now. Please try again later or use the Help Desk.";
const SUBMIT_FAILED = "Your feedback could not be saved. Please try again in a few minutes.";

export interface FeedbackSubmitDeps extends Partial<Omit<PublicWriteDeps, "client">> {
  client?: () => SupabaseClient;
}

/**
 * One public submission. Order: prerequisites → field validation (nothing counted, no network) →
 * guardPublicWrite → the administrator's switch (read fresh) → insert.
 */
export async function submitFeedback(
  data: FormData,
  headers: Headers,
  deps: FeedbackSubmitDeps = {},
): Promise<FeedbackOutcome> {
  const env = deps.env ?? process.env;
  if (!publicWritesStatus(env, deps.notice, deps.siteKey).available)
    return { ok: false, error: UNAVAILABLE };

  const checked = validateFeedback({
    rating: data.get("rating"),
    eventSlug: data.get("eventSlug"),
    comment: data.get("comment"),
    publishConsent: data.get(PUBLISH_CONSENT_FIELD),
  });
  if (!checked.ok)
    return { ok: false, error: "Please fix the marked fields.", errors: checked.errors };

  const client = deps.client ?? (() => cmsAdminClient().client);
  const guard = await guardPublicWrite(
    { form: "feedback", data, headers },
    { ...deps, env, client },
  );
  if (!guard.ok) return { ok: false, error: guard.message };

  const db = client();
  const settings = await db
    .from(CMS_TABLES.feedbackSettings)
    .select("accepting_submissions")
    .eq("id", 1)
    .maybeSingle();
  if (
    settings.error ||
    (settings.data as { accepting_submissions: boolean } | null)?.accepting_submissions !== true
  ) {
    if (settings.error)
      console.error(`[feedback] reading the switch failed (${settings.error.code ?? "no code"})`);
    return { ok: false, error: UNAVAILABLE };
  }

  const { error } = await db.from(CMS_TABLES.feedbackEntries).insert({
    ...checked.payload,
    consent_version: guard.consent.consent_version,
    consented_at: guard.consent.consented_at,
  });
  if (error) {
    // Only the error code — never the feedback itself.
    console.error(`[feedback] saving feedback failed (${error.code ?? "no code"})`);
    return { ok: false, error: SUBMIT_FAILED };
  }
  return { ok: true };
}

/* ---------- admin ---------- */

export interface AdminFeedbackRow {
  id: string;
  rating: number;
  event_slug: string | null;
  comment: string | null;
  publish_consent: boolean;
  status: FeedbackStatus;
  is_published: boolean;
  published_at: string | null;
  admin_note: string | null;
  created_at: string;
  updated_at: string;
}
export interface AdminFeedback {
  entries: AdminFeedbackRow[];
  accepting: boolean;
  settingsVersion: string | null;
}

const ADMIN_SELECT =
  "id, rating, event_slug, comment, publish_consent, status, is_published, published_at, admin_note, created_at, updated_at";

const CONFLICT = "This feedback was changed elsewhere. Reload the page and try again.";
const FAILED = "Something went wrong — nothing was changed. Please try again.";
const NOT_PUBLISHABLE =
  "Only feedback marked Reviewed, with a comment its author agreed to publish, can be published. Unpublish it before marking it New or Flagged.";
const fail = (reason: "conflict" | "failed", error = reason === "conflict" ? CONFLICT : FAILED) =>
  ({ ok: false, reason, error }) as const;
const invalid = (
  errors: Record<string, string>,
  error = "Please fix the marked fields.",
): CollectionOutcome => ({ ok: false, reason: "invalid", error, errors });

/** Every entry (newest first) and the switch. `null` before the migration. */
export async function listFeedbackForAdmin(): Promise<AdminFeedback | null> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const [entries, settings] = await Promise.all([
    client
      .from(CMS_TABLES.feedbackEntries)
      .select(ADMIN_SELECT)
      .order("created_at", { ascending: false }),
    client
      .from(CMS_TABLES.feedbackSettings)
      .select("accepting_submissions, updated_at")
      .eq("id", 1)
      .maybeSingle(),
  ]);
  for (const r of [entries, settings]) {
    if (r.error) {
      if (missingTable(r.error.code)) return null;
      throw new Error(`Loading the feedback failed: ${r.error.message}`);
    }
  }
  const row = settings.data as { accepting_submissions: boolean; updated_at: string } | null;
  return {
    entries: entries.data as unknown as AdminFeedbackRow[],
    accepting: row?.accepting_submissions === true,
    settingsVersion: row?.updated_at ?? null,
  };
}

async function versioned(
  table: string,
  id: string,
  version: string,
  change: { update: object } | { delete: true },
): Promise<{ data: unknown[] | null; error: DbError | null }> {
  const { client } = cmsAdminClient();
  const base = client.from(table);
  const query = "delete" in change ? base.delete() : base.update(change.update);
  const { data, error } = await query.eq("id", id).eq("updated_at", version).select("id");
  return { data: data as unknown[] | null, error };
}

/** Maps a versioned write to an outcome; refreshes /feedback after any change. */
async function finish(result: { data: unknown[] | null; error: DbError | null }) {
  if (result.error?.code === "23514") return fail("failed", NOT_PUBLISHABLE);
  if (result.error) return fail("failed");
  if (!result.data?.length) return fail("conflict");
  await expireFeedback();
  return { ok: true } as const;
}

/** Status and the admin-only note. The submitter's words are never edited. */
export async function moderateFeedback(
  id: string,
  version: string,
  values: { status: unknown; note: unknown },
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!UUID.test(id) || !version) return invalid({}, "This request is not valid.");
  const checked = validateModeration(values);
  if (!checked.ok) return invalid(checked.errors);
  return finish(
    await versioned(CMS_TABLES.feedbackEntries, id, version, { update: checked.payload }),
  );
}

/** Publish / unpublish. The database refuses anything not publishable (see NOT_PUBLISHABLE). */
export async function setFeedbackPublished(
  id: string,
  version: string,
  published: boolean,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!UUID.test(id) || !version) return invalid({}, "This request is not valid.");
  if (typeof published !== "boolean") return invalid({ published: "Choose Publish or Unpublish." });
  return finish(
    await versioned(CMS_TABLES.feedbackEntries, id, version, {
      update: { is_published: published },
    }),
  );
}

/** Deletes one entry now (spam, abuse, or its author's request). Version-checked. */
export async function deleteFeedback(id: string, version: string): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!UUID.test(id) || !version) return invalid({}, "This request is not valid.");
  return finish(await versioned(CMS_TABLES.feedbackEntries, id, version, { delete: true }));
}

export async function setFeedbackAccepting(
  accepting: boolean,
  version: string,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof accepting !== "boolean") return invalid({ accepting: "Choose On or Off." });
  const result = await versioned(CMS_TABLES.feedbackSettings, "1", version, {
    update: { accepting_submissions: accepting },
  });
  if (result.error) return fail("failed");
  if (!result.data?.length)
    return fail("conflict", "The switch was changed elsewhere. Reload the page.");
  await expireFeedback();
  return { ok: true };
}
