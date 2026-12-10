import "server-only";
import { cache } from "react";
import { requireAdmin } from "@/lib/admin/auth";
import { eventInventory } from "@/data/events";
import {
  isEntrantType,
  POINTS_MAX,
  type LeaderboardEntrant,
  type LeaderboardResult,
} from "@/lib/leaderboard";
import type { EventVertical } from "@/types/festival";
import type { CollectionOutcome } from "./collections";
import { contentSourceMode } from "./config";
import {
  validateEntrant,
  validateResult,
  type EntrantValues,
  type ResultValues,
} from "./leaderboard-form";
import { expireLeaderboard } from "./revalidate";
import { CMS_TABLES, LEADERBOARD_TAG } from "./schema";
import { cmsAdminClient, cmsPublicReadClient } from "./server";

/**
 * Leaderboard (Feature 4): entrants (individuals / teams), their event results, and the page's
 * visibility switch.
 *
 * Public: nothing unless the page is visible; then only PUBLISHED results of PUBLISHED entrants
 * (filtered in the queries and again here), and only the public fields — name, affiliation, event
 * and points. Notes, sources and drafts never leave the server. Read through the data cache
 * (cms:leaderboard). Repository mode, or before the migration: no leaderboard (null).
 *
 * Admin: every function checks the session, validates on the server and uses the row's updated_at
 * as its version. Totals are never stored; ranks are calculated from the results (src/lib/leaderboard.ts).
 */

const missingTable = (code?: string) => code === "PGRST205" || code === "42P01";
const EVENTS = new Map<string, (typeof eventInventory)[number]>(
  eventInventory.map((e) => [e.slug, e]),
);
export const verticalOfEvent = (slug: string): EventVertical | undefined =>
  EVENTS.get(slug)?.category;

export interface PublicLeaderboardEvent {
  slug: string;
  name: string;
  vertical: EventVertical;
}
export interface PublicLeaderboard {
  entrants: LeaderboardEntrant[];
  results: LeaderboardResult[];
  /** Events with at least one published result, in inventory order. */
  events: PublicLeaderboardEvent[];
  /** Latest change to a row shown (ISO), or null when nothing is shown. */
  lastUpdated: string | null;
}

type EntrantRow = {
  id: string;
  entrant_type: string;
  name: string;
  affiliation: string | null;
  is_published: boolean;
  updated_at: string;
};
type ResultRow = {
  id: string;
  entrant_id: string;
  event_slug: string;
  points: number;
  note: string | null;
  is_published: boolean;
  source_kind: string;
  source_reference: string;
  source_date: string;
  updated_at: string;
};
const PUBLIC_ENTRANT_SELECT = "id, entrant_type, name, affiliation, is_published, updated_at";
const PUBLIC_RESULT_SELECT = "entrant_id, event_slug, points, is_published, updated_at";
const ADMIN_ENTRANT_SELECT = PUBLIC_ENTRANT_SELECT;
const ADMIN_RESULT_SELECT =
  "id, entrant_id, event_slug, points, note, is_published, source_kind, source_reference, source_date, updated_at";

const validPoints = (p: unknown): p is number =>
  typeof p === "number" && Number.isSafeInteger(p) && p >= 0 && p <= POINTS_MAX;
const later = (a: string | null, b: string) =>
  a === null || Date.parse(b) > Date.parse(a) ? b : a;

/**
 * Pure: published rows → the public leaderboard. Drafts, results of unpublished or unknown
 * entrants, unknown events and invalid points are dropped; only public fields are returned.
 * Exported for tests.
 */
export function buildPublicLeaderboard(
  entrantRows: Pick<
    EntrantRow,
    "id" | "entrant_type" | "name" | "affiliation" | "is_published" | "updated_at"
  >[],
  resultRows: Pick<
    ResultRow,
    "entrant_id" | "event_slug" | "points" | "is_published" | "updated_at"
  >[],
): PublicLeaderboard {
  const published = new Map(
    entrantRows
      .filter((e) => e.is_published === true && isEntrantType(e.entrant_type))
      .map((e) => [e.id, e]),
  );
  const results: LeaderboardResult[] = [];
  const counted = new Set<string>();
  const eventSlugs = new Set<string>();
  let lastUpdated: string | null = null;
  for (const r of resultRows) {
    if (r.is_published !== true || !published.has(r.entrant_id) || !EVENTS.has(r.event_slug))
      continue;
    if (!validPoints(r.points)) continue;
    results.push({ entrantId: r.entrant_id, eventSlug: r.event_slug, points: r.points });
    counted.add(r.entrant_id);
    eventSlugs.add(r.event_slug);
    lastUpdated = later(lastUpdated, r.updated_at);
  }
  const entrants: LeaderboardEntrant[] = [];
  for (const id of counted) {
    const e = published.get(id)!;
    entrants.push({
      id: e.id,
      type: e.entrant_type as LeaderboardEntrant["type"],
      name: e.name,
      affiliation: e.affiliation,
    });
    lastUpdated = later(lastUpdated, e.updated_at);
  }
  return {
    entrants,
    results,
    events: eventInventory
      .filter((e) => eventSlugs.has(e.slug))
      .map((e) => ({ slug: e.slug, name: e.name, vertical: e.category })),
    lastUpdated,
  };
}

/** The public leaderboard, or `null` while it is hidden / not set up. */
export const loadLeaderboard = cache(async (): Promise<PublicLeaderboard | null> => {
  if (contentSourceMode() === "repository") return null;
  const { client } = cmsPublicReadClient([LEADERBOARD_TAG]);
  const settings = await client
    .from(CMS_TABLES.leaderboardSettings)
    .select("is_visible")
    .eq("id", 1)
    .maybeSingle();
  if (settings.error) {
    if (missingTable(settings.error.code)) return null;
    throw new Error(`Reading the leaderboard settings failed: ${settings.error.message}`);
  }
  if ((settings.data as { is_visible: boolean } | null)?.is_visible !== true) return null;
  const [entrants, results] = await Promise.all([
    client
      .from(CMS_TABLES.leaderboardEntrants)
      .select(PUBLIC_ENTRANT_SELECT)
      .eq("is_published", true),
    client
      .from(CMS_TABLES.leaderboardResults)
      .select(PUBLIC_RESULT_SELECT)
      .eq("is_published", true),
  ]);
  const error = entrants.error ?? results.error;
  if (error) {
    if (missingTable(error.code)) return null;
    throw new Error(`Reading the leaderboard failed: ${error.message}`);
  }
  return buildPublicLeaderboard(
    entrants.data as unknown as EntrantRow[],
    results.data as unknown as ResultRow[],
  );
});

/** Whether the public page is visible (footer link). Never throws: unknown = hidden. */
export const leaderboardVisible = cache(async (): Promise<boolean> => {
  if (contentSourceMode() === "repository") return false;
  try {
    const { client } = cmsPublicReadClient([LEADERBOARD_TAG]);
    const { data, error } = await client
      .from(CMS_TABLES.leaderboardSettings)
      .select("is_visible")
      .eq("id", 1)
      .maybeSingle();
    return !error && (data as { is_visible: boolean } | null)?.is_visible === true;
  } catch {
    return false;
  }
});

/* ---------- admin ---------- */

export type AdminEntrantRow = EntrantRow;
export type AdminResultRow = ResultRow;
export interface AdminLeaderboard {
  entrants: AdminEntrantRow[];
  results: AdminResultRow[];
  visible: boolean;
  /** The settings row's version (null if the row is missing). */
  visibilityVersion: string | null;
}

const CONFLICT = "This entry was changed elsewhere. Reload the page and try again.";
const FAILED = "Something went wrong — nothing was changed. Please try again.";
const fail = (reason: "conflict" | "failed", error = reason === "conflict" ? CONFLICT : FAILED) =>
  ({ ok: false, reason, error }) as const;
const invalid = (
  errors: Record<string, string>,
  error = "Please fix the marked fields.",
): CollectionOutcome => ({ ok: false, reason: "invalid", error, errors });

type DbError = { code?: string; message: string };
const DUPLICATE_ENTRANT =
  "A participant or team of this type with this name and affiliation already exists.";
const DUPLICATE_RESULT =
  "This participant or team already has a result for this event — edit that one instead.";

/** Every entrant and result (drafts included), and the visibility switch. `null` before the migration. */
export async function listLeaderboardForAdmin(): Promise<AdminLeaderboard | null> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const [entrants, results, settings] = await Promise.all([
    client.from(CMS_TABLES.leaderboardEntrants).select(ADMIN_ENTRANT_SELECT).order("name"),
    client.from(CMS_TABLES.leaderboardResults).select(ADMIN_RESULT_SELECT).order("event_slug"),
    client
      .from(CMS_TABLES.leaderboardSettings)
      .select("is_visible, updated_at")
      .eq("id", 1)
      .maybeSingle(),
  ]);
  for (const r of [entrants, results, settings]) {
    if (r.error) {
      if (missingTable(r.error.code)) return null;
      throw new Error(`Loading the leaderboard failed: ${r.error.message}`);
    }
  }
  const row = settings.data as { is_visible: boolean; updated_at: string } | null;
  return {
    entrants: entrants.data as unknown as EntrantRow[],
    results: results.data as unknown as ResultRow[],
    visible: row?.is_visible === true,
    visibilityVersion: row?.updated_at ?? null,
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

const done = async (): Promise<CollectionOutcome> => {
  await expireLeaderboard();
  return { ok: true };
};

/* entrants */

export async function createEntrant(values: EntrantValues): Promise<CollectionOutcome> {
  await requireAdmin();
  const checked = validateEntrant(values);
  if (!checked.ok) return invalid(checked.errors);
  const { client } = cmsAdminClient();
  const { error } = await client.from(CMS_TABLES.leaderboardEntrants).insert(checked.payload);
  if (error?.code === "23505") return invalid({ name: DUPLICATE_ENTRANT }, DUPLICATE_ENTRANT);
  if (error) return fail("failed");
  return done();
}

export async function saveEntrant(
  id: string,
  version: string,
  values: EntrantValues,
): Promise<CollectionOutcome> {
  await requireAdmin();
  const checked = validateEntrant(values);
  if (!checked.ok) return invalid(checked.errors);
  const { data, error } = await versioned(CMS_TABLES.leaderboardEntrants, id, version, {
    update: checked.payload,
  });
  if (error?.code === "23505") return invalid({ name: DUPLICATE_ENTRANT }, DUPLICATE_ENTRANT);
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict");
  return done();
}

export async function setEntrantPublished(
  id: string,
  version: string,
  published: boolean,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof published !== "boolean") return invalid({ status: "Choose Draft or Published." });
  const { data, error } = await versioned(CMS_TABLES.leaderboardEntrants, id, version, {
    update: { is_published: published },
  });
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict");
  return done();
}

/** Deletes an entrant (version-checked). Refused while it still has results (delete those first). */
export async function deleteEntrant(id: string, version: string): Promise<CollectionOutcome> {
  await requireAdmin();
  const { data, error } = await versioned(CMS_TABLES.leaderboardEntrants, id, version, {
    delete: true,
  });
  if (error?.code === "23503")
    return fail(
      "failed",
      "This participant or team still has results. Delete its results first, then the entry.",
    );
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict");
  return done();
}

/* results */

const resultError = (error: DbError): CollectionOutcome =>
  error.code === "23505"
    ? invalid({ eventSlug: DUPLICATE_RESULT }, DUPLICATE_RESULT)
    : error.code === "23503"
      ? fail(
          "conflict",
          "The participant / team or the event is not available (deleted, or the event is not set up in the CMS). Reload the page.",
        )
      : fail("failed");

export async function createResult(values: ResultValues): Promise<CollectionOutcome> {
  await requireAdmin();
  const checked = validateResult(values);
  if (!checked.ok) return invalid(checked.errors);
  const { client } = cmsAdminClient();
  const { error } = await client.from(CMS_TABLES.leaderboardResults).insert(checked.payload);
  if (error) return resultError(error);
  return done();
}

export async function saveResult(
  id: string,
  version: string,
  values: ResultValues,
): Promise<CollectionOutcome> {
  await requireAdmin();
  const checked = validateResult(values);
  if (!checked.ok) return invalid(checked.errors);
  const { data, error } = await versioned(CMS_TABLES.leaderboardResults, id, version, {
    update: checked.payload,
  });
  if (error) return resultError(error);
  if (!data?.length) return fail("conflict");
  return done();
}

export async function setResultPublished(
  id: string,
  version: string,
  published: boolean,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof published !== "boolean") return invalid({ status: "Choose Draft or Published." });
  const { data, error } = await versioned(CMS_TABLES.leaderboardResults, id, version, {
    update: { is_published: published },
  });
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict");
  return done();
}

export async function deleteResult(id: string, version: string): Promise<CollectionOutcome> {
  await requireAdmin();
  const { data, error } = await versioned(CMS_TABLES.leaderboardResults, id, version, {
    delete: true,
  });
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict");
  return done();
}

/* visibility */

export async function setLeaderboardVisible(
  visible: boolean,
  version: string,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof visible !== "boolean") return invalid({ visible: "Choose Visible or Hidden." });
  const { data, error } = await versioned(CMS_TABLES.leaderboardSettings, "1", version, {
    update: { is_visible: visible },
  });
  if (error) return fail("failed");
  if (!data?.length)
    return fail("conflict", "The visibility setting was changed elsewhere. Reload the page.");
  return done();
}
