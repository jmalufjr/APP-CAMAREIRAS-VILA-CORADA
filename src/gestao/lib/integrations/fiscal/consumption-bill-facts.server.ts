import "server-only";
import { listConsumptionBillPayments } from "@/gestao/lib/integrations/consumos/consumption-raw-lines.server";
import { routingBillFacts, type RoutingBillFacts } from "./consumption-note-routing";

/**
 * Pagamento das contas de consumo (lido do aplicativo) no formato da regra única de consumption-note-routing.ts.
 * Não muda mais o valor da nota de hospedagem (o consumo nunca entra nela). Serve para as telas: aviso de conta
 * antiga, conta paga sem forma de pagamento (a emissão pede a forma) e para reconhecer o consumo de nota antiga.
 * null = não foi possível ler agora.
 */
export async function readConsumptionBillFacts(accountIds: readonly string[]): Promise<Map<string, RoutingBillFacts> | null> {
  if (!accountIds.length) return new Map();
  const read = await listConsumptionBillPayments(accountIds).catch(() => null);
  if (!read || read.state !== "ready") return null;
  return new Map(read.payments.map(payment => [payment.accountId, routingBillFacts(payment)]));
}
