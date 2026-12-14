/**
 * "Conferência do consumo" (Fiscal > Contabilidade): o que não fecha entre a conta paga no aplicativo, o recebimento
 * lançado na reserva e a nota de consumo de produção. Só funções puras: sem banco, sem rede e sem "server-only".
 * Somente leitura: nada aqui corrige coisa alguma, só aponta o que conferir e o caminho.
 *
 * A regra é a mesma da emissão (R5 de consumption-note-routing.ts): nota de consumo só de valor recebido na reserva.
 *  a) conta paga no aplicativo, com valor, ligada a uma reserva, sem a cobrança de consumo na reserva ou sem o
 *     recebimento todo (ou com valor diferente);
 *  b) nota de consumo de PRODUÇÃO autorizada cuja cobrança não existe, não está toda recebida ou não tem o valor dela;
 *  c) cobrança toda recebida, conta paga, e ainda sem nota de produção: nota pendente. Só para conta paga a partir da
 *     data de início da nota de consumo e só com a nota de consumo em produção; senão o grupo fica de fora, com o porquê.
 *     Conta só com taxa de rolha (serviço, nunca item da nota) não tem mercadoria: nunca terá nota e fica de fora.
 */
import { consumptionNoteBaseCents, consumptionReceiptGate, pousadaDay, type ConsumptionReceiptReason } from "./consumption-note-routing";

/** Uma conta paga do aplicativo (public.room_bills), já com o total. */
export type ConferenceBill = {
  accountId: string;
  reservationExternalId: string | null;
  suiteLabel: string | null;
  guestName: string | null;
  /** Total pago pelo hóspede (produtos + taxa de serviço). */
  totalCents: number;
  paidAt: string | null;
  /** true = a conta só tem serviço cobrado (taxa de rolha), sem mercadoria: nunca terá nota de consumo. */
  serviceOnly?: boolean;
};
/** Uma cobrança de consumo ATIVA da reserva (gestao.stay_charges), pela chave da nota (conta ou cobrança à mão). */
export type ConferenceCharge = {
  key: string;
  source: "consumption_api" | "manual";
  reservationExternalId: string;
  reservationReference: string;
  listingName: string | null;
  amountCents: number;
  distributedCents: number;
};
/** Uma nota de consumo de produção viva (emitida, enviando ou aguardando resposta). */
export type ConferenceNote = {
  accountId: string;
  status: "issued" | "submitting" | "unknown";
  number: number;
  reservationExternalId: string;
  reservationReference: string;
  amountCents: number;
  serviceFeeCents: number;
  serviceFeeMode: string;
  issuedAt: string | null;
  createdAt: string;
};
export type ConferenceGroup = "bill_without_receipt" | "note_without_receipt" | "receipt_without_note";
export type ConferenceItem = {
  group: ConferenceGroup;
  /** Conta do aplicativo (ou cobrança lançada à mão). */
  accountId: string;
  reservationReference: string | null;
  suiteLabel: string | null;
  guestName: string | null;
  amountCents: number;
  /** Dia (AAAA-MM-DD, calendário da pousada) do pagamento ou da autorização da nota. */
  day: string | null;
  /** O que não fecha, em frase curta. */
  problem: string;
  /** O que fazer. */
  action: string;
  /** Caminho (sem o prefixo da área) onde resolver. */
  path: string | null;
  /** Número da nota (grupo b). */
  noteNumber?: number;
};
export type ConsumptionConference = {
  billWithoutReceipt: ConferenceItem[];
  noteWithoutReceipt: ConferenceItem[];
  /** null = grupo fora da conferência agora (ver receiptWithoutNoteSkipped). */
  receiptWithoutNote: ConferenceItem[] | null;
  receiptWithoutNoteSkipped: string | null;
};

/** O que a tela recebe: a conferência, ou "não deu para ler agora". days = janela das contas pagas. */
export type ConsumptionConferenceRead =
  | { available: true; conference: ConsumptionConference; days: number; incomplete: boolean }
  | { available: false; days: number };

export const CONFERENCE_SKIPPED_NOT_PRODUCTION = "A nota de consumo não está em produção: a conferência de nota pendente fica de fora até ela valer de verdade.";
export const CONFERENCE_SKIPPED_NO_START = "Sem a data de início da nota de consumo no servidor: a conferência de nota pendente fica de fora.";

const brl = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100).replace(/ /g, " ");
const reservationPath = (reference: string | null) => reference ? `/reservas/${encodeURIComponent(reference)}` : "/consumo";

function receiptProblem(reason: ConsumptionReceiptReason, charge: ConferenceCharge | undefined, baseCents: number): string {
  if (reason === "receipt_charge_missing") return "Sem o consumo lançado na reserva";
  if (reason === "receipt_amount_mismatch") return `Valor diferente: na reserva ${brl(charge?.amountCents ?? 0)}; na conta ${brl(baseCents)}`;
  return `Recebido na reserva ${brl(Math.max(0, charge?.distributedCents ?? 0))} de ${brl(charge?.amountCents ?? 0)}`;
}
const BILL_ACTION: Record<ConsumptionReceiptReason, string> = {
  receipt_charge_missing: "Lance o consumo desta conta na reserva e confira o recebimento.",
  receipt_pending: "Lance o recebimento na reserva (ou confira a baixa da conta paga) até completar o valor.",
  receipt_amount_mismatch: "Confira o valor do consumo na reserva com a conta do aplicativo.",
};
const NOTE_ACTION: Record<ConsumptionReceiptReason, string> = {
  receipt_charge_missing: "Nota emitida sem o consumo na reserva: lance o consumo e o recebimento, ou fale com a contabilidade sobre cancelar a nota.",
  receipt_pending: "Nota emitida sem o recebimento todo: lance o recebimento na reserva.",
  receipt_amount_mismatch: "O valor da nota não fecha com o consumo da reserva: confira com a contabilidade.",
};

const byDay = (a: ConferenceItem, b: ConferenceItem) => (b.day ?? "").localeCompare(a.day ?? "") || (a.reservationReference ?? "").localeCompare(b.reservationReference ?? "");

/**
 * Monta a conferência. charges: cobranças ativas pela chave da nota (minúsculas). notes: notas de produção vivas.
 * guestNames: nome do hóspede por reserva, quando conhecido.
 */
export function buildConsumptionConference(input: {
  bills: readonly ConferenceBill[];
  charges: ReadonlyMap<string, ConferenceCharge>;
  notes: readonly ConferenceNote[];
  productionActive: boolean;
  startDate: string | null;
  references?: ReadonlyMap<string, string>;
  guestNames?: ReadonlyMap<string, string>;
}): ConsumptionConference {
  const guest = (reservation: string | null | undefined, fallback: string | null = null) =>
    (reservation ? input.guestNames?.get(reservation) : undefined) ?? fallback;
  const billWithoutReceipt: ConferenceItem[] = [];
  const paidOk: ConferenceBill[] = [];
  for (const bill of input.bills) {
    if (!bill.reservationExternalId || !(bill.totalCents > 0)) continue;
    const key = bill.accountId.toLowerCase();
    const charge = input.charges.get(key);
    const reason = consumptionReceiptGate(charge ? { status: "active", ...charge } : null,
      { baseCents: bill.totalCents, reservationExternalId: bill.reservationExternalId });
    if (!reason) { paidOk.push(bill); continue; }
    const reference = charge?.reservationReference ?? input.references?.get(bill.reservationExternalId) ?? null;
    billWithoutReceipt.push({ group: "bill_without_receipt", accountId: key, reservationReference: reference,
      suiteLabel: bill.suiteLabel ?? charge?.listingName ?? null, guestName: guest(bill.reservationExternalId, bill.guestName),
      amountCents: bill.totalCents, day: pousadaDay(bill.paidAt), problem: receiptProblem(reason, charge, bill.totalCents),
      action: BILL_ACTION[reason], path: reservationPath(reference) });
  }

  const noteWithoutReceipt: ConferenceItem[] = [];
  const live = new Set(input.notes.map(note => note.accountId.toLowerCase()));
  for (const note of input.notes) {
    if (note.status !== "issued") continue;
    const key = note.accountId.toLowerCase();
    const charge = input.charges.get(key);
    const baseCents = consumptionNoteBaseCents(note);
    const reason = consumptionReceiptGate(charge ? { status: "active", ...charge } : null, { baseCents });
    if (!reason) continue;
    const reference = charge?.reservationReference ?? note.reservationReference;
    noteWithoutReceipt.push({ group: "note_without_receipt", accountId: key, reservationReference: reference,
      suiteLabel: charge?.listingName ?? null, guestName: guest(charge?.reservationExternalId ?? note.reservationExternalId),
      amountCents: note.amountCents, day: pousadaDay(note.issuedAt ?? note.createdAt), problem: receiptProblem(reason, charge, baseCents),
      action: NOTE_ACTION[reason], path: reservationPath(reference), noteNumber: note.number });
  }

  let receiptWithoutNote: ConferenceItem[] | null = null;
  let receiptWithoutNoteSkipped: string | null = null;
  if (!input.productionActive) receiptWithoutNoteSkipped = CONFERENCE_SKIPPED_NOT_PRODUCTION;
  else if (!input.startDate) receiptWithoutNoteSkipped = CONFERENCE_SKIPPED_NO_START;
  else {
    receiptWithoutNote = [];
    for (const bill of paidOk) {
      const day = pousadaDay(bill.paidAt);
      const key = bill.accountId.toLowerCase();
      if (!day || day < input.startDate || live.has(key) || bill.serviceOnly) continue;
      const charge = input.charges.get(key)!;
      receiptWithoutNote.push({ group: "receipt_without_note", accountId: key, reservationReference: charge.reservationReference,
        suiteLabel: bill.suiteLabel ?? charge.listingName, guestName: guest(bill.reservationExternalId, bill.guestName),
        amountCents: bill.totalCents, day, problem: "Conta paga e recebida, ainda sem nota de consumo",
        action: "Emita a nota de consumo pela reserva (Emitir nota de consumo).", path: reservationPath(charge.reservationReference) });
    }
    receiptWithoutNote.sort(byDay);
  }
  return { billWithoutReceipt: billWithoutReceipt.sort(byDay), noteWithoutReceipt: noteWithoutReceipt.sort(byDay), receiptWithoutNote, receiptWithoutNoteSkipped };
}

/** Nada a conferir: todos os grupos vazios (grupo fora da conferência conta como vazio). */
export function conferenceIsEmpty(conference: ConsumptionConference): boolean {
  return !conference.billWithoutReceipt.length && !conference.noteWithoutReceipt.length && !(conference.receiptWithoutNote?.length);
}
