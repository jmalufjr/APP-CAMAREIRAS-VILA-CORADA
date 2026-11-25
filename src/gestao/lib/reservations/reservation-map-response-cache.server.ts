import "server-only";

import type { ReservationMapResponse } from "./reservation-map-cache";

type Entry = { data: ReservationMapResponse; savedAt: number };
const FRESH_MS = 30_000;
const STALE_MS = 5 * 60_000;
const MAX_ENTRIES = 6;
const entries = new Map<string, Entry>();
const inflight = new Map<string, Promise<Entry>>();

/** Bounded process memory only. An incomplete or failed refresh never replaces a complete map. */
export function peekReservationMapResponse(key: string, now = Date.now()) {
  const entry = entries.get(key);
  if (!entry || now - entry.savedAt >= STALE_MS) return null;
  return { ...entry, state: now - entry.savedAt < FRESH_MS ? "fresh" as const : "stale" as const };
}

export async function refreshReservationMapResponse(key: string, load: () => Promise<ReservationMapResponse>, clock: () => number = Date.now) {
  const active = inflight.get(key);
  if (active) return active;
  const pending = load().then(data => {
    const entry = { data, savedAt: clock() };
    entries.delete(key);
    entries.set(key, entry);
    while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
    return entry;
  }).finally(() => { inflight.delete(key); });
  inflight.set(key, pending);
  return pending;
}

export function clearReservationMapResponseCache() {
  entries.clear();
  inflight.clear();
}
