import type { MapNotes } from "@/gestao/lib/reservations/reservation-map";
import { mapReservationNotes } from "@/gestao/lib/reservations/reservation-map";
import { lodgingNoteDiffers, testNoteContext, type LodgingExpectedAmounts } from "@/gestao/components/fiscal/note-state-display";

/**
 * O que o mapa recebe sobre as notas de cada reserva: o estado puro de cada nota (como já era) e quatro marcas
 * sim/não para o mapa escrever o mesmo que a lista e a ficha da reserva. Continua sem número, valor ou documento.
 */
export type MapNotesDetail = MapNotes & {
  /** O check-out já passou? Antes dele a nota de hospedagem não é pendência. */
  checkoutPassed?: boolean;
  /** Existe nota de consumo de teste (sem valor fiscal) para esta reserva. */
  hasTestNote?: boolean;
  /** As notas de consumo lidas são do ambiente de teste e o servidor ainda não separa "teste" de "emitida". */
  testEnvironment?: boolean;
  /** A nota de hospedagem emitida vale diferente do valor atual da reserva. */
  lodgingDiffers?: boolean;
};

type Summary = { lodging: { state: MapNotes["lodging"]; amountCents?: number; scope?: "total" | "lodging_only"; oldRule?: boolean }; consumption: { state: MapNotes["consumption"] } };

/** Sem leitura (summary ausente), as duas notas ficam "indisponíveis" e nenhuma marca é afirmada. */
export function mapNotesDetail(summary: Summary | null | undefined,
  context: { environment?: string | null; checkoutPassed?: boolean; expected?: LodgingExpectedAmounts | null }): MapNotesDetail {
  const notes: MapNotesDetail = mapReservationNotes(summary);
  if (typeof context.checkoutPassed === "boolean") notes.checkoutPassed = context.checkoutPassed;
  if (!summary) return notes;
  const test = testNoteContext(summary, context.environment);
  if (test.hasTestNote) notes.hasTestNote = true;
  if (test.testEnvironment) notes.testEnvironment = true;
  if (lodgingNoteDiffers(summary.lodging, context.expected)) notes.lodgingDiffers = true;
  return notes;
}

/** Reservas cuja conferência de diferença precisa das cobranças (nota emitida só de hospedagem). */
export function needsChargesForDifference(summary: Summary | null | undefined): boolean {
  return !!summary && summary.lodging.state === "issued" && summary.lodging.scope === "lodging_only" && typeof summary.lodging.amountCents === "number";
}
