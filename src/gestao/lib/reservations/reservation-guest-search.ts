import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";

type GuestIdentity = Pick<StaysReservationCore, "externalId" | "primaryGuestName">;

export function normalizeReservationSearch(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("pt-BR").trim().replace(/\s+/g, " ");
}

export function reservationMatchesQuery(guestName: string, reference: string, listing: string, query: string) {
  return !query || normalizeReservationSearch(`${guestName} ${reference} ${listing}`).includes(query);
}

/** Search cannot discard a booking merely because its list payload omitted the guest. */
export function reservationGuestSearchPlan<T extends GuestIdentity>(reservations: readonly T[], storedNames: ReadonlyMap<string, string>) {
  const names = new Map<string, string>();
  for (const reservation of reservations) {
    const name = reservation.primaryGuestName || storedNames.get(reservation.externalId);
    if (!name) continue;
    names.set(reservation.externalId, name);
  }
  // A legacy transaction may hold an older name; prefer the live Stays detail.
  const unresolved = reservations.filter(reservation => !reservation.primaryGuestName);
  return { names, unresolved };
}

export function completeReservationGuestNames(reservations: readonly GuestIdentity[], known: ReadonlyMap<string, string>, fetched: ReadonlyMap<string, string>) {
  return reservationGuestSearchPlan(reservations, new Map([...known, ...fetched])).names;
}
