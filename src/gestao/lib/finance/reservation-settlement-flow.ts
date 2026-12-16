import { priceBookSplit, type PriceBook } from "./reservation-pricing";
import type { StayCharge } from "./receipt-distributions";
import { batchAmounts } from "./ota-batches";
import type { OtaChannel } from "./ota-batches";
import type { ReservationCommission } from "./reservation-commission";

export type ReservationSettlementFlow = {
  mode: "direct" | "ota" | "unknown";
  lodgingCents: number;
  undifferentiatedStaysBase: boolean;
  extrasCents: number;
  directCents: number;
  otaEligible: boolean;
  sourceCents: number;
  consumptionCents: number;
  commissionCents: number | null;
  commissionOrigin: "batch" | "manual" | "stays" | "missing" | "stale" | "unavailable" | "not_applicable";
  staleCommission: boolean;
  grossCents: number | null;
  /** Só na Expedia: hospedagem − comissão + ISS = líquido. */
  issCents: number | null;
  otaNetCents: number | null;
  expectedCents: number | null;
  batchStatus: "open" | "received" | null;
  staleBatch: boolean;
};

/** Extras partition the Stays total; consumption is direct and never enters the OTA batch. */
export function reservationSettlementFlow(book: PriceBook, charges: readonly StayCharge[], mode: ReservationSettlementFlow["mode"],
  channel: OtaChannel | null, staysCommissionCents: number | null, manualCommission?: ReservationCommission | null,
  commissionReadAvailable = true): ReservationSettlementFlow {
  const { lodgingCents, extrasCents, undifferentiated: undifferentiatedStaysBase, otaEligible } = priceBookSplit(book);
  const consumptionCents = charges.filter(charge => charge.status === "active" && charge.kind === "consumption")
    .reduce((sum, charge) => sum + charge.amountCents, 0);
  const directCents = extrasCents + consumptionCents;
  const batch = charges.find(charge => charge.status === "active" && charge.kind === "lodging")?.settlement;
  const staleCommission = mode === "ota" && !batch && !!manualCommission
    && (manualCommission.channel !== channel || manualCommission.lodgingCents !== lodgingCents);
  const commissionCents = mode === "direct" ? 0 : mode !== "ota" ? null : batch ? batch.commissionConfirmed === false ? null : batch.commissionCents
    : !commissionReadAvailable || staleCommission ? null : manualCommission?.commissionCents ?? staysCommissionCents;
  const commissionOrigin = mode !== "ota" ? "not_applicable" : batch ? batch.commissionConfirmed === false ? "missing" : "batch" : !commissionReadAvailable ? "unavailable"
    : staleCommission ? "stale" : manualCommission ? "manual" : commissionCents === null ? "missing" : "stays";
  let grossCents: number | null = null;
  let issCents: number | null = null;
  let otaNetCents: number | null = null;
  if (mode === "direct") { grossCents = book.totalCents; otaNetCents = book.totalCents; }
  else if (mode === "ota" && batch) {
    // Once saved, the batch is authoritative. Never recompute a received
    // amount from a later Stays price; surface the difference for review.
    grossCents = batch.commissionConfirmed === false && channel === "expedia" ? null : batch.grossCents;
    issCents = batch.commissionConfirmed === false ? null : batch.issCents ?? 0;
    otaNetCents = batch.commissionConfirmed === false && channel !== "expedia" ? null : batch.netCents;
  } else if (mode === "ota" && otaEligible && channel && commissionCents !== null) {
    try {
      const amounts = batchAmounts(lodgingCents, commissionCents, channel);
      grossCents = amounts.grossCents; issCents = amounts.issCents; otaNetCents = amounts.netCents;
    } catch { /* Invalid source/commission is a review item, never an invented net. */ }
  }
  // Expedia already reports the net. Missing commission prevents gross
  // reconstruction, but must not erase the known net from the preview.
  if (mode === "ota" && otaEligible && channel === "expedia" && commissionCents === null) otaNetCents = lodgingCents;
  return { mode, lodgingCents, undifferentiatedStaysBase, extrasCents, directCents, otaEligible, sourceCents: lodgingCents, consumptionCents,
    commissionCents, commissionOrigin, staleCommission, grossCents, issCents, otaNetCents,
    expectedCents: otaNetCents === null ? null : otaNetCents + (mode === "ota" ? directCents : consumptionCents),
    batchStatus: batch?.status ?? null, staleBatch: !!batch && batch.sourceCents !== lodgingCents };
}
