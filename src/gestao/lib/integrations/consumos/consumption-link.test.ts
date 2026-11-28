import { describe, expect, it } from "vitest";
import { consumptionLink } from "./consumption-link";
import type { ConsumptionAccount, ConsumptionRoom } from "./consumos-client.server";

const account = { room_id: "room-1", room_number: "1", reservation: { stays_id: "reservation-1" } } as ConsumptionAccount;
const reservation = { externalId: "reservation-1", listingId: "listing-1" };
const rooms: ConsumptionRoom[] = [{ id: "room-1", number: "1", stays_listing_id: "listing-1" }];

describe("vínculo de consumo por identidade", () => {
  it("exige ID da reserva e ID da acomodação iguais", () => {
    expect(consumptionLink(account, reservation, rooms)).toBe("matched");
    expect(consumptionLink({ ...account, reservation: { stays_id: null, link_status: "unlinked" } }, reservation, rooms)).toBe("different_reservation");
    expect(consumptionLink(account, reservation, [{ ...rooms[0], stays_listing_id: "other" }])).toBe("room_mismatch");
    expect(consumptionLink(account, reservation, [{ ...rooms[0], number: "2" }])).toBe("room_mismatch");
    expect(consumptionLink(account, reservation, null)).toBe("room_unverified");
  });
});
