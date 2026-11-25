import type { buildReservationMap, MapReservationWithFinancial, MapViewDays } from "./reservation-map";

export type ReservationMapResponse = Omit<ReturnType<typeof buildReservationMap>, "reservations"> & {
  reservations: MapReservationWithFinancial[];
  syncedAt: string;
  sourceState?: "live" | "stored";
  cacheState?: "fresh" | "stale";
  mapCalculatedAt?: string;
};

type CacheEntry = { data: ReservationMapResponse; savedAt: number };
const MAX_ENTRIES = 6;
const MAX_AGE_MS = 10 * 60_000;
const entries = new Map<string, CacheEntry>();
const listeners = new Set<() => void>();

/** Ephemeral tab memory only: never persist guest names or financial amounts to browser storage. */
export const reservationMapCacheKey = (today: string, start: string, days: MapViewDays) => `${today}:${start}:${days}`;
export const subscribeReservationMapCache = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const getReservationMapCache = (key: string, now = Date.now()) => {
  const entry = entries.get(key);
  return entry && now - entry.savedAt < MAX_AGE_MS ? entry : null;
};
export function saveReservationMapCache(key: string, data: ReservationMapResponse, now = Date.now()) {
  entries.delete(key);
  entries.set(key, { data, savedAt: now });
  for (const [storedKey, entry] of entries) if (now - entry.savedAt >= MAX_AGE_MS) entries.delete(storedKey);
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  for (const listener of listeners) listener();
}
export function clearReservationMapCache() {
  entries.clear();
  for (const listener of listeners) listener();
}
