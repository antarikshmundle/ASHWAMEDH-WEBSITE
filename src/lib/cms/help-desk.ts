import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin/auth";
import { contentSourceMode } from "@/lib/cms/config";
import type { CollectionOutcome } from "@/lib/cms/collections";
import { expireHelpDesk } from "@/lib/cms/revalidate";
import { CMS_TABLES, HELP_DESK_TAG } from "@/lib/cms/schema";
import { cmsAdminClient, cmsPublicReadClient } from "@/lib/cms/server";
import {
  newReference,
  validateHelpRequest,
  validateHelpUpdate,
  type HelpCategory,
  type HelpStatus,
  type SubmitOutcome,
} from "@/lib/help-desk";
import {
  guardPublicWrite,
  publicWritesStatus,
  type PublicWriteDeps,
} from "@/lib/security/public-write";

/**
 * Help Desk (Feature 5) — server only.
 *
 * Public: the page reads ONLY the "accepting requests" switch (cached, tag cms:help-desk). There is
 * no public read of any request. A submission is accepted only when every security prerequisite
 * holds (publicWritesStatus: approved privacy notice, Turnstile, rate-limit secret, database,
 * PUBLIC_WRITES_ENABLED) AND the administrator has switched the form on. It then goes through
 * guardPublicWrite (honeypot, size, consent, client address, Turnstile, database rate limit) before
 * anything is written. The client IP is never stored; logs never contain form contents.
 *
 * Admin: list, status / reply, delete, and the switch — each re-checks the session; updates are
 * version-checked (updated_at).
 */

type DbError = { code?: string; message: string };
const missingTable = (code?: string) => code === "PGRST205" || code === "42P01";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ---------- public ---------- */

/** The administrator's switch. Never throws: unknown (repository mode, no table, error) = off. */
export const helpDeskAccepting = cache(async (): Promise<boolean> => {
  if (contentSourceMode() === "repository") return false;
  try {
    const { client } = cmsPublicReadClient([HELP_DESK_TAG]);
    const { data, error } = await client
      .from(CMS_TABLES.helpDeskSettings)
      .select("accepting_requests")
      .eq("id", 1)
      .maybeSingle();
    return !error && (data as { accepting_requests: boolean } | null)?.accepting_requests === true;
  } catch {
    return false;
  }
});

export type HelpDeskFormState =
  | { open: true }
  /** prerequisites: the security set-up is incomplete; paused: the administrator switched it off. */
  | { open: false; reason: "prerequisites" | "paused" };

export async function helpDeskFormState(): Promise<HelpDeskFormState> {
  if (!publicWritesStatus().available) return { open: false, reason: "prerequisites" };
  return (await helpDeskAccepting()) ? { open: true } : { open: false, reason: "paused" };
}

export type { SubmitOutcome };

const UNAVAILABLE =
  "Online help requests are not open right now. Please use the official contacts on the Contact page.";
const SUBMIT_FAILED = "Your request could not be saved. Please try again in a few minutes.";

export interface SubmitDeps extends Partial<Omit<PublicWriteDeps, "client">> {
  client?: () => SupabaseClient;
  reference?: () => string;
}

/**
 * Handles one public submission. Order: prerequisites → field validation (nothing counted, no
 * network) → guardPublicWrite → the administrator's switch (read fresh) → insert.
 */
export async function submitHelpRequest(
  data: FormData,
  headers: Headers,
  deps: SubmitDeps = {},
): Promise<SubmitOutcome> {
  const env = deps.env ?? process.env;
  const status = publicWritesStatus(env, deps.notice, deps.siteKey);
  if (!status.available) return { ok: false, error: UNAVAILABLE };

  const field = (name: string) => data.get(name);
  const checked = validateHelpRequest({
    category: field("category"),
    name: field("name"),
    email: field("email"),
    phone: field("phone"),
    eventSlug: field("eventSlug"),
    message: field("message"),
  });
  if (!checked.ok)
    return { ok: false, error: "Please fix the marked fields.", errors: checked.errors };

  const client = deps.client ?? (() => cmsAdminClient().client);
  const guard = await guardPublicWrite(
    { form: "help-desk", data, headers },
    { ...deps, env, client },
  );
  if (!guard.ok) return { ok: false, error: guard.message };

  const db = client();
  const settings = await db
    .from(CMS_TABLES.helpDeskSettings)
    .select("accepting_requests")
    .eq("id", 1)
    .maybeSingle();
  if (
    settings.error ||
    (settings.data as { accepting_requests: boolean } | null)?.accepting_requests !== true
  ) {
    if (settings.error)
      console.error(`[help-desk] reading the switch failed (${settings.error.code ?? "no code"})`);
    return { ok: false, error: UNAVAILABLE };
  }

  const reference = deps.reference ?? (() => newReference());
  for (let attempt = 0; attempt < 3; attempt++) {
    const ref = reference();
    const { error } = await db.from(CMS_TABLES.helpRequests).insert({
      ...checked.payload,
      reference: ref,
      consent_version: guard.consent.consent_version,
      consented_at: guard.consent.consented_at,
    });
    if (!error) return { ok: true, reference: ref };
    // A reference collision (40 random bits) is retried; anything else is a failure. Only the
    // error code is logged — never the request's contents.
    if (error.code !== "23505") {
      console.error(`[help-desk] saving a request failed (${error.code ?? "no code"})`);
      return { ok: false, error: SUBMIT_FAILED };
    }
  }
  console.error("[help-desk] saving a request failed (reference collisions)");
  return { ok: false, error: SUBMIT_FAILED };
}

/* ---------- admin ---------- */

export interface AdminHelpRequestRow {
  id: string;
  reference: string;
  category: HelpCategory;
  name: string;
  contact_email: string | null;
  contact_phone: string | null;
  event_slug: string | null;
  message: string;
  status: HelpStatus;
  response: string | null;
  consent_version: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}
export interface AdminHelpDesk {
  requests: AdminHelpRequestRow[];
  accepting: boolean;
  /** The settings row's version (null if the row is missing). */
  settingsVersion: string | null;
}

const ADMIN_SELECT =
  "id, reference, category, name, contact_email, contact_phone, event_slug, message, status, response, consent_version, created_at, updated_at, closed_at";

const CONFLICT = "This request was changed elsewhere. Reload the page and try again.";
const FAILED = "Something went wrong — nothing was changed. Please try again.";
const fail = (reason: "conflict" | "failed", error = reason === "conflict" ? CONFLICT : FAILED) =>
  ({ ok: false, reason, error }) as const;
const invalid = (
  errors: Record<string, string>,
  error = "Please fix the marked fields.",
): CollectionOutcome => ({ ok: false, reason: "invalid", error, errors });

/** Every request (newest first) and the switch. `null` before the migration. */
export async function listHelpDeskForAdmin(): Promise<AdminHelpDesk | null> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const [requests, settings] = await Promise.all([
    client
      .from(CMS_TABLES.helpRequests)
      .select(ADMIN_SELECT)
      .order("created_at", { ascending: false }),
    client
      .from(CMS_TABLES.helpDeskSettings)
      .select("accepting_requests, updated_at")
      .eq("id", 1)
      .maybeSingle(),
  ]);
  for (const r of [requests, settings]) {
    if (r.error) {
      if (missingTable(r.error.code)) return null;
      throw new Error(`Loading the help desk failed: ${r.error.message}`);
    }
  }
  const row = settings.data as { accepting_requests: boolean; updated_at: string } | null;
  return {
    requests: requests.data as unknown as AdminHelpRequestRow[],
    accepting: row?.accepting_requests === true,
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

/** Status and reply / notes. `closed_at` is maintained by the database. */
export async function updateHelpRequest(
  id: string,
  version: string,
  values: { status: unknown; response: unknown },
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!UUID.test(id) || !version) return invalid({}, "This request is not valid.");
  const checked = validateHelpUpdate(values);
  if (!checked.ok) return invalid(checked.errors);
  const { data, error } = await versioned(CMS_TABLES.helpRequests, id, version, {
    update: checked.payload,
  });
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict");
  return { ok: true };
}

/** Deletes one request now (e.g. spam, or a person's deletion request). Version-checked. */
export async function deleteHelpRequest(id: string, version: string): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!UUID.test(id) || !version) return invalid({}, "This request is not valid.");
  const { data, error } = await versioned(CMS_TABLES.helpRequests, id, version, { delete: true });
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict");
  return { ok: true };
}

export async function setHelpDeskAccepting(
  accepting: boolean,
  version: string,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof accepting !== "boolean") return invalid({ accepting: "Choose On or Off." });
  const { data, error } = await versioned(CMS_TABLES.helpDeskSettings, "1", version, {
    update: { accepting_requests: accepting },
  });
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict", "The switch was changed elsewhere. Reload the page.");
  await expireHelpDesk();
  return { ok: true };
}
