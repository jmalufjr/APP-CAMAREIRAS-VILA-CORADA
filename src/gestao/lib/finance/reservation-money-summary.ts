import type { StayCharge } from "./receipt-distributions";
import type { ReservationReceivable } from "./reservation-receivables";
import { priceBookSplit, type PriceBook } from "./reservation-pricing";

export function reservationChargesReady(book: PriceBook, charges: readonly StayCharge[], mode: "direct" | "ota" | "unknown") {
  const split = priceBookSplit(book);
  const active = charges.filter(charge => charge.status === "active");
  const lodging = active.find(charge => charge.kind === "lodging" && charge.source === "stays");
  const extra = active.find(charge => charge.kind === "extra" && charge.source === "stays");
  if (!lodging) return false;
  if (mode === "ota" && !split.otaEligible) return false;
  if (!split.otaEligible && mode !== "ota") return lodging.amountCents === book.totalCents && (!extra || extra.amountCents === 0);
  return lodging.amountCents === split.lodgingCents
    && (extra?.amountCents ?? 0) === split.extrasCents
    && (mode !== "ota" || !lodging.settlement || lodging.settlement.sourceCents === split.lodgingCents);
}

/** Include a legacy unclassified Stays lodging charge only when the current source confirms a direct sale. */
export function reservationDirectPendingCents(charges: readonly StayCharge[], mode: "direct" | "ota" | "unknown") {
  return charges.reduce((sum, charge) => {
    if (charge.status !== "active") return sum;
    const direct = charge.collectionMode === "direct" || (mode === "direct" && charge.collectionMode === "unknown"
      && charge.kind === "lodging" && charge.source === "stays" && !charge.settlement);
    return direct ? sum + Math.max(0, charge.amountCents - charge.distributedCents) : sum;
  }, 0);
}

/** Direct reservations may have a known price before their Stays charge is prepared for allocation. */
export function reservationEntryCapacityCents(charges: readonly StayCharge[], mode: "direct" | "ota" | "unknown", remainingCents: number | null) {
  return mode === "direct" && remainingCents !== null ? remainingCents : reservationDirectPendingCents(charges, mode);
}

export function reservationMoneySummary(totalCents: number, charges: readonly StayCharge[], receivables: readonly ReservationReceivable[], mode: "direct" | "ota" | "unknown", directExtrasCents = 0) {
  const active = charges.filter(c => c.status === "active");
  const lodging = active.find(c => c.kind === "lodging");
  const consumptionCents = active.filter(c => c.kind === "consumption").reduce((sum, c) => sum + c.amountCents, 0);
  const receivedCents = active.reduce((sum, c) => sum + c.distributedCents, 0);
  const settlement = lodging?.settlement;
  const expectedCents = mode === "direct" ? totalCents + consumptionCents
    : settlement && (settlement.commissionConfirmed !== false || settlement.channel === "expedia")
      ? settlement.netCents + directExtrasCents + consumptionCents : null;
  const paymentCents = receivables.filter(r => r.source === "stays" && !["cancelled", "reversed"].includes(r.status)).reduce((sum, r) => sum + r.platformConfirmedCents, 0);
  return { consumptionCents, extrasCents: directExtrasCents, totalCents: totalCents + consumptionCents, receivedCents, paymentCents, expectedCents,
    remainingCents: expectedCents === null ? null : Math.max(0, expectedCents - receivedCents),
    excessCents: expectedCents === null ? null : Math.max(0, receivedCents - expectedCents),
    commissionCents: settlement && settlement.commissionConfirmed !== false ? settlement.commissionCents : null };
}

export function reservationFinancialStatus(summary: ReturnType<typeof reservationMoneySummary>, ready: boolean, batchReceived: boolean) {
  if (!ready) return { state: "pending" as const, reason: "Valores ou entradas financeiras a conferir." };
  if (summary.expectedCents === null) return { state: "pending" as const, reason: "Defina a comissão e o líquido no lote da OTA." };
  if (summary.expectedCents <= 0) return { state: "pending" as const, reason: "Valor a receber zerado; revise a reserva antes de concluir." };
  if (!batchReceived) return { state: "pending" as const, reason: "Aguardando o recebimento do lote." };
  if (summary.receivedCents !== summary.expectedCents) return { state: "pending" as const,
    reason: summary.receivedCents < summary.expectedCents ? "Ainda falta distribuir dinheiro recebido para esta reserva." : "Há dinheiro distribuído acima do valor esperado; revise a diferença." };
  return { state: "completed" as const, reason: "Valor esperado integralmente coberto pelas entradas financeiras distribuídas." };
}
