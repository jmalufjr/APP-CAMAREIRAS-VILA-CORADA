import { describe, expect, it } from "vitest";
import type { StaysListingCore, StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import { addMapDays, buildReservationMap, layoutMapBars, mapDate, mapNoteLines, mapReservationNotes, reservationMapGeometry } from "./reservation-map";

const unit = (externalId: string, internalName: string) => ({ externalId, internalName, status: "active" }) as StaysListingCore;
const stay = (externalId: string, checkInDate: string, checkOutDate: string, listingId = "u1", status = "booked") => ({
  externalId, reference: externalId, listingId, checkInDate, checkOutDate, status, guestCount: 2,
  primaryGuestName: null,
}) as StaysReservationCore;

describe("reservation map", () => {
  it("uses valid calendar days across months and leap years", () => {
    expect(addMapDays("2028-02-28", 2)).toBe("2028-03-01");
    expect(mapDate("2026-02-30")).toBeNull();
  });

  it("positions half-day endpoints, clipped stays and same-day turnover", () => {
    const first = reservationMapGeometry(stay("a", "2026-10-02", "2026-10-04"), "2026-10-01", 7);
    const next = reservationMapGeometry(stay("b", "2026-10-04", "2026-10-06"), "2026-10-01", 7);
    expect(first).toMatchObject({ left: 1.5, width: 2 });
    expect(next?.left).toBe(first!.left + first!.width);
    expect(reservationMapGeometry(stay("c", "2026-09-29", "2026-10-12"), "2026-10-01", 7))
      .toEqual({ left: 0, width: 7, clippedStart: true, clippedEnd: true });
    expect(reservationMapGeometry(stay("d", "2026-09-29", "2026-10-01"), "2026-10-01", 7))
      .toMatchObject({ left: 0, width: .5 });
  });

  it("keeps all units in natural order and excludes canceled or invalid reservations", () => {
    const result = buildReservationMap([unit("u2", "Suíte 10"), unit("u1", "Suíte 2")], [
      stay("past", "2026-09-30", "2026-10-02"), stay("cancel", "2026-10-01", "2026-10-03", "u1", "canceled"),
      stay("invalid", "2026-10-03", "2026-10-03"), stay("outside", "2026-10-09", "2026-10-10"),
    ], "2026-10-01", 7, "2026-10-01");
    expect(result.units.map(item => item.internalName)).toEqual(["Suíte 2", "Suíte 10"]);
    expect(result.reservations.map(item => item.reference)).toEqual(["past"]);
    expect(result.metrics).toMatchObject({ occupied: 1, available: 1, occupancyPercent: 50 });
  });

  it("carries the Stays channel into the visible reservation preview", () => {
    const booking = { ...stay("booking", "2026-10-01", "2026-10-04"), originName: "API booking.com" };
    const result = buildReservationMap([unit("u1", "Suíte 1")], [booking], "2026-10-01", 7, "2026-10-01");
    expect(result.reservations[0]).toMatchObject({ channel: "Booking.com", guestCount: 2, stage: "hosted" });
  });

  it("flags reservations whose unit is missing instead of silently dropping them", () => {
    const result = buildReservationMap([unit("u1", "Suíte 1")], [stay("missing", "2026-10-02", "2026-10-04", "other")],
      "2026-10-01", 7, "2026-10-01");
    expect(result.reservations).toHaveLength(0);
    expect(result.unassigned.map(item => item.reference)).toEqual(["missing"]);
  });

  it("does not count checkout day as occupied or divide by zero units", () => {
    const result = buildReservationMap([unit("u1", "Suíte 1")], [stay("a", "2026-10-01", "2026-10-03")],
      "2026-10-03", 7, "2026-10-03");
    expect(result.metrics).toMatchObject({ occupied: 0, departures: 1, available: 1 });
    expect(buildReservationMap([], [], "2026-10-03", 7, "2026-10-03").metrics.occupancyPercent).toBeNull();
  });

  it("uses a second lane only for true overlaps, not same-day turnover", () => {
    const data = buildReservationMap([unit("u1", "Suíte 1")], [
      stay("a", "2026-10-01", "2026-10-03"), stay("b", "2026-10-03", "2026-10-05"),
      stay("conflict", "2026-10-02", "2026-10-04"),
    ], "2026-10-01", 7, "2026-10-01");
    const layout = layoutMapBars(data.reservations, "2026-10-01", 7);
    expect(layout.lanes).toBe(2);
    expect(layout.bars.find(bar => bar.reservation.reference === "a")?.lane)
      .toBe(layout.bars.find(bar => bar.reservation.reference === "b")?.lane);
  });

  it("reduces the fiscal notes of a reservation to two states, and a missing read to 'unavailable'", () => {
    expect(mapReservationNotes({ lodging: { state: "issued" }, consumption: { state: "pending" } }))
      .toEqual({ lodging: "issued", consumption: "pending" });
    expect(mapReservationNotes(undefined)).toEqual({ lodging: "unavailable", consumption: "unavailable" });
    expect(mapReservationNotes(null)).toEqual({ lodging: "unavailable", consumption: "unavailable" });
  });

  it("spells each note out in full, lodging first, and nothing for blocks or maintenance", () => {
    expect(mapNoteLines({ lodging: "issued", consumption: "rejected" })).toEqual([
      { kind: "lodging", state: "issued", tone: "success", label: "Hospedagem: Emitida", text: "Nota de hospedagem emitida" },
      { kind: "consumption", state: "rejected", tone: "danger", label: "Consumo: Rejeitada", text: "Nota de consumo recusada; precisa de correção" },
    ]);
    expect(mapNoteLines({ lodging: "unavailable", consumption: "not_applicable" }).map(line => line.label))
      .toEqual(["Hospedagem: Indisponível", "Consumo: Não se aplica"]);
    expect(mapNoteLines(null)).toEqual([]);
    expect(mapNoteLines(undefined)).toEqual([]);
  });
});
