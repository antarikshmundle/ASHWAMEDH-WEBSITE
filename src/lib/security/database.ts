import { contentSourceMode, readSupabaseCredentials } from "@/lib/cms/config";

type Env = Partial<Record<string, string | undefined>>;

/** True when the CMS runs on the database (CMS_CONTENT_SOURCE=database with valid credentials). */
export function databaseConfigured(env: Env = process.env): boolean {
  try {
    return contentSourceMode(env) === "database" && readSupabaseCredentials(env) !== null;
  } catch {
    return false;
  }
}
