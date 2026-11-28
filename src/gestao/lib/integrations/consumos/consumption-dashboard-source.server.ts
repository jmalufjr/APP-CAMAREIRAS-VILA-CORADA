import "server-only";

import { after } from "next/server";
import { operationalSnapshotConfigured, readOperationalSnapshot, saveOperationalSnapshot } from "../operational-snapshot.server";
import { listConsumptionAccounts, listConsumptionRooms, type ConsumptionAccount, type ConsumptionRoom,
  type ConsumptionSource } from "./consumos-client.server";

type AccountsResult = Awaited<ReturnType<typeof listConsumptionAccounts>>;
type StoredConsumption = { source: ConsumptionSource; accounts: ConsumptionAccount[]; rooms: ConsumptionRoom[] };
export type ConsumptionDashboardSource = { result: AccountsResult; rooms: ConsumptionRoom[] | null;
  state: "live" | "stored"; observedAt: string | null; asOfEpochMs: number; canOperate: boolean };

const MAX_STORED_MS = 24 * 60 * 60 * 1_000;
const REFRESH_MS = 45 * 1_000;
const MEMORY_MS = 20 * 1_000;
const memory = new Map<string, { value: ConsumptionDashboardSource; expiresAt: number }>();
const inflight = new Map<string, Promise<ConsumptionDashboardSource>>();
export function clearConsumptionDashboardSourceCache() { memory.clear(); inflight.clear(); }
const source = (): ConsumptionSource => process.env.CONSUMOS_SOURCE === "production" ? "production" : "homologation";
const scope = (value: ConsumptionSource) => `consumos:${value}`;
const tokenConfigured = (value: ConsumptionSource) => value === "production"
  ? Boolean(process.env.CONSUMOS_PRODUCTION_SERVICE_TOKEN?.trim())
  : Boolean(process.env.CONSUMOS_HOMOLOGATION_SERVICE_TOKEN?.trim() && process.env.CONSUMOS_HOMOLOGATION_VERCEL_BYPASS?.trim());

async function refresh(value: ConsumptionSource): Promise<ConsumptionDashboardSource> {
  const key = scope(value);
  const active = inflight.get(key);
  if (active) return active;
  const pending = (async () => {
    const [result, rooms] = await Promise.all([listConsumptionAccounts(), listConsumptionRooms()]);
    const observedAt = new Date().toISOString();
    const ready = result.state === "ready" && result.source === value && rooms !== null;
    const current: ConsumptionDashboardSource = { result, rooms, state: "live", observedAt: ready ? observedAt : null,
      asOfEpochMs: Date.parse(observedAt),
      canOperate: ready };
    if (ready) {
      memory.set(key, { value: current, expiresAt: Date.now() + MEMORY_MS });
      if (operationalSnapshotConfigured()) await saveOperationalSnapshot("consumos", key,
        { source: value, accounts: result.accounts, rooms }, result.accounts.length, observedAt);
    }
    return current;
  })().finally(() => { inflight.delete(key); });
  inflight.set(key, pending);
  return pending;
}

/** Complete account and room snapshots are shown first; mutations revalidate the source on the server. */
export async function getConsumptionDashboardSourceForPage(now = new Date()): Promise<ConsumptionDashboardSource> {
  const selected = source(), key = scope(selected);
  if (!tokenConfigured(selected)) return refresh(selected);
  const cached = memory.get(key);
  if (cached && cached.expiresAt > now.getTime()) return cached.value;
  if (operationalSnapshotConfigured()) {
    const stored = await readOperationalSnapshot<StoredConsumption>("consumos", key);
    const observed = stored ? Date.parse(stored.observedAt) : NaN;
    if (stored?.data.source === selected && Array.isArray(stored.data.accounts) && Array.isArray(stored.data.rooms)
      && Number.isFinite(observed) && observed <= now.getTime() && now.getTime() - observed < MAX_STORED_MS) {
      const age = now.getTime() - observed;
      const current: ConsumptionDashboardSource = { result: { state: "ready", source: selected, accounts: stored.data.accounts },
        rooms: stored.data.rooms, state: "stored", observedAt: stored.observedAt,
        asOfEpochMs: now.getTime(), canOperate: true };
      memory.set(key, { value: current, expiresAt: now.getTime() + MEMORY_MS });
      if (age >= REFRESH_MS) after(async () => { await refresh(selected); });
      return current;
    }
  }
  return refresh(selected);
}
