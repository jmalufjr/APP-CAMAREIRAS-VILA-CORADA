import { describe, expect, it } from "vitest";
import { buildReceptionDay, buildReceptionForecast } from "./reception-board";
import type { StaysListingCore, StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";

const listing = (id: string, status: StaysListingCore["status"] = "active") => ({ externalId: id, status }) as StaysListingCore;
const reservation = (id: string, listingId: string, from: string, to: string,
  status: StaysReservationCore["status"] = "booked") => ({ externalId: id, listingId, checkInDate: from,
  checkOutDate: to, guestCount: 2, status }) as StaysReservationCore;

describe("reception day plan", () => {
  it("keeps arrivals, continuing stays and departures separate while calculating overnight occupancy", () => {
    const stays = [reservation("departing", "a", "2026-10-01", "2026-10-03"),
      reservation("arriving", "a", "2026-10-03", "2026-10-05"),
      reservation("continuing", "b", "2026-10-02", "2026-10-04")];
    const day = buildReceptionDay([listing("a"), listing("b"), listing("c")], stays, "2026-10-03");
    expect(day.arrivals.map(item => item.externalId)).toEqual(["arriving"]);
    expect(day.departures.map(item => item.externalId)).toEqual(["departing"]);
    expect(day.continuing.map(item => item.externalId)).toEqual(["continuing"]);
    expect(day.occupied).toBe(2); expect(day.activeUnits).toBe(3); expect(day.available).toBe(1);
    expect(day.occupancyPercent).toBe(67); expect(day.overnightGuests).toBe(4);
  });
  it("excludes cancelled stays, subtracts blocks and flags overlaps and unmapped suites", () => {
    const stays = [reservation("first", "a", "2026-10-01", "2026-10-05"),
      reservation("second", "a", "2026-10-02", "2026-10-04"),
      reservation("unmapped", "missing", "2026-10-02", "2026-10-04"),
      reservation("blocked", "b", "2026-10-02", "2026-10-04", "blocked"),
      reservation("cancelled", "c", "2026-10-03", "2026-10-04", "canceled")];
    const day = buildReceptionDay([listing("a"), listing("b"), listing("c"), listing("inactive", "inactive")], stays, "2026-10-03");
    expect(day.occupied).toBe(1); expect(day.blocked).toBe(1); expect(day.available).toBe(1);
    expect(day.unassigned).toBe(1); expect(day.overlappingUnits).toBe(1);
    expect(day.arrivals).toHaveLength(0);
  });
  it("shows future days without counting checkout nights twice", () => {
    const forecast = buildReceptionForecast([listing("a")], [reservation("r", "a", "2026-10-04", "2026-10-05")], "2026-10-03", 7);
    expect(forecast).toHaveLength(7); expect(forecast[0].occupancyPercent).toBe(100);
    expect(forecast[1].departures).toHaveLength(1); expect(forecast[1].occupied).toBe(0);
  });
  it("uses an unavailable occupancy rate when no active units are returned", () => {
    expect(buildReceptionDay([listing("draft", "draft")], [], "2026-10-03").occupancyPercent).toBeNull();
    expect(() => buildReceptionDay([], [], "2026-02-30")).toThrow("RECEPTION_DATE_INVALID");
  });
});
