/**
 * National emergency helplines verified on 2026-12-09 against official Government of India
 * sources. The same values are seeded by supabase/migrations/20261212120000_cms_emergency_contacts.sql
 * (a unit test keeps both in step). The site uses this list only when the CMS database is not in
 * use or cannot be read, so the emergency page never goes blank; otherwise the admin-managed rows
 * apply. Festival contacts are never listed here — they come only from the admin, once confirmed.
 *
 * Sources:
 *   - NCDC (Ministry of Health & Family Welfare), "Emergency Preparedness Checklist":
 *     "In Emergency call: Police-100, Fire-101, Ambulance-102, National Emergency-112".
 *   - National Health Mission, "ERS/Patient Transport Service": "Dial 108 is predominantly an
 *     emergency response system, primarily designed to attend to patients of critical care,
 *     trauma and accident victims".
 */

export const NCDC_CHECKLIST = "https://ncdc.mohfw.gov.in/uploads/pdf/extreme4.pdf";
export const NHM_ERS = "https://nhm.gov.in/index1.php?lang=1&level=2&sublinkid=1217&lid=189";

export interface VerifiedHelpline {
  category: "emergency-response" | "police" | "fire" | "ambulance";
  name: string;
  phone: string;
  description: string;
  sourceUrl: string;
}

export const verifiedNationalHelplines: readonly VerifiedHelpline[] = [
  {
    category: "emergency-response",
    name: "National Emergency Number",
    phone: "112",
    description: "National emergency number.",
    sourceUrl: NCDC_CHECKLIST,
  },
  {
    category: "police",
    name: "Police",
    phone: "100",
    description: "Police emergency.",
    sourceUrl: NCDC_CHECKLIST,
  },
  {
    category: "fire",
    name: "Fire",
    phone: "101",
    description: "Fire emergency.",
    sourceUrl: NCDC_CHECKLIST,
  },
  {
    category: "ambulance",
    name: "Ambulance",
    phone: "102",
    description: "Ambulance (National Ambulance Service).",
    sourceUrl: NCDC_CHECKLIST,
  },
  {
    category: "ambulance",
    name: "Emergency Ambulance (Dial 108)",
    phone: "108",
    description: "Emergency response for critical care, trauma and accident victims.",
    sourceUrl: NHM_ERS,
  },
];
