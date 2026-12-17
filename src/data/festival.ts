/**
 * Festival-level content. Only confirmed facts; unknown values are `null` (D2, OD-07, OD-08).
 */

/** Section headings from the reference (panels 06 and 08), shared by homepage previews and pages. */
export const sectionTitles = {
  schedule: "Event Schedule",
  venue: "Campus Map",
} as const;

/**
 * Contact details — all on hold (master prompt §7). Official values become links
 * (src/lib/contact.ts); WhatsApp must be in international format, e.g. "+91 …".
 */
export const contact = {
  phone: null as string | null,
  whatsapp: null as string | null,
  email: null as string | null,
};

/**
 * Official social handles — none yet (OD-08). The footer shows a button per https link
 * listed here and nothing while the list is empty.
 */
export const socialLinks: readonly { label: string; href: string }[] = [];

/** Cultural Night — two nights confirmed; dates TBA. */
export const culturalNight = {
  nights: [
    { label: "Day 1", date: null as string | null },
    { label: "Day 2", date: null as string | null },
  ],
  /** "What's On" — exactly the four confirmed components (OD-14). */
  whatsOn: ["Group Dance", "Singing", "Solo Dance", "Inauguration / Stage Performances"] as const,
};

/**
 * Schedule category rows (docs/ux/page-structures.md). Titles are confirmed festival
 * components; time and venue stay `null` (OD-04, OD-05). No day tabs until official.
 */
export const scheduleRows = (
  [
    {
      key: "inauguration",
      title: "Inauguration Ceremony",
      vertical: "brand",
      href: "/cultural-night",
    },
    { key: "technomedh", title: "Technomedh Events", vertical: "technomedh", href: "/technomedh" },
    { key: "cultural", title: "Cultural Events", vertical: "cultural", href: "/cultural" },
    { key: "sports", title: "Sports Events", vertical: "sports", href: "/sports" },
    {
      key: "cultural-night",
      title: "Cultural Night",
      vertical: "cultural-night",
      href: "/cultural-night",
    },
  ] as const
).map((row) => ({
  ...row,
  time: null as string | null,
  venue: null as string | null,
})) as readonly {
  /** Stable key for the CMS (Phase 10.5: time and venue are editable there). */
  key: "inauguration" | "technomedh" | "cultural" | "sports" | "cultural-night";
  title: string;
  vertical: "brand" | "technomedh" | "cultural" | "sports" | "cultural-night";
  href: string;
  time: string | null;
  venue: string | null;
}[];

/**
 * Official festival days — unknown (OD-04). Not rendered yet: day tabs were deferred (P6-7) and
 * arrive with the CMS schedule editor (docs/architecture/admin-cms.md, 10.5).
 */
export const scheduleDays: readonly { label: string; date: string | null }[] | null = null;

/**
 * Gallery caption used when the admin leaves the caption empty (owner decision 2026-12-17). For
 * images from a previous edition, type a caption with that edition / year instead.
 */
export const galleryDefaultCaption = "ASHWAMEDH 2026";
