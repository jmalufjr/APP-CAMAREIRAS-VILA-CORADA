import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import type { ReservationReceivable } from "./reservation-receivables";
import type { StayCharge } from "./receipt-distributions";
import { staysCollectionMode } from "./receipt-distributions";
import { priceBookSplit, sourcePriceBook, type PriceBook } from "./reservation-pricing";
import { reservationChargesReady, reservationFinancialStatus, reservationMoneySummary } from "./reservation-money-summary";

export type PriceBooksRead = { state: "connected" | "unavailable"; books: Map<string, PriceBook> };

/** One financial interpretation shared by the header, receipt controls and final indicators. */
export function reservationFinancialSnapshot(reservation: StaysReservationCore, charges: readonly StayCharge[],
  receivables: readonly ReservationReceivable[], prices: PriceBooksRead, chargesAvailable: boolean, openConsumptionCents: number | null = 0) {
  const sourceBook = sourcePriceBook(reservation);
  const book = prices.books.get(reservation.externalId) ?? sourceBook;
  const split = priceBookSplit(book);
  const mode = staysCollectionMode(reservation.originName);
  const summary = reservationMoneySummary(book.totalCents, charges, receivables, mode, split.extrasCents, openConsumptionCents);
  const stale = book.revision > 0 && book.sourceKey !== sourceBook.sourceKey;
  const lodging = charges.find(charge => charge.kind === "lodging" && charge.status === "active");
  const settlement = lodging?.settlement;
  const ready = prices.state === "connected" && chargesAvailable && !stale && reservation.currency === "BRL"
    && ["reserved", "booked", "contract"].includes(reservation.status)
    && reservationChargesReady(book, charges, mode)
    && (mode !== "ota" || !settlement || settlement.sourceCents === split.lodgingCents);
  const status = reservationFinancialStatus(summary, ready, mode !== "ota" || settlement?.status === "received");
  return { book, sourceBook, split, mode, summary, stale, settlement, ready, status, pricesAvailable: prices.state === "connected", chargesAvailable };
}
