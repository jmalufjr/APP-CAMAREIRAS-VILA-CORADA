import type { StaysListingCore, StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import { addMapDays, mapDate } from "./reservation-map";

export type ReceptionDay = {
  date: string;
  arrivals: StaysReservationCore[];
  departures: StaysReservationCore[];
  continuing: StaysReservationCore[];
  occupied: number;
  activeUnits: number;
  blocked: number;
  available: number;
  occupancyPercent: number | null;
  overnightGuests: number;
  unassigned: number;
  overlappingUnits: number;
};

/** Date-based plan only. A reservation in a lane is not proof of a completed check-in/out. */
export function buildReceptionDay(listings: readonly StaysListingCore[], reservations: readonly StaysReservationCore[], date: string): ReceptionDay {
  if (mapDate(date) === null) throw new Error("RECEPTION_DATE_INVALID");
  const activeUnits = new Set(listings.filter(listing => listing.status === "active").map(listing => listing.externalId));
  const eligible = reservations.filter(reservation => ["reserved", "booked", "contract"].includes(reservation.status)
    && mapDate(reservation.checkInDate) !== null && mapDate(reservation.checkOutDate) !== null
    && reservation.checkOutDate > reservation.checkInDate);
  const arrivals = eligible.filter(reservation => reservation.checkInDate === date);
  const departures = eligible.filter(reservation => reservation.checkOutDate === date);
  const continuing = eligible.filter(reservation => reservation.checkInDate < date && reservation.checkOutDate > date);
  const overnight = eligible.filter(reservation => reservation.checkInDate <= date && reservation.checkOutDate > date);
  const occupiedIds = overnight.map(reservation => reservation.listingId).filter(id => activeUnits.has(id));
  const occupied = new Set(occupiedIds).size;
  const blockedIds = new Set(reservations.filter(reservation => ["blocked", "maintenance"].includes(reservation.status)
    && reservation.checkInDate <= date && reservation.checkOutDate > date && activeUnits.has(reservation.listingId))
    .map(reservation => reservation.listingId));
  const blocked = [...blockedIds].filter(id => !occupiedIds.includes(id)).length;
  const perUnit = new Map<string, number>();
  for (const id of occupiedIds) perUnit.set(id, (perUnit.get(id) ?? 0) + 1);
  return { date, arrivals, departures, continuing, occupied, activeUnits: activeUnits.size, blocked,
    available: Math.max(0, activeUnits.size - occupied - blocked),
    occupancyPercent: activeUnits.size ? Math.round(occupied / activeUnits.size * 100) : null,
    overnightGuests: overnight.filter(reservation => activeUnits.has(reservation.listingId))
      .reduce((total, reservation) => total + Math.max(0, reservation.guestCount), 0),
    unassigned: overnight.filter(reservation => !activeUnits.has(reservation.listingId)).length,
    overlappingUnits: [...perUnit.values()].filter(count => count > 1).length,
  };
}

export function buildReceptionForecast(listings: readonly StaysListingCore[], reservations: readonly StaysReservationCore[],
  start: string, days: 7 | 14) {
  return Array.from({ length: days }, (_, index) => buildReceptionDay(listings, reservations, addMapDays(start, index + 1)));
}
