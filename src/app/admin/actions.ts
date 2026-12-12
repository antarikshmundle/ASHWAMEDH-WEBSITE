"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  ADMIN_HOME,
  checkCredentials,
  endAdminSession,
  LOGIN_PATH,
  startAdminSession,
} from "@/lib/admin/auth";
import { readAdminConfig } from "@/lib/admin/config";
import { checkLoginLock, clearFailedLogins, recordFailedLogin } from "@/lib/admin/login-limiter";
import { clientKey } from "@/lib/admin/rate-limit";
import { cmsAdminClient } from "@/lib/cms/server";

/**
 * Admin sign-in / sign-out (Phase 10.1). Next.js already rejects cross-origin Server Action
 * requests (Origin vs Host); these actions add credential checks and throttling. Since Phase 0
 * the throttle is the in-memory one PLUS the database counters (src/lib/admin/login-limiter.ts);
 * the outcome and redirects are unchanged.
 */

const limiter = { client: () => cmsAdminClient().client };

export async function loginAction(formData: FormData): Promise<void> {
  const config = readAdminConfig();
  if (!config) redirect(`${LOGIN_PATH}?error=config`);

  const client = clientKey(await headers());
  if ((await checkLoginLock(client, limiter)).locked) redirect(`${LOGIN_PATH}?error=locked`);

  const ok = await checkCredentials(formData.get("username"), formData.get("password"), config);
  if (!ok) {
    await recordFailedLogin(client, limiter);
    const { locked } = await checkLoginLock(client, limiter);
    redirect(`${LOGIN_PATH}?error=${locked ? "locked" : "invalid"}`);
  }

  await clearFailedLogins(client, limiter);
  await startAdminSession(config);
  redirect(ADMIN_HOME);
}

export async function logoutAction(): Promise<void> {
  await endAdminSession();
  redirect(`${LOGIN_PATH}?signedOut=1`);
}
