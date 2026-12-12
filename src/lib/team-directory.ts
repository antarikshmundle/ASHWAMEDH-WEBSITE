/**
 * Leadership & Team Directory: the two profile types, the authorities' hierarchy and the order
 * the site shows them in. Pure (no I/O) and outside src/lib/cms, so client components, the server
 * loader and tests share exactly one definition. The database repeats the allowed values
 * (supabase/migrations/20261211120000_cms_team_directory.sql).
 */

export const PROFILE_TYPES = ["authority", "team"] as const;
export type ProfileType = (typeof PROFILE_TYPES)[number];

/** Highest first. "other" = other institutional authorities. */
export const AUTHORITY_TIERS = [
  "principal",
  "vice-principal",
  "hod",
  "faculty-coordinator",
  "other",
] as const;
export type AuthorityTier = (typeof AUTHORITY_TIERS)[number];

export const PROFILE_TYPE_LABELS: Record<ProfileType, string> = {
  authority: "Higher Authority",
  team: "Ashwamedh Team",
};
export const AUTHORITY_TIER_LABELS: Record<AuthorityTier, string> = {
  principal: "Principal",
  "vice-principal": "Vice Principal",
  hod: "Head of Department",
  "faculty-coordinator": "Faculty Coordinator",
  other: "Other institutional authority",
};

export const isProfileType = (value: unknown): value is ProfileType =>
  (PROFILE_TYPES as readonly unknown[]).includes(value);
export const isAuthorityTier = (value: unknown): value is AuthorityTier =>
  (AUTHORITY_TIERS as readonly unknown[]).includes(value);

/** Unknown tiers sort last (the database never stores one). */
export const tierRank = (tier: string | null) => {
  const rank = AUTHORITY_TIERS.indexOf(tier as AuthorityTier);
  return rank === -1 ? AUTHORITY_TIERS.length : rank;
};

export interface OrderedProfile {
  profileType: string;
  authorityTier: string | null;
  sortOrder: number;
}

/**
 * The directory order: every authority before every team profile; authorities by hierarchy, then
 * by the admin's order; team profiles by the admin's order. Stable for equal keys.
 */
export function directoryOrder<T extends OrderedProfile>(profiles: readonly T[]): T[] {
  const key = (p: T) => [
    p.profileType === "authority" ? 0 : 1,
    p.profileType === "authority" ? tierRank(p.authorityTier) : 0,
    p.sortOrder,
  ];
  return profiles
    .map((p, i) => ({ p, i, k: key(p) }))
    .sort((a, b) => a.k[0]! - b.k[0]! || a.k[1]! - b.k[1]! || a.k[2]! - b.k[2]! || a.i - b.i)
    .map(({ p }) => p);
}

/** Initials for a profile without a photo (a neutral monogram — never a stock face). */
export function initials(name: string): string {
  const words = name
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const first = Array.from(words[0] ?? "")[0] ?? "";
  const last = words.length > 1 ? (Array.from(words[words.length - 1]!)[0] ?? "") : "";
  return (first + last).toLocaleUpperCase("en-IN");
}
