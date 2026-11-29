import "server-only";
import { listConsumptionBillPayments } from "@/gestao/lib/integrations/consumos/consumption-raw-lines.server";
import { nfceStartDate, routingBillFacts, type LodgingAmountFacts, type RoutingBillFacts } from "./consumption-note-routing";

/**
 * Pagamento das contas de consumo (lido do aplicativo) no formato da regra única de consumption-note-routing.ts.
 * É a mesma leitura para a nota de hospedagem, para os selos e para o painel: conta paga antes do início da nota de
 * consumo e conta paga sem forma de pagamento saem na nota de hospedagem.
 * null = não foi possível ler agora (quem chama decide: a emissão recusa, as telas mostram "indisponível").
 */
export async function readConsumptionBillFacts(accountIds: readonly string[]): Promise<Map<string, RoutingBillFacts> | null> {
  if (!accountIds.length) return new Map();
  const read = await listConsumptionBillPayments(accountIds).catch(() => null);
  if (!read || read.state !== "ready") return null;
  return new Map(read.payments.map(payment => [payment.accountId, routingBillFacts(payment)]));
}

/** Os fatos que mudam o valor da nota de hospedagem, prontos para lodgingNoteAmount e lodgingNoteExpectedCents. */
export function lodgingAmountFacts(billFacts: ReadonlyMap<string, RoutingBillFacts>): LodgingAmountFacts {
  return { nfceStartDate: nfceStartDate(), billFacts };
}
