import "server-only";

import { createClient } from "@supabase/supabase-js";
import type { SessionIdentity } from "@/gestao/lib/auth/session-auth.server";

/** A fiscal page grant alone never authorizes an import operation. */
export async function canStartFiscalSync(identity: SessionIdentity | null): Promise<boolean> {
  if (!identity || identity.readOnly || !identity.pageAccess.includes("fiscal_documents")) return false;
  // Administrador ativo do sistema principal (marca assinada no cookie pelo proxy da area): nao existe em gestao.app_users.
  if (identity.joao === true) return true;
  const fallbackUsername = process.env.APP_ACCESS_USERNAME?.trim().toLowerCase();
  if (process.env.APP_ACCESS_ENABLED === "true" && fallbackUsername && identity.username === fallbackUsername) return true;
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return false;
  try {
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
    const { data: property, error: propertyError } = await client.from("properties")
      .select("id").eq("name", "Vila Corada").maybeSingle();
    if (propertyError || !property?.id) return false;
    const { data: user, error: userError } = await client.from("app_users")
      .select("role,is_active")
      .eq("property_id", property.id).eq("username_normalized", identity.username.toLowerCase()).maybeSingle();
    return !userError && user?.is_active === true && user?.role === "administrator";
  } catch {
    return false;
  }
}
