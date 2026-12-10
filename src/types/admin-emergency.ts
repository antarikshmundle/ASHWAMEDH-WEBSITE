import type { ContactType } from "@/lib/emergency";

/** Emergency Contacts as the admin manager sees them (serializable; no credentials). */
export interface AdminEmergencyContactView {
  id: string;
  /** The row's updated_at: the version every change is checked against. */
  version: string;
  contactType: ContactType;
  category: string;
  name: string;
  designation: string;
  phone: string;
  description: string;
  enabled: boolean;
  sourceKind: string;
  sourceReference: string;
  sourceDate: string;
}

export interface AdminEmergencySettingsView {
  visible: boolean;
  /** The settings row's version; null if the row is missing (the switch is then unavailable). */
  version: string | null;
}
