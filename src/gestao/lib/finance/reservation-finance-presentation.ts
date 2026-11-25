import type { ReservationReceivable } from "./reservation-receivables";

export function isOtaReceivable(channel: ReservationReceivable["channel"]) {
  return !["direct", "site"].includes(channel);
}
