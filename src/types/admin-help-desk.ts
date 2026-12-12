/** Admin view of the Help Desk (Feature 5). Personal data: admin pages only. */

export interface AdminHelpRequestView {
  id: string;
  /** updated_at — the optimistic-concurrency version. */
  version: string;
  reference: string;
  category: string;
  name: string;
  email: string | null;
  phone: string | null;
  /** tel: link built from the digits, or null. */
  telHref: string | null;
  eventName: string | null;
  message: string;
  status: string;
  response: string | null;
  /** IST, formatted on the server. */
  receivedAt: string;
  closedAt: string | null;
  /** When the request becomes eligible for deletion (IST), once closed. */
  eligibleFrom: string | null;
}

export interface AdminHelpDeskSettingsView {
  accepting: boolean;
  version: string | null;
  /** Human-readable security prerequisites that are not met (public writes stay off). */
  missing: string[];
}
