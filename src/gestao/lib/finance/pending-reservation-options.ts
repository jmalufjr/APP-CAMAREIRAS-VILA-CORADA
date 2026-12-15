import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import { staysCollectionMode, type StayCharge } from "./receipt-distributions";
import { priceBookSplit, pricingSourceKey, sourcePriceBook, type PriceBook } from "./reservation-pricing";

export type PendingReservationOption = {
  reference: string;
  guestName: string;
  checkInDate: string | null;
  checkOutDate: string | null;
  pendingCents: number;
  otaLodgingPending: boolean;
  channelUnknown: boolean;
  /** Lote a receber em que a hospedagem já está. Ausente = ainda fora de lote. */
  batchId?: string;
};

/** Search both direct balances and OTA lodging, but expose OTA lodging as batch-only. */
export function pendingReservationOptions(
  reservations: readonly StaysReservationCore[],
  chargesByReservation: ReadonlyMap<string, readonly StayCharge[]>,
  books: ReadonlyMap<string, PriceBook>,
  guests: ReadonlyMap<string, string>,
): PendingReservationOption[] {
  return reservations.flatMap(reservation => {
    if (reservation.currency !== "BRL") return [];
    const charges = (chargesByReservation.get(reservation.externalId) ?? []).filter(charge => charge.status === "active");
    const mode = staysCollectionMode(reservation.originName);
    // Existing lodging rows may still say "unknown" until the scoped Stays charge is
    // refreshed when selected. The confirmed source channel governs search eligibility.
    let pendingCents = charges.filter(charge => charge.kind === "lodging"
      ? mode === "direct" && charge.collectionMode !== "ota" && !charge.settlement
      : charge.collectionMode === "direct")
      .reduce((sum, charge) => sum + Math.max(0, charge.amountCents - charge.distributedCents), 0);
    const active = ["reserved", "booked", "contract"].includes(reservation.status);
    const source = sourcePriceBook(reservation);
    const book = books.get(reservation.externalId) ?? source;
    let otaLodgingPending = mode === "ota" && charges.some(charge => charge.kind === "lodging"
      && charge.amountCents > 0 && charge.settlement?.status !== "received");
    const batchId = otaLodgingPending ? charges.find(charge => charge.kind === "lodging" && charge.settlement?.status === "open")?.settlement?.batchId : undefined;
    let channelUnknown = mode === "unknown" && charges.some(charge => charge.kind === "lodging" && charge.amountCents > 0);
    if (active && book.sourceKey === pricingSourceKey(reservation)) {
      const split = priceBookSplit(book);
      const lodging = charges.some(charge => charge.kind === "lodging" && charge.source === "stays");
      const extra = charges.some(charge => charge.kind === "extra" && charge.source === "stays");
      if (mode === "direct" && !lodging) pendingCents += split.otaEligible ? split.lodgingCents : book.totalCents;
      if (mode === "ota" && !lodging && split.lodgingCents > 0) otaLodgingPending = true;
      if (mode === "unknown" && !lodging && split.lodgingCents > 0) channelUnknown = true;
      if ((mode === "direct" || mode === "ota") && split.otaEligible && !extra) pendingCents += split.extrasCents;
    }
    if (pendingCents <= 0 && !otaLodgingPending && !channelUnknown) return [];
    return [{ reference: reservation.reference,
      guestName: reservation.primaryGuestName ?? guests.get(reservation.externalId) ?? "Hóspede a conferir",
      checkInDate: reservation.checkInDate, checkOutDate: reservation.checkOutDate, pendingCents, otaLodgingPending, channelUnknown, ...(batchId ? { batchId } : {}) }];
  }).sort((left, right) => (right.checkOutDate ?? "").localeCompare(left.checkOutDate ?? "") || left.guestName.localeCompare(right.guestName, "pt-BR"));
}

/** Keep locally recorded direct debt searchable after a reservation leaves the Stays collection window. */
export function includeHistoricalPendingReservations(
  current: readonly PendingReservationOption[],
  currentExternalIds: ReadonlySet<string>,
  pending: ReadonlyMap<string, { reference: string; pendingCents: number }>,
  guests: ReadonlyMap<string, string>,
): PendingReservationOption[] {
  const references = new Set(current.map(option => option.reference));
  const result = [...current];
  for (const [externalId, balance] of pending) {
    if (currentExternalIds.has(externalId) || balance.pendingCents <= 0) continue;
    if (references.has(balance.reference)) throw new Error("RESERVATION_REFERENCE_CONFLICT");
    references.add(balance.reference);
    result.push({ reference: balance.reference, guestName: guests.get(externalId) ?? "Hóspede a conferir",
      checkInDate: null, checkOutDate: null, pendingCents: balance.pendingCents, otaLodgingPending: false, channelUnknown: false });
  }
  return result;
}
