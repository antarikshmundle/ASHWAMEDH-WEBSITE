/** Admin view of Feedback (Feature 6). Admin pages only. */

export interface AdminFeedbackView {
  id: string;
  /** updated_at — the optimistic-concurrency version. */
  version: string;
  rating: number;
  eventName: string | null;
  comment: string | null;
  /** The author's separate permission to show the comment on the website. */
  publishConsent: boolean;
  status: string;
  published: boolean;
  /** IST, formatted on the server. */
  publishedAt: string | null;
  note: string | null;
  receivedAt: string;
}

export interface AdminFeedbackSettingsView {
  accepting: boolean;
  version: string | null;
  /** Human-readable security prerequisites that are not met (public writes stay off). */
  missing: string[];
}
