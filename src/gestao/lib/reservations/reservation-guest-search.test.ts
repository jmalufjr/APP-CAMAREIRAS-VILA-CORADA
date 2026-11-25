import { expect, it } from "vitest";
import { completeReservationGuestNames, normalizeReservationSearch, reservationGuestSearchPlan, reservationMatchesQuery } from "./reservation-guest-search";

it("enriches a second booking whose guest name was omitted from the list", () => {
  const stays = [
    { externalId: "one", clientId: "client-one", primaryGuestName: "Synthetic Guest" },
    { externalId: "two", clientId: "client-one", primaryGuestName: null },
  ];
  const plan = reservationGuestSearchPlan(stays, new Map());
  expect(plan.unresolved.map(item => item.externalId)).toEqual(["two"]);
  const names = completeReservationGuestNames(stays, plan.names, new Map([["two", "Synthetic Guest"]]));
  expect(stays.filter(booking => reservationMatchesQuery(names.get(booking.externalId) ?? "", booking.externalId, "Synthetic Suite", "synthetic guest"))).toHaveLength(2);
});

it("matches search terms independent of accents and repeated spaces", () => {
  expect(normalizeReservationSearch("  ÁREA   SINTÉTICA ")).toBe("area sintetica");
});

it("does not assume that bookings with the same client ID have the same guest", () => {
  const stays = [
    { externalId: "one", clientId: "client-one", primaryGuestName: null },
    { externalId: "two", clientId: "client-one", primaryGuestName: null },
  ];
  const plan = reservationGuestSearchPlan(stays, new Map());
  expect(plan.unresolved.map(item => item.externalId)).toEqual(["one", "two"]);
  expect(completeReservationGuestNames(stays, plan.names, new Map([["one", "Synthetic Guest"]])).has("two")).toBe(false);
});

it("looks up a missing Stays guest even when a legacy transaction has a stale name", () => {
  const stays = [{ externalId: "one", primaryGuestName: null }];
  const plan = reservationGuestSearchPlan(stays, new Map([["one", "Legacy Name"]]));
  expect(plan.unresolved).toHaveLength(1);
  expect(completeReservationGuestNames(stays, plan.names, new Map([["one", "Current Name"]])).get("one")).toBe("Current Name");
});
