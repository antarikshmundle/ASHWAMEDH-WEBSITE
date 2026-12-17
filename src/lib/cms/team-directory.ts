import "server-only";
import { cache } from "react";
import { teamCategoryOrder } from "@/data/team";
import { requireAdmin } from "@/lib/admin/auth";
import { directoryOrder } from "@/lib/team-directory";
import { publicFileUrl } from "./client";
import { validateTeamMember, type TeamValues } from "./collection-form";
import type { CollectionOutcome } from "./collections";
import { contentSourceMode } from "./config";
import { expireCollection } from "./revalidate";
import { BUCKETS, CMS_TABLES, TEAM_TAG } from "./schema";
import { cmsAdminClient, cmsPublicReadClient } from "./server";

/**
 * Leadership & Team Directory (extends the Phase 10.6 team): Higher Authorities and the Ashwamedh
 * Team, from team_members, plus the directory's visibility switch (team_directory_settings).
 *
 * Public: only PUBLISHED profiles, only while the directory is visible, authorities first (by
 * hierarchy, then the admin's order), then team profiles grouped by category: the categories in
 * src/data/team.ts first, in that order, then the rest in the admin's order.
 * Read through the data cache (cms:team). Repository mode, or before the migrations: nothing, and
 * the page keeps its Coming Soon state. Before the directory migration only (the 10.6 table without
 * the new columns), the old list still shows: names and roles as team profiles, no photos.
 *
 * Admin: every function checks the session, validates on the server and uses the row's updated_at
 * as its version. Photos are uploaded through the media pipeline (media-admin.ts).
 */

const TEAM_PHOTO_PATH =
  /^team\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
const missingTable = (code?: string) => code === "PGRST205" || code === "42P01";
/**
 * The 10.6 table exists, but the directory migration's columns do not (yet): an unknown column
 * (42703 / PGRST204), or — reported first when the select embeds the photo — no relationship
 * between team_members and cms_files (PGRST200).
 */
const missingColumn = (code?: string) =>
  code === "42703" || code === "PGRST204" || code === "PGRST200";

export interface PublicProfile {
  id: string;
  name: string;
  /** Designation (authorities) or designation / responsibility (team). */
  designation: string;
  /** Department / institution (authorities) or team / department category (team). */
  affiliation: string;
  description: string | null;
  /** The authorized photo, or null (the site shows a neutral monogram). */
  photo: { src: string; alt: string } | null;
}
export interface PublicTeamGroup {
  label: string;
  members: PublicProfile[];
}
export interface PublicTeamDirectory {
  authorities: PublicProfile[];
  teamGroups: PublicTeamGroup[];
}

type FileCols = { bucket: string; path: string; alt_text: string | null };
type TeamRow = {
  id: string;
  profile_type: string;
  authority_tier: string | null;
  name: string;
  role: string;
  group_label: string;
  description: string | null;
  status: string;
  sort_order: number;
  photo_file_id: string | null;
  photo_authorization: string | null;
  source_kind: string;
  source_reference: string;
  source_date: string;
  updated_at: string;
  photo: FileCols | null;
};
const PUBLIC_SELECT =
  "id, profile_type, authority_tier, name, role, group_label, description, status, sort_order, photo:cms_files!team_members_photo_file_id_fkey(bucket, path, alt_text)";
const LEGACY_PUBLIC_SELECT = "id, name, role, group_label, status, sort_order";
const ADMIN_SELECT = `id, profile_type, authority_tier, name, role, group_label, description, status, sort_order, photo_file_id, photo_authorization, source_kind, source_reference, source_date, updated_at, photo:cms_files!team_members_photo_file_id_fkey(bucket, path, alt_text)`;

/** Public URL of a profile photo — only the exact images-bucket team path. */
function photoUrl(projectUrl: string, file: FileCols | null): string | null {
  if (!file || file.bucket !== BUCKETS.images || !TEAM_PHOTO_PATH.test(file.path)) return null;
  return publicFileUrl(projectUrl, file.bucket, file.path);
}

const ordered = (rows: TeamRow[]) =>
  directoryOrder(
    rows.map((row) => ({
      row,
      profileType: row.profile_type,
      authorityTier: row.authority_tier,
      sortOrder: row.sort_order,
    })),
  ).map(({ row }) => row);

const categoryKey = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();
const CATEGORY_RANK = new Map(teamCategoryOrder.map((label, i) => [categoryKey(label), i]));
const categoryRank = (label: string) => CATEGORY_RANK.get(categoryKey(label)) ?? CATEGORY_RANK.size;

/**
 * Pure: published rows → the public directory (authorities first; team grouped by category: the
 * fixed category order of src/data/team.ts first, then the order of each other category's first
 * profile). Exported for tests.
 */
export function buildDirectory(rows: TeamRow[], projectUrl: string): PublicTeamDirectory {
  const profile = (row: TeamRow): PublicProfile => {
    const src = photoUrl(projectUrl, row.photo);
    return {
      id: row.id,
      name: row.name,
      designation: row.role,
      affiliation: row.group_label,
      description: row.description,
      photo: src ? { src, alt: row.photo?.alt_text ?? "" } : null,
    };
  };
  const authorities: PublicProfile[] = [];
  const groups = new Map<string, PublicTeamGroup>();
  // The query asks for published rows only; a disabled (draft) profile is never shown regardless.
  for (const row of ordered(rows.filter((r) => r.status === "published"))) {
    if (row.profile_type === "authority") {
      authorities.push(profile(row));
      continue;
    }
    const group = groups.get(row.group_label) ?? { label: row.group_label, members: [] };
    group.members.push(profile(row));
    groups.set(row.group_label, group);
  }
  // Array.prototype.sort is stable: unlisted categories keep the order of their first profile.
  const teamGroups = [...groups.values()].sort(
    (a, b) => categoryRank(a.label) - categoryRank(b.label),
  );
  return { authorities, teamGroups };
}

const EMPTY: PublicTeamDirectory = { authorities: [], teamGroups: [] };

/**
 * The directory's visibility. Missing table (before the migration) or missing row: visible, the
 * migration's default — the page then behaves as it did before the switch existed.
 */
async function directoryVisible(client: ReturnType<typeof cmsPublicReadClient>["client"]) {
  const { data, error } = await client
    .from(CMS_TABLES.teamDirectory)
    .select("is_visible")
    .eq("id", 1)
    .maybeSingle();
  if (error) {
    if (missingTable(error.code)) return true;
    throw new Error(`Reading the directory settings failed: ${error.message}`);
  }
  return (data as { is_visible: boolean } | null)?.is_visible !== false;
}

/** The public directory, or `null` while the admin has hidden it. */
export const loadTeamDirectory = cache(async (): Promise<PublicTeamDirectory | null> => {
  if (contentSourceMode() === "repository") return EMPTY;
  const { client, credentials } = cmsPublicReadClient([TEAM_TAG]);
  if (!(await directoryVisible(client))) return null;
  const query = (select: string) =>
    client
      .from(CMS_TABLES.team)
      .select(select)
      .eq("status", "published")
      .order("sort_order")
      .order("created_at");
  let { data, error } = await query(PUBLIC_SELECT);
  if (error && missingColumn(error.code)) {
    // Before the directory migration: the 10.6 list, as team profiles without photos.
    ({ data, error } = await query(LEGACY_PUBLIC_SELECT));
    if (!error)
      data = (data as unknown as Partial<TeamRow>[]).map((row) => ({
        ...row,
        profile_type: "team",
        authority_tier: null,
        description: null,
        photo: null,
      })) as never;
  }
  if (error) {
    if (missingTable(error.code)) return EMPTY;
    throw new Error(`Reading the team failed: ${error.message}`);
  }
  return buildDirectory(data as unknown as TeamRow[], credentials.url);
});

/* ---------- admin ---------- */

export type AdminTeamMember = Omit<TeamRow, "photo"> & {
  photoUrl: string | null;
  photoAlt: string | null;
};
export interface AdminTeamDirectory {
  members: AdminTeamMember[];
  visible: boolean;
  /** The settings row's version (null if the row is missing). */
  visibilityVersion: string | null;
}

const CONFLICT = "This profile was changed elsewhere. Reload the page and try again.";
const FAILED = "Something went wrong — nothing was changed. Please try again.";
const fail = (reason: "conflict" | "failed", error = reason === "conflict" ? CONFLICT : FAILED) =>
  ({ ok: false, reason, error }) as const;
const invalid = (errors: Record<string, string>): CollectionOutcome => ({
  ok: false,
  reason: "invalid",
  error: "Please fix the marked fields.",
  errors,
});

/**
 * Every profile (any status) in the directory order, and the visibility switch. `null` before the
 * migrations (no table, or the 10.6 table without the directory columns / settings table).
 */
export async function listTeamDirectoryForAdmin(): Promise<AdminTeamDirectory | null> {
  await requireAdmin();
  const { client, credentials } = cmsAdminClient();
  const members = await client
    .from(CMS_TABLES.team)
    .select(ADMIN_SELECT)
    .order("sort_order")
    .order("created_at");
  if (members.error) {
    if (missingTable(members.error.code) || missingColumn(members.error.code)) return null;
    throw new Error(`Loading the team failed: ${members.error.message}`);
  }
  const settings = await client
    .from(CMS_TABLES.teamDirectory)
    .select("is_visible, updated_at")
    .eq("id", 1)
    .maybeSingle();
  if (settings.error) {
    if (missingTable(settings.error.code)) return null;
    throw new Error(`Loading the directory settings failed: ${settings.error.message}`);
  }
  const row = settings.data as { is_visible: boolean; updated_at: string } | null;
  return {
    members: ordered(members.data as unknown as TeamRow[]).map(({ photo, ...m }) => ({
      ...m,
      photoUrl: photoUrl(credentials.url, photo),
      photoAlt: photo?.alt_text ?? null,
    })),
    visible: row?.is_visible !== false,
    visibilityVersion: row?.updated_at ?? null,
  };
}

export async function createTeamMember(values: TeamValues): Promise<CollectionOutcome> {
  await requireAdmin();
  const checked = validateTeamMember(values);
  if (!checked.ok) return invalid(checked.errors);
  const { client } = cmsAdminClient();
  const last = await client
    .from(CMS_TABLES.team)
    .select("sort_order")
    .order("sort_order", { ascending: false })
    .limit(1);
  if (last.error) return fail("failed");
  const sort_order = ((last.data as { sort_order: number }[])[0]?.sort_order ?? -1) + 1;
  const { error } = await client.from(CMS_TABLES.team).insert({ ...checked.payload, sort_order });
  if (error) return fail("failed");
  await expireCollection("team");
  return { ok: true };
}

/** Type, tier, name, designation, category, description, status and source (version-checked). */
export async function saveTeamMember(
  id: string,
  version: string,
  values: TeamValues,
): Promise<CollectionOutcome> {
  await requireAdmin();
  const checked = validateTeamMember(values);
  if (!checked.ok) return invalid(checked.errors);
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(CMS_TABLES.team)
    .update(checked.payload)
    .eq("id", id)
    .eq("updated_at", version)
    .select("id");
  if (error) return fail("failed");
  if (!data?.length) return fail("conflict");
  await expireCollection("team");
  return { ok: true };
}

const rpcFailure = (message: string) =>
  fail(/cms_version_conflict|cms_unknown_item/.test(message) ? "conflict" : "failed");

/** Deletes a profile (version-checked); its photo is only detached (cleanup after 24 h). */
export async function deleteTeamMember(id: string, version: string): Promise<CollectionOutcome> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const { error } = await client.rpc("cms_delete_team_member", {
    p_id: id,
    p_expected_updated_at: version,
  });
  if (error) return rpcFailure(error.message);
  await expireCollection("team");
  return { ok: true };
}

/** Removes a profile's photo and its authorization (version-checked); the file is detached. */
export async function removeTeamPhoto(id: string, version: string): Promise<CollectionOutcome> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const { error } = await client.rpc("cms_remove_team_photo", {
    p_id: id,
    p_expected_updated_at: version,
  });
  if (error) return rpcFailure(error.message);
  await expireCollection("team");
  return { ok: true };
}

/** Shows or hides the whole directory on the public site (version-checked). */
export async function setTeamDirectoryVisible(
  visible: boolean,
  version: string,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof visible !== "boolean") return invalid({ visible: "Choose Visible or Hidden." });
  const { client } = cmsAdminClient();
  const { data, error } = await client
    .from(CMS_TABLES.teamDirectory)
    .update({ is_visible: visible })
    .eq("id", 1)
    .eq("updated_at", version)
    .select("id");
  if (error) return fail("failed");
  if (!data?.length)
    return fail("conflict", "The directory setting was changed elsewhere. Reload the page.");
  await expireCollection("team");
  return { ok: true };
}
