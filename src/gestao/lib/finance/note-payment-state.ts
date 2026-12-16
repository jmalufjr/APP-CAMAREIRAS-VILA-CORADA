/**
 * Pagamento de uma nota fiscal emitida: o dinheiro dela já entrou e já está conciliado? Só funções puras.
 * Nota de hospedagem olha as diárias e os extras da reserva (nota antiga que levou consumo dentro olha também o consumo);
 * nota de consumo olha só a conta dela. A conciliação de cada recebimento é a mesma regra de Reservas e Transações
 * (receiptBankState): ligado ao extrato, ou fora do banco da pousada (dinheiro, Conta da Érika, Outros).
 */
import { consumptionNoteKey } from "@/gestao/lib/integrations/fiscal/consumption-note-routing";
import { receiptBankState } from "./bank-entry-situation";
import type { StayCharge } from "./receipt-distributions";
import type { ReservationReceiptLink } from "./reservation-receipt-state";

export type NotePaymentState = "reconciled" | "partial" | "pending" | "none";
export const NOTE_PAYMENT_LABELS: Record<NotePaymentState, string> = {
  reconciled: "Conciliado", partial: "Parte conciliada", pending: "A conciliar", none: "Sem recebimento",
};
export type NotePayment = {
  state: NotePaymentState;
  /** O que a pousada deve receber por esta nota. Na OTA é o líquido do lote, sem a comissão. null = comissão ainda não definida. */
  expectedCents: number | null;
  receivedCents: number;
  reconciledCents: number;
  /** Recebimentos que ainda esperam o extrato (o cartão fica de fora: depende dos dados da maquininha). */
  missingCodes: string[];
  /** Parte do recebido está na conta do cartão, que ainda não dá para conciliar. */
  waitingCard: boolean;
  /** Tudo o que entrou foi em dinheiro ou em conta fora do banco da pousada. */
  offBank: boolean;
  /** Hospedagem de OTA: o dinheiro chega pelo repasse do lote. */
  ota: boolean;
  /** A reserva não tem cobrança ativa para esta nota. */
  noCharge: boolean;
};

export type NotePaymentTarget = { kind: "nfse" | "nfce"; accountId?: string | null; includesConsumption?: boolean };
type Charge = Pick<StayCharge, "id" | "kind" | "source" | "sourceKey" | "status" | "collectionMode" | "amountCents" | "settlement">;

/** As cobranças da reserva que esta nota cobre. */
export function noteCharges<T extends Charge>(target: NotePaymentTarget, charges: readonly T[]): T[] {
  const active = charges.filter(charge => charge.status === "active");
  if (target.kind === "nfse") return active.filter(charge => charge.kind !== "consumption" || target.includesConsumption === true);
  const account = target.accountId?.toLowerCase();
  return account ? active.filter(charge => charge.kind === "consumption" && consumptionNoteKey(charge) === account) : [];
}

/** Mesma conta de reservationMoneySummary: hospedagem de OTA vale o líquido do lote, e só depois de a comissão ser definida. */
function expectedOf(charge: Charge): number | null {
  if (charge.kind !== "lodging" || (charge.collectionMode !== "ota" && !charge.settlement)) return charge.amountCents;
  const settlement = charge.settlement;
  return settlement && (settlement.commissionConfirmed !== false || settlement.channel === "expedia") ? settlement.netCents : null;
}

export function notePayment(charges: readonly Charge[], linksByCharge: ReadonlyMap<string, readonly ReservationReceiptLink[]>): NotePayment {
  const expected = charges.map(expectedOf);
  const expectedCents = expected.includes(null) ? null : expected.reduce<number>((sum, cents) => sum + (cents ?? 0), 0);
  const links = charges.flatMap(charge => linksByCharge.get(charge.id) ?? []).filter(link => link.cents > 0);
  const states = links.map(link => ({ link, state: receiptBankState(link) }));
  const waiting = states.filter(item => item.state === "without").map(item => item.link);
  const receivedCents = links.reduce((sum, link) => sum + link.cents, 0);
  const reconciledCents = receivedCents - waiting.reduce((sum, link) => sum + link.cents, 0);
  return {
    state: receivedCents <= 0 ? "none" : reconciledCents <= 0 ? "pending"
      : !waiting.length && expectedCents !== null && receivedCents >= expectedCents ? "reconciled" : "partial",
    expectedCents, receivedCents, reconciledCents,
    missingCodes: [...new Set(waiting.filter(link => link.accountKind !== "card").map(link => link.code))].sort(),
    waitingCard: waiting.some(link => link.accountKind === "card"),
    offBank: states.length > 0 && states.every(item => item.state === "cash"),
    ota: charges.some(charge => charge.kind === "lodging" && (charge.collectionMode === "ota" || !!charge.settlement)),
    noCharge: charges.length === 0,
  };
}

export type NotePaymentTotals = Record<NotePaymentState, number> & { total: number };
export function notePaymentTotals(payments: readonly (NotePayment | null | undefined)[]): NotePaymentTotals {
  const totals: NotePaymentTotals = { reconciled: 0, partial: 0, pending: 0, none: 0, total: 0 };
  for (const payment of payments) if (payment) { totals[payment.state] += 1; totals.total += 1; }
  return totals;
}
