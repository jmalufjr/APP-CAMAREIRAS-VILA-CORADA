import "server-only";
import { noteCharges, notePayment, type NotePayment, type NotePaymentTarget } from "./note-payment-state";
import { listVisibleStayCharges } from "./receipt-distributions.server";
import { listReservationReceiptLinks } from "./reservation-receipt-links.server";

/**
 * Pagamento de cada nota pedida, pela chave dela. null = a leitura falhou (a tela diz "indisponível", nunca "sem
 * recebimento"). Só leitura do banco da gestão: nenhuma chamada à Stays nem à SEFAZ.
 */
export async function listNotePayments(notes: readonly (NotePaymentTarget & { key: string; reservationExternalId: string })[]): Promise<Map<string, NotePayment> | null> {
  if (!notes.length) return new Map();
  const store = await listVisibleStayCharges(notes.map(note => note.reservationExternalId));
  if (store.state !== "connected") return null;
  const covered = notes.map(note => ({ key: note.key, charges: noteCharges(note, store.charges.get(note.reservationExternalId) ?? []) }));
  // Um grupo por cobrança, e não por reserva: hospedagem e consumo da mesma reserva têm recebimentos diferentes.
  const links = await listReservationReceiptLinks(new Map(covered.flatMap(note => note.charges.map(charge => [charge.id, [charge.id]] as const))));
  if (links.state !== "connected") return null;
  return new Map(covered.map(note => [note.key, notePayment(note.charges, links.links)]));
}
