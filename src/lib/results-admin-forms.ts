/**
 * Results & Trophy admin forms (R2-5): the field names the forms render and the Server Actions /
 * parsers read (src/lib/cms/results-form.ts, src/lib/tie-resolution.ts), plus the checks made BEFORE
 * a confirmation dialog opens. Pure — no DOM, no I/O — so client components and tests share it.
 *
 * These checks only avoid pointless dialogs; the server validates everything again and is the only
 * authority (requireAdmin, parsers, R2-1 validators, database guards).
 */

/** Form field names = the keys the result actions and parsers read. */
export const RESULT_FIELDS = {
  department: "departmentId",
  position: "position",
  points: "points",
  note: "adminNote",
  status: "status",
  voidReason: "voidReason",
  sourceKind: "sourceKind",
  sourceReference: "sourceReference",
  sourceDate: "sourceDate",
} as const;

/** Tie decision form field names (recordTieResolutionAction). */
export const TIE_FIELDS = {
  choices: "departmentIds",
  reason: "reason",
  publish: "publish",
} as const;

/**
 * The action input of a form: what the admin typed, then the FIXED values of the form (event,
 * trophy, Dance position) on top — a field of the same name typed or injected by the user can
 * never override them.
 */
export const withFixedValues = (
  typed: Record<string, unknown>,
  fixed: Record<string, string>,
): Record<string, unknown> => ({ ...typed, ...fixed });

export const VOID_REASON_REQUIRED = "Give the reason for voiding this result.";

/** Error for an empty void reason (checked before the "cannot be undone" dialog), or null. */
export const voidReasonError = (reason: string): string | null =>
  reason.trim() ? null : VOID_REASON_REQUIRED;

export const voidConfirmMessage = (label: string) =>
  `Void ${label}?\n\nThis CANNOT be undone: a voided result can never be published or edited again. It stays in the history. To correct it, enter a new result afterwards.`;

/** Errors of the tie form that make a confirmation pointless (no choice, no reason). */
export function tieInputErrors(chosen: readonly string[], reason: string): Record<string, string> {
  const errors: Record<string, string> = {};
  if (chosen.length === 0) errors.departmentIds = "Choose at least one of the tied departments.";
  if (!reason.trim()) errors.reason = "Give a reason.";
  return errors;
}

export function tieConfirmMessage(input: {
  label: string;
  choices: readonly { id: string; name: string; points: number }[];
  chosen: readonly string[];
  replacing: boolean;
}): string {
  const names = input.choices.filter((c) => input.chosen.includes(c.id)).map((c) => c.name);
  return [
    `Record this ${input.label} decision?`,
    "",
    `Tied: ${input.choices.map((c) => `${c.name} (${c.points})`).join(", ")}`,
    `Chosen: ${names.join(", ")}${names.length > 1 ? " (joint award)" : ""}`,
    input.replacing ? "This replaces the current decision (it stays in the history)." : "",
  ]
    .join("\n")
    .trimEnd();
}

/**
 * The tie decision action input. Only the admin's choices, reason and publish flag come from the
 * form; the trophy, the decision the admin saw and the fingerprint come from the server's view.
 */
export function tiePayload(input: {
  trophy: string;
  chosen: readonly string[];
  reason: string;
  /** The checkbox value ("on" when ticked, null otherwise). */
  publish: unknown;
  currentId: string | null;
  fingerprint: string;
}) {
  return {
    trophy: input.trophy,
    departmentIds: [...input.chosen],
    reason: input.reason,
    publish: input.publish === "on",
    expectedCurrentId: input.currentId ?? "",
    seenFingerprint: input.fingerprint,
  };
}
