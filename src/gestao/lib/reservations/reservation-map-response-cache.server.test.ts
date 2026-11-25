import { afterEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { clearReservationMapResponseCache, peekReservationMapResponse, refreshReservationMapResponse } from "./reservation-map-response-cache.server";
import type { ReservationMapResponse } from "./reservation-map-cache";

const data = { start: "2026-10-01", days: 15, reservations: [] } as unknown as ReservationMapResponse;
afterEach(() => clearReservationMapResponseCache());

it("serves a fresh map, then a stale map only inside the bounded background-refresh window", async () => {
  await refreshReservationMapResponse("scope:2026-10-01:15", async () => data, () => 1_000);
  expect(peekReservationMapResponse("scope:2026-10-01:15", 30_999)?.state).toBe("fresh");
  expect(peekReservationMapResponse("scope:2026-10-01:15", 31_000)?.state).toBe("stale");
  expect(peekReservationMapResponse("scope:2026-10-01:15", 301_000)).toBeNull();
});

it("deduplicates concurrent refreshes and keeps the last complete map if refresh fails", async () => {
  const load = vi.fn(async () => data);
  await Promise.all([refreshReservationMapResponse("same", load, () => 1_000), refreshReservationMapResponse("same", load, () => 1_000)]);
  expect(load).toHaveBeenCalledTimes(1);
  await expect(refreshReservationMapResponse("same", async () => { throw new Error("unavailable"); }, () => 32_000))
    .rejects.toThrow("unavailable");
  expect(peekReservationMapResponse("same", 32_000)?.data).toBe(data);
});
