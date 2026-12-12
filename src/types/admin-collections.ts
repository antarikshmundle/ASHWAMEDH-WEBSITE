/**
 * Plain data for the admin Gallery and Team managers (Phase 10.6). Outside src/lib/cms so client
 * components can use the types.
 */

export interface SourceFields {
  sourceKind: string;
  sourceReference: string;
  sourceDate: string;
}

export interface AdminGalleryItemView extends SourceFields {
  id: string;
  version: string;
  caption: string;
  altText: string;
  status: "draft" | "published";
  /** Public Storage URL of the image (null if the stored path is unexpected). */
  url: string | null;
}

export interface AdminTeamMemberView extends SourceFields {
  id: string;
  version: string;
  /** "authority" (Higher Authorities) or "team" (Ashwamedh Team). */
  profileType: "authority" | "team";
  /** Authorities only (see src/lib/team-directory.ts); "" for team profiles. */
  authorityTier: string;
  name: string;
  /** Designation / responsibility. */
  role: string;
  /** Department / institution (authorities) or team / department category. */
  groupLabel: string;
  description: string;
  /** Published = enabled (shown); Draft = disabled (never shown). */
  status: "draft" | "published";
  /** Public Storage URL of the authorized photo (null: none, or an unexpected stored path). */
  photoUrl: string | null;
  photoAlt: string;
  /** The recorded official authorization of the photo ("" without a photo). */
  photoAuthorization: string;
}

/** The whole directory's visibility switch on /team. */
export interface AdminTeamDirectoryView {
  visible: boolean;
  /** The settings row's version; null if the row is missing (the switch is then unavailable). */
  version: string | null;
}
