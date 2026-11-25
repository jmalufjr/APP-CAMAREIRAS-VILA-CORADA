import "server-only";

import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import { reservationFinancialSnapshot } from "@/gestao/lib/finance/reservation-financial-snapshot";
import { listVisibleStayCharges } from "@/gestao/lib/finance/receipt-distributions.server";
import { listPriceBooks } from "@/gestao/lib/finance/reservation-pricing.server";
import { listReservationCommissions } from "@/gestao/lib/finance/reservation-commission.server";
import { canonicalChannel } from "@/gestao/lib/finance/reservation-receivables";
import { reservationSettlementFlow } from "@/gestao/lib/finance/reservation-settlement-flow";
import type { OtaChannel } from "@/gestao/lib/finance/ota-batches";
import type { MapFinancial } from "./reservation-map";

/** Match the reservation list/detail without treating a failed local read as zero money. */
export async function loadReservationMapFinancials(reservations: readonly StaysReservationCore[]) {
  const ids = reservations.map(reservation => reservation.externalId);
  const [charges, prices, commissions] = await Promise.all([
    listVisibleStayCharges(ids), listPriceBooks(ids), listReservationCommissions(ids),
  ]);
  return new Map(reservations.map(reservation => {
    const reservationCharges = charges.charges.get(reservation.externalId) ?? [];
    const view = reservationFinancialSnapshot(reservation, reservationCharges, [], prices,
      charges.state === "connected");
    const amountsAvailable = view.pricesAvailable && view.chargesAvailable && !view.stale && reservation.currency === "BRL";
    const channel = canonicalChannel(reservation.originName);
    const flow = reservationSettlementFlow(view.book, reservationCharges, view.mode,
      (["booking", "airbnb", "expedia", "decolar"] as string[]).includes(channel) ? channel as OtaChannel : null,
      reservation.commissionCents, commissions.commissions.get(reservation.externalId), commissions.state === "connected");
    const financial: MapFinancial = {
      status: view.status.state,
      totalCents: amountsAvailable ? view.summary.totalCents : null,
      lodgingCents: amountsAvailable ? view.split.lodgingCents : null,
      extrasCents: amountsAvailable ? view.summary.extrasCents : null,
      consumptionCents: amountsAvailable ? view.summary.consumptionCents : null,
      commissionCents: amountsAvailable && view.mode === "ota" ? flow.commissionCents : null,
      commissionOrigin: amountsAvailable ? flow.commissionOrigin : "unavailable",
      expectedCents: amountsAvailable ? view.summary.expectedCents : null,
      previewExpectedCents: amountsAvailable && view.mode === "ota" && view.summary.expectedCents === null
        ? flow.expectedCents : null,
      receivedCents: view.chargesAvailable ? view.summary.receivedCents : null,
      remainingCents: amountsAvailable ? view.summary.remainingCents : null,
      isOta: view.mode === "ota",
    };
    return [reservation.externalId, financial] as const;
  }));
}
