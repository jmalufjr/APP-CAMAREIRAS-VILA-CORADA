import { invoiceCheckoutPassed } from "@/gestao/lib/integrations/fiscal/invoice";
import { lodgingNoteExpectedAmounts, type LodgingExpectedAmounts } from "@/gestao/components/fiscal/note-state-display";

/**
 * O que a lista e a ficha da reserva sabem sobre a estadia e que muda a forma de mostrar as notas:
 * se o check-out já passou (antes disso a nota de hospedagem não é pendência), quanto a nota de hospedagem
 * valeria hoje (para avisar quando a nota emitida ficou diferente) e uma marca que muda quando os valores mudam.
 * Função pura: recebe o que a página já leu.
 */
type Stay = { checkOutDate: string; checkOutTime?: string | null; currency: string };
type Financial = { summary: { totalCents: number }; pricesAvailable: boolean; chargesAvailable: boolean; stale: boolean };
type Charge = {
  id: string; revision: number; kind: string; source?: string; status: string; amountCents: number;
  sourceAmountCents?: number | null; localItems?: readonly unknown[] | null;
};

export type ReservationNotesContext = {
  checkoutPassed: boolean;
  /** null quando os valores da reserva não puderam ser conferidos: sem valor atual, não se acusa diferença. */
  expected: LodgingExpectedAmounts | null;
  /** Muda quando o total ou alguma cobrança da reserva muda: o painel de notas relê a situação. */
  stamp: string;
};

export function reservationNotesContext(stay: Stay, financial: Financial, charges: readonly Charge[], now = new Date()): ReservationNotesContext {
  const amountsAvailable = financial.pricesAvailable && financial.chargesAvailable && !financial.stale && stay.currency === "BRL";
  const active = charges.filter(charge => charge.status === "active");
  return {
    checkoutPassed: invoiceCheckoutPassed(stay.checkOutDate, stay.checkOutTime ?? null, now),
    expected: amountsAvailable ? lodgingNoteExpectedAmounts(financial.summary.totalCents, active) : null,
    stamp: amountsAvailable
      ? `${financial.summary.totalCents}:${active.map(charge => `${charge.id}.${charge.revision}.${charge.amountCents}`).sort().join(",")}`
      : "valores-indisponiveis",
  };
}
