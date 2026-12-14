import "server-only";

import { createClient } from "@supabase/supabase-js";
import { listConsumptionBillPayments } from "./consumption-raw-lines.server";

const ACTOR = "Pagamento na conta da suíte (camareira)";

type PaymentSweep = { state: "ready"; recorded: number; failed: number } | { state: "unavailable"; recorded: 0; failed: 0 };

/**
 * Conta da suíte paga à camareira vira entrada na reserva: para cada cobrança de consumo ainda em aberto cuja conta
 * já está paga no aplicativo, lança o recebimento no valor que falta, com a data e a forma do pagamento.
 * Não concilia nada. Idempotente: cobrança já quitada fica como está.
 */
export async function recordPaidConsumptionBills(accountIds?: readonly string[]): Promise<PaymentSweep> {
  if (process.env.CONSUMOS_CHARGE_IMPORT_ENABLED !== "true"
    || !process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)
    return { state: "unavailable", recorded: 0, failed: 0 };
  try {
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
    const { data: property, error: propertyError } = await client.from("properties").select("id").eq("name", "Vila Corada").single();
    if (propertyError || !property) return { state: "unavailable", recorded: 0, failed: 0 };

    let query = client.from("stay_charges").select("source_key,amount_cents,distributed_cents")
      .eq("property_id", property.id).eq("source", "consumption_api").eq("status", "active").eq("collection_mode", "direct");
    if (accountIds?.length) query = query.in("source_key", accountIds.map(id => `consumption-account:${id.toLowerCase()}`));
    const { data: charges, error } = await query.limit(5000);
    if (error || !charges) return { state: "unavailable", recorded: 0, failed: 0 };
    const open = charges.filter(row => Number(row.amount_cents) > Number(row.distributed_cents))
      .map(row => String(row.source_key).replace("consumption-account:", ""));
    if (!open.length) return { state: "ready", recorded: 0, failed: 0 };

    const payments = await listConsumptionBillPayments(open);
    if (payments.state !== "ready") return { state: "unavailable", recorded: 0, failed: 0 };
    let recorded = 0;
    let failed = 0;
    for (const payment of payments.payments.filter(item => item.paid)) {
      const { data, error: rpcError } = await client.rpc("record_consumption_bill_payment", {
        target_property: property.id, target_account: payment.accountId, paid_at: payment.paidAt,
        bill_method: payment.paymentMethod, actor_name: ACTOR,
      });
      if (rpcError) failed += 1;
      else if (data) recorded += 1;
    }
    return { state: "ready", recorded, failed };
  } catch {
    return { state: "unavailable", recorded: 0, failed: 0 };
  }
}
