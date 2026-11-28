import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import type { ConsumptionAccount, ConsumptionRoom } from "./consumos-client.server";

export type ConsumptionLink = "matched" | "room_unverified" | "room_mismatch" | "different_reservation";

/** An account ID is not a reservation ID; never infer a stay from a room number or date. */
export function consumptionLink(account: ConsumptionAccount, reservation: Pick<StaysReservationCore, "externalId" | "listingId">,
  rooms: readonly ConsumptionRoom[] | null): ConsumptionLink {
  if (!account.reservation.stays_id || account.reservation.stays_id !== reservation.externalId) return "different_reservation";
  const room = rooms?.find(item => item.id === account.room_id);
  if (!room?.stays_listing_id) return "room_unverified";
  if (room.number !== account.room_number) return "room_mismatch";
  return room.stays_listing_id === reservation.listingId ? "matched" : "room_mismatch";
}
