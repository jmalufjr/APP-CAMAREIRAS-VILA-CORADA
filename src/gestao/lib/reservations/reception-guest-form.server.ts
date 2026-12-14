import "server-only";
import { createClient } from "@supabase/supabase-js";
import { receptionGuestForm, type ReceptionGuestForm, type ReceptionLinkRow, type ReceptionSubmissionRow } from "./reception-guest-form";

/**
 * Situação da ficha do hóspede das reservas da Recepção, em duas consultas (links e fichas), só com colunas abertas:
 * nada cifrado é lido. Banco sem a ficha (supabase/gestao/09) ou fora do ar: null, e os cards ficam sem os sinais.
 */
export async function loadReceptionGuestForms(externalIds: readonly string[]): Promise<ReadonlyMap<string, ReceptionGuestForm> | null> {
  if (!externalIds.length) return new Map();
  try {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
    const property = await client.from("properties").select("id").eq("name", "Vila Corada").single();
    if (property.error || !property.data) return null;
    const propertyId = (property.data as { id: string }).id;
    const ids = [...new Set(externalIds)];
    const [links, submissions] = await Promise.all([
      client.from("guest_form_links").select("reservation_external_id,status,expires_at,last_opened_at,submissions")
        .eq("property_id", propertyId).in("reservation_external_id", ids),
      client.from("guest_form_submissions").select("reservation_external_id,created_at,reviewed_at")
        .eq("property_id", propertyId).in("reservation_external_id", ids),
    ]);
    if (links.error || submissions.error) {
      console.warn(`[gestao/recepcao] ficha do hóspede: ${links.error?.code ?? submissions.error?.code ?? "erro"}`);
      return null;
    }
    const linkBy = new Map<string, ReceptionLinkRow>();
    for (const row of (links.data ?? []) as { reservation_external_id: string; status: string; expires_at: string; last_opened_at: string | null; submissions: number }[])
      linkBy.set(row.reservation_external_id, { status: row.status, expiresAt: row.expires_at, lastOpenedAt: row.last_opened_at, submissions: Number(row.submissions) });
    const submissionsBy = new Map<string, ReceptionSubmissionRow[]>();
    for (const row of (submissions.data ?? []) as { reservation_external_id: string; created_at: string; reviewed_at: string | null }[])
      submissionsBy.set(row.reservation_external_id, [...(submissionsBy.get(row.reservation_external_id) ?? []), { createdAt: row.created_at, reviewedAt: row.reviewed_at }]);
    const now = Date.now();
    return new Map(ids.map(id => [id, receptionGuestForm(linkBy.get(id) ?? null, submissionsBy.get(id) ?? [], now)]));
  } catch {
    return null;
  }
}
