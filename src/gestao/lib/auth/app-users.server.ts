import "server-only";

import { createClient } from "@supabase/supabase-js";
import { effectivePageAccess, type AppPageKey } from "./app-access";
import { verifyPassword } from "./session-auth.server";

const PROPERTY_NAME = "Vila Corada";
export type AppUserRole = "administrator" | "operator" | "viewer";
export type AppUser = { username: string; displayName: string; role: AppUserRole; pageAccess: AppPageKey[]; readOnly: boolean; isActive: boolean; createdAt: string; updatedAt: string };

type AppUserRow = {
  username: string; display_name: string; password_hash: string; role: AppUserRole; page_access: string[]; is_active: boolean; created_at: string; updated_at: string;
};

function getClient(environment: Readonly<Record<string, string | undefined>> = process.env) {
  if (!environment.SUPABASE_URL || !environment.SUPABASE_SERVICE_ROLE_KEY) return null;
  return createClient(environment.SUPABASE_URL, environment.SUPABASE_SERVICE_ROLE_KEY, { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
}

function normalizeUsername(value: string) { return value.trim().toLowerCase(); }
function validUsername(value: string) { return /^[a-z0-9._-]{3,40}$/.test(value); }
function mapRow(row: AppUserRow): AppUser {
  return { username: row.username, displayName: row.display_name, role: row.role, pageAccess: effectivePageAccess(row.role, row.page_access), readOnly: row.role === "viewer", isActive: row.is_active, createdAt: row.created_at, updatedAt: row.updated_at };
}

async function propertyId(client: NonNullable<ReturnType<typeof getClient>>) {
  const { data, error } = await client.from("properties").select("id").eq("name", PROPERTY_NAME).maybeSingle();
  if (error || !data?.id) throw new Error("SUPABASE_PROPERTY_UNAVAILABLE");
  return data.id as string;
}

export async function verifyManagedUserCredentials(username: string, password: string) {
  const client = getClient();
  const normalized = normalizeUsername(username);
  if (!client || !validUsername(normalized)) return null;
  try {
    const scopedPropertyId = await propertyId(client);
    const { data, error } = await client.from("app_users").select("username,display_name,password_hash,role,page_access,is_active,created_at,updated_at")
      .eq("property_id", scopedPropertyId).eq("username_normalized", normalized).maybeSingle();
    if (error || !data) return null;
    const row = data as AppUserRow;
    if (!row.is_active || !verifyPassword(password, row.password_hash)) return null;
    return mapRow(row);
  } catch { return null; }
}
