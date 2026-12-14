import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { ReceiptGateCharge } from "./consumption-note-routing";

/**
 * R5 (consumption-note-routing.ts): quanto do consumo LANÇADO À MÃO já foi recebido na reserva. A leitura do
 * consumo à mão (consumos/consumption-charge.server.ts) não traz o recebido; esta traz, só para a trava da nota.
 * Somente leitura. charge null = a cobrança não existe (ou não é consumo lançado à mão).
 */
export async function readManualChargeReceipt(chargeId: string): Promise<{ state: "connected"; charge: ReceiptGateCharge | null } | { state: "unavailable" }> {
  try {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("FISCAL_UNAVAILABLE");
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
    const { data: property, error: propertyError } = await client.from("properties").select("id").eq("name", "Vila Corada").single();
    if (propertyError || !property) throw new Error("FISCAL_UNAVAILABLE");
    const { data, error } = await client.from("stay_charges").select("id,status,amount_cents,distributed_cents,reservation_external_id")
      .eq("property_id", property.id).eq("source", "manual").eq("kind", "consumption").eq("id", chargeId).maybeSingle();
    if (error) throw new Error("FISCAL_UNAVAILABLE");
    if (!data) return { state: "connected", charge: null };
    return { state: "connected", charge: { status: String(data.status), amountCents: Number(data.amount_cents),
      distributedCents: Number(data.distributed_cents), reservationExternalId: data.reservation_external_id as string } };
  } catch { return { state: "unavailable" }; }
}
