import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { eventInventory } from "@/data/events";
import { privacyNotice as approvedNotice, type PrivacyNotice } from "@/data/privacy";
import { requireAdmin } from "@/lib/admin/auth";
import {
  certificateTypeLabel,
  newCertificateCode,
  normalizeCertificateCode,
  type CertificateStatus,
  type CertificateType,
  type VerificationResult,
} from "@/lib/certificates";
import {
  validateCertificate,
  validateNote,
  type CertificateValues,
} from "@/lib/cms/certificate-form";
import { contentSourceMode } from "@/lib/cms/config";
import type { CollectionOutcome } from "@/lib/cms/collections";
import { expireCertificates } from "@/lib/cms/revalidate";
import { CERTIFICATES_TAG, CMS_TABLES } from "@/lib/cms/schema";
import { cmsAdminClient, cmsPublicReadClient } from "@/lib/cms/server";
import { ipInNetworks, rateLimitIpKey } from "@/lib/security/cidr";
import { clientIp } from "@/lib/security/client-ip";
import { databaseConfigured } from "@/lib/security/database";
import { CERTIFICATE_VERIFY_LIMITS } from "@/lib/security/limits";
import { trustedNetworks, type PublicWriteRequirement } from "@/lib/security/public-write";
import { publicWriteHit, rateLimitHashSecret, rateLimitSubject } from "@/lib/security/rate-limit";

/**
 * Digital certificates (Feature 7) — server only.
 *
 * Public verification (/verify-certificate) is available only when the CMS database, the
 * rate-limit secret and an APPROVED privacy notice exist (verification shows a participant's name
 * to whoever holds the ID) AND the administrator has switched it on. Each check is rate-limited per
 * keyed-hash IP and globally (fails closed), then reads one issued or revoked record by its exact
 * ID — uncached, so a revocation applies at once. It returns only the name, type, event and issue
 * date (revoked: only that it is revoked). Drafts look exactly like unknown IDs. Nothing typed is
 * logged.
 *
 * Admin: create (draft, random ID), edit drafts, issue, revoke, note, delete drafts, the switch —
 * each re-checks the session; every change is version-checked; the database enforces the lifecycle.
 */

type Env = Partial<Record<string, string | undefined>>;
type DbError = { code?: string; message: string };
const missingTable = (code?: string) => code === "PGRST205" || code === "42P01";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_NAMES = new Map<string, string>(eventInventory.map((e) => [e.slug, e.name]));

/* ---------- availability ---------- */

export type VerificationRequirement = Extract<
  PublicWriteRequirement,
  "CMS_DATABASE" | "RATE_LIMIT_HASH_SECRET" | "APPROVED_PRIVACY_NOTICE"
>;

export function verificationPrerequisites(
  env: Env = process.env,
  notice: PrivacyNotice | null = approvedNotice,
): VerificationRequirement[] {
  const missing: VerificationRequirement[] = [];
  if (!databaseConfigured(env)) missing.push("CMS_DATABASE");
  if (!rateLimitHashSecret(env)) missing.push("RATE_LIMIT_HASH_SECRET");
  if (!notice) missing.push("APPROVED_PRIVACY_NOTICE");
  return missing;
}

/** The administrator's switch (cached). Never throws: unknown = off. */
export const verificationEnabled = cache(async (): Promise<boolean> => {
  if (contentSourceMode() === "repository") return false;
  try {
    const { client } = cmsPublicReadClient([CERTIFICATES_TAG]);
    const { data, error } = await client
      .from(CMS_TABLES.certificateSettings)
      .select("verification_enabled")
      .eq("id", 1)
      .maybeSingle();
    return (
      !error && (data as { verification_enabled: boolean } | null)?.verification_enabled === true
    );
  } catch {
    return false;
  }
});

/** Whether /verify-certificate offers verification (page state and the footer link). Never throws. */
export async function verificationAvailable(): Promise<boolean> {
  if (verificationPrerequisites().length) return false;
  return verificationEnabled();
}

/* ---------- public verification ---------- */

export interface VerifyDeps {
  env?: Env;
  notice?: PrivacyNotice | null;
  /** The service-role client; used only after the local checks. */
  client?: () => SupabaseClient;
}

interface PublicRow {
  certificate_code: string;
  participant_name: string;
  certificate_type: CertificateType;
  event_slug: string | null;
  issue_date: string;
  status: CertificateStatus;
}
/** The only columns verification ever reads. */
export const VERIFY_SELECT =
  "certificate_code, participant_name, certificate_type, event_slug, issue_date, status";

/**
 * One verification. Order: prerequisites → ID format (no network, nothing counted) → client
 * address → rate limit (per IP, then global; fails closed) → the switch (fresh) → lookup.
 */
export async function verifyCertificate(
  input: unknown,
  headers: Headers,
  deps: VerifyDeps = {},
): Promise<VerificationResult> {
  const env = deps.env ?? process.env;
  const notice = deps.notice === undefined ? approvedNotice : deps.notice;
  if (verificationPrerequisites(env, notice).length) return { kind: "unavailable" };

  const code = normalizeCertificateCode(input);
  if (!code) return { kind: "invalid-format" };

  const ip = clientIp(headers, env);
  if (!ip) return { kind: "unavailable" };

  // Everything from here touches the database (or the hash): any unexpected throw / rejection is
  // answered as "unavailable" — never an unhandled page error. Logs carry the error name only
  // (a message could echo the ID or a name).
  try {
    const client = (deps.client ?? (() => cmsAdminClient().client))();
    const limits = CERTIFICATE_VERIFY_LIMITS;
    const trusted = trustedNetworks(env);
    const inTrusted = trusted.status === "ok" && ipInNetworks(ip, trusted.networks);
    try {
      const hit = await publicWriteHit(client, {
        bucket: limits.bucket,
        ipSubject: await rateLimitSubject(
          rateLimitHashSecret(env)!,
          limits.bucket,
          rateLimitIpKey(ip),
        ),
        ipLimit: inTrusted ? limits.trustedPerIp : limits.perIp,
        globalLimit: limits.global,
        windowSeconds: limits.windowSeconds,
      });
      if (!hit.allowed) return { kind: "rate-limited" };
    } catch (error) {
      console.error(`[certificates] verification rate limit unavailable (${safeErrorName(error)})`);
      return { kind: "unavailable" };
    }

    const settings = await client
      .from(CMS_TABLES.certificateSettings)
      .select("verification_enabled")
      .eq("id", 1)
      .maybeSingle();
    if (
      settings.error ||
      (settings.data as { verification_enabled: boolean } | null)?.verification_enabled !== true
    )
      return { kind: "unavailable" };

    const { data, error } = await client
      .from(CMS_TABLES.certificates)
      .select(VERIFY_SELECT)
      .eq("certificate_code", code)
      .in("status", ["issued", "revoked"])
      .maybeSingle();
    if (error) {
      console.error(`[certificates] verification lookup failed (${error.code ?? "no code"})`);
      return { kind: "unavailable" };
    }
    return toVerificationResult(data as PublicRow | null);
  } catch (error) {
    console.error(`[certificates] verification failed unexpectedly (${safeErrorName(error)})`);
    return { kind: "unavailable" };
  }
}

/** A log-safe identifier for a thrown value: its class name only, never its message. */
function safeErrorName(error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error;
  return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : "UnknownError";
}

/** A looked-up row → what the public may see. Drafts (or anything unexpected) = not found. */
export function toVerificationResult(row: PublicRow | null): VerificationResult {
  if (!row) return { kind: "not-found" };
  if (row.status === "revoked") return { kind: "revoked", code: row.certificate_code };
  if (row.status !== "issued") return { kind: "not-found" };
  return {
    kind: "valid",
    code: row.certificate_code,
    name: row.participant_name,
    type: certificateTypeLabel(row.certificate_type),
    event: row.event_slug ? (EVENT_NAMES.get(row.event_slug) ?? null) : null,
    issueDate: row.issue_date,
  };
}

/* ---------- admin ---------- */

export interface AdminCertificateRow {
  id: string;
  certificate_code: string;
  participant_name: string;
  certificate_type: CertificateType;
  event_slug: string | null;
  issue_date: string;
  status: CertificateStatus;
  issued_at: string | null;
  revoked_at: string | null;
  admin_note: string | null;
  source_kind: string;
  source_reference: string;
  source_date: string;
  created_at: string;
  updated_at: string;
}
export interface AdminCertificates {
  certificates: AdminCertificateRow[];
  enabled: boolean;
  settingsVersion: string | null;
}

const ADMIN_SELECT =
  "id, certificate_code, participant_name, certificate_type, event_slug, issue_date, status, issued_at, revoked_at, admin_note, source_kind, source_reference, source_date, created_at, updated_at";

const CONFLICT = "This certificate was changed elsewhere. Reload the page and try again.";
const FAILED = "Something went wrong — nothing was changed. Please try again.";
const fail = (reason: "conflict" | "failed", error = reason === "conflict" ? CONFLICT : FAILED) =>
  ({ ok: false, reason, error }) as const;
const invalid = (
  errors: Record<string, string>,
  error = "Please fix the marked fields.",
): CollectionOutcome => ({ ok: false, reason: "invalid", error, errors });
const NOT_VALID = invalid({}, "This request is not valid.");

/** The database's lifecycle refusals, in words. */
function lifecycleError(error: DbError): CollectionOutcome {
  if (error.message.includes("cms_certificate_immutable"))
    return fail(
      "failed",
      "An issued certificate cannot be changed. Revoke it and create a new one if it is wrong.",
    );
  if (error.message.includes("cms_certificate_invalid_transition"))
    return fail("failed", "That change is not possible: draft → issued → revoked only.");
  if (error.message.includes("cms_certificate_not_deletable"))
    return fail(
      "failed",
      "Only drafts can be deleted. An issued certificate stays verifiable — revoke it instead.",
    );
  if (error.code === "23503")
    return fail("failed", "The event is not set up in the CMS yet. Reload the page.");
  return fail("failed");
}

/** Every certificate (newest first) and the switch. `null` before the migration. */
export async function listCertificatesForAdmin(): Promise<AdminCertificates | null> {
  await requireAdmin();
  const { client } = cmsAdminClient();
  const [rows, settings] = await Promise.all([
    client
      .from(CMS_TABLES.certificates)
      .select(ADMIN_SELECT)
      .order("created_at", { ascending: false }),
    client
      .from(CMS_TABLES.certificateSettings)
      .select("verification_enabled, updated_at")
      .eq("id", 1)
      .maybeSingle(),
  ]);
  for (const r of [rows, settings]) {
    if (r.error) {
      if (missingTable(r.error.code)) return null;
      throw new Error(`Loading the certificates failed: ${r.error.message}`);
    }
  }
  const row = settings.data as { verification_enabled: boolean; updated_at: string } | null;
  return {
    certificates: rows.data as unknown as AdminCertificateRow[],
    enabled: row?.verification_enabled === true,
    settingsVersion: row?.updated_at ?? null,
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

const outcome = (r: { data: unknown[] | null; error: DbError | null }): CollectionOutcome =>
  r.error ? lifecycleError(r.error) : !r.data?.length ? fail("conflict") : { ok: true };

/** Creates a draft with a new random ID (a collision is retried). Not verifiable until issued. */
export async function createCertificate(
  values: CertificateValues,
  deps: { code?: () => string } = {},
): Promise<CollectionOutcome> {
  await requireAdmin();
  const checked = validateCertificate(values);
  if (!checked.ok) return invalid(checked.errors);
  const { client } = cmsAdminClient();
  const code = deps.code ?? (() => newCertificateCode());
  for (let attempt = 0; attempt < 3; attempt++) {
    const { error } = await client
      .from(CMS_TABLES.certificates)
      .insert({ ...checked.payload, certificate_code: code() });
    if (!error) return { ok: true };
    if (error.code !== "23505") return lifecycleError(error);
  }
  return fail("failed");
}

/** Edits a draft. The database refuses changes to issued / revoked certificates. */
export async function saveCertificate(
  id: string,
  version: string,
  values: CertificateValues,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!UUID.test(id) || !version) return NOT_VALID;
  const checked = validateCertificate(values);
  if (!checked.ok) return invalid(checked.errors);
  return outcome(
    await versioned(CMS_TABLES.certificates, id, version, { update: checked.payload }),
  );
}

/** The admin-only note (allowed in every status, e.g. the reason for a revocation). */
export async function saveCertificateNote(
  id: string,
  version: string,
  note: unknown,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!UUID.test(id) || !version) return NOT_VALID;
  const checked = validateNote(note);
  if (!checked.ok) return invalid(checked.errors);
  return outcome(
    await versioned(CMS_TABLES.certificates, id, version, { update: checked.payload }),
  );
}

/** draft → issued (verifiable) or issued → revoked (final). */
export async function setCertificateStatus(
  id: string,
  version: string,
  status: "issued" | "revoked",
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!UUID.test(id) || !version || (status !== "issued" && status !== "revoked")) return NOT_VALID;
  return outcome(await versioned(CMS_TABLES.certificates, id, version, { update: { status } }));
}

/** Deletes a draft (the database refuses issued / revoked ones). */
export async function deleteCertificate(id: string, version: string): Promise<CollectionOutcome> {
  await requireAdmin();
  if (!UUID.test(id) || !version) return NOT_VALID;
  return outcome(await versioned(CMS_TABLES.certificates, id, version, { delete: true }));
}

export async function setVerificationEnabled(
  enabled: boolean,
  version: string,
): Promise<CollectionOutcome> {
  await requireAdmin();
  if (typeof enabled !== "boolean") return invalid({ enabled: "Choose On or Off." });
  const r = await versioned(CMS_TABLES.certificateSettings, "1", version, {
    update: { verification_enabled: enabled },
  });
  if (r.error) return fail("failed");
  if (!r.data?.length)
    return fail("conflict", "The switch was changed elsewhere. Reload the page.");
  await expireCertificates();
  return { ok: true };
}
