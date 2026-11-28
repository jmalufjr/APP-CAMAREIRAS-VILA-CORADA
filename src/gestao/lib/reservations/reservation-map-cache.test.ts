import { afterEach, expect, it } from "vitest";
import { clearReservationMapCache, getReservationMapCache, reservationMapCacheKey,
  saveReservationMapCache, subscribeReservationMapCache, type ReservationMapResponse } from "./reservation-map-cache";

const response = (start: string, days: 7 | 15 | 30) => ({ start, days, syncedAt: "2026-10-03T10:00:00Z",
  reservations: [], units: [], unassigned: [], metrics: {}, end: start, today: "2026-10-03" }) as unknown as ReservationMapResponse;

afterEach(() => clearReservationMapCache());

it("reuses only the matching period and expires tab memory after ten minutes", () => {
  const key = reservationMapCacheKey("2026-10-03", "2026-10-01", 15);
  saveReservationMapCache(key, response("2026-10-01", 15), 1_000);
  expect(getReservationMapCache(key, 1_001)?.data.start).toBe("2026-10-01");
  expect(getReservationMapCache(reservationMapCacheKey("2026-10-03", "2026-10-01", 7), 1_001)).toBeNull();
  expect(getReservationMapCache(reservationMapCacheKey("2026-10-04", "2026-10-01", 15), 1_001)).toBeNull();
  expect(getReservationMapCache(key, 601_000)).toBeNull();
});

it("keeps at most six periods and notifies active views when data changes or is cleared", () => {
  let changes = 0;
  const unsubscribe = subscribeReservationMapCache(() => { changes += 1; });
  for (let day = 1; day <= 7; day += 1) {
    const start = `2026-10-${String(day).padStart(2, "0")}`;
    saveReservationMapCache(reservationMapCacheKey("2026-10-03", start, 7), response(start, 7), day * 1_000);
  }
  expect(getReservationMapCache(reservationMapCacheKey("2026-10-03", "2026-10-01", 7), 7_001)).toBeNull();
  expect(getReservationMapCache(reservationMapCacheKey("2026-10-03", "2026-10-07", 7), 7_001)).not.toBeNull();
  clearReservationMapCache();
  expect(changes).toBe(8);
  unsubscribe();
});
