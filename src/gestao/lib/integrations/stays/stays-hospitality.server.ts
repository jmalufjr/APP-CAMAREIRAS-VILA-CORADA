import "server-only";

import { after } from "next/server";
import { StaysApiError, StaysReadOnlyClient } from "./stays-client.server";
import { StaysContractError, type StaysListingCore, type StaysReservationCore, type StaysReservationDetail } from "./stays-contract";
import { mapReservationReceivables, receivableTotals, type StaysReceivable } from "./stays-receivables";
import { businessDate, collectionWindow } from "./stays.server";
import { resolveStaysConnection, type StaysConnection } from "./stays-connection.server";
import { operationalSnapshotConfigured, readOperationalSnapshot, saveOperationalSnapshot } from "../operational-snapshot.server";

export type HospitalityMetrics = {
  competence: string;
  asOfDate: string;
  recognizedRevenueCents: number;
  grossCents: number;
  paidCents: number;
  openCents: number;
  occupiedNights: number;
  availableNights: number;
  occupancy: number;
  adrCents: number | null;
  revparCents: number | null;
};

export type StaysHospitalitySnapshot =
  | { state: "disabled" | "unavailable"; reason: string; window: { from: string; to: string } }
  | { state: "connected"; window: { from: string; to: string }; syncedAt: string; complete: boolean; sourceState?: "live" | "stored";
      listings: readonly StaysListingCore[]; reservations: readonly StaysReservationCore[]; metrics: HospitalityMetrics };

const DAY_MS = 86_400_000;
const SNAPSHOT_CACHE_MS = 25 * 1_000;
const SNAPSHOT_STALE_MS = 10 * 60 * 1_000;
const DURABLE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000;
// A chave da Stays é a mesma do sistema principal. Com uma tela da área aberta (elas se atualizam
// sozinhas a cada minuto), a coleção inteira de reservas é baixada de novo no máximo a cada
// PAGE_REFRESH_MS, e não a cada atualização da tela. As operações que conferem a reserva antes de
// gravar (cobrança, nota, recebimento) continuam usando getStaysHospitalitySnapshot, com 25 s.
const PAGE_REFRESH_MS = 3 * 60 * 1_000;
const PAGINATION_CONCURRENCY = 2;
const GUEST_CACHE_MS = 10 * 60 * 1_000;
const GUEST_MISS_CACHE_MS = 55 * 1_000;
const REVENUE_CACHE_MS = 55 * 1_000;
const GUEST_CACHE_MAX = 500;
const guestNameCache = new Map<string, { name: string | null; expiresAt: number }>();
const revenueCache = new Map<string, {
  expiresAt: number;
  value: StaysRevenueReadModel;
}>();
const revenueInflight = new Map<string, Promise<StaysRevenueReadModel>>();
const snapshotCache = new Map<string, {
  expiresAt: number;
  staleUntil: number;
  /** Quando os dados foram lidos na Stays (não quando entraram neste cache). */
  observedAt: number;
  value: Extract<StaysHospitalitySnapshot, { state: "connected" }>;
}>();
const snapshotInflight = new Map<string, Promise<StaysHospitalitySnapshot>>();
const listingsCache = new Map<string, { expiresAt: number; value: readonly StaysListingCore[] }>();
const listingsInflight = new Map<string, Promise<readonly StaysListingCore[]>>();
const dateMs = (value: string) => Date.parse(`${value}T12:00:00Z`);
const nights = (from: string, to: string, rangeFrom: string, rangeTo: string) =>
  Math.max(0, Math.round((Math.min(dateMs(to), dateMs(rangeTo)) - Math.max(dateMs(from), dateMs(rangeFrom))) / DAY_MS));
function recognizedInRange(reservation: StaysReservationCore, rangeFrom: string, rangeTo: string) {
  const start = dateMs(reservation.checkInDate);
  const end = dateMs(reservation.checkOutDate);
  const totalNights = Math.max(0, Math.round((end - start) / DAY_MS));
  if (!totalNights) return 0;
  const base = Math.floor(reservation.grossCents / totalNights);
  const remainder = reservation.grossCents % totalNights;
  let recognized = 0;
  for (let index = 0; index < totalNights; index += 1) {
    const day = new Date(start + index * DAY_MS).toISOString().slice(0, 10);
    if (day >= rangeFrom && day < rangeTo) recognized += base + (index < remainder ? 1 : 0);
  }
  return recognized;
}

export function calculateHospitalityMetrics(
  listings: readonly StaysListingCore[],
  reservations: readonly StaysReservationCore[],
  competence: string,
  asOfDate: string,
): HospitalityMetrics {
  const rangeFrom = `${competence}-01`;
  const rangeEnd = new Date(`${asOfDate}T12:00:00Z`);
  rangeEnd.setUTCDate(rangeEnd.getUTCDate() + 1);
  const rangeTo = rangeEnd.toISOString().slice(0, 10);
  const daysInMonth = nights(rangeFrom, rangeTo, rangeFrom, rangeTo);
  let occupiedNights = 0, recognizedRevenueCents = 0, grossCents = 0, paidCents = 0;
  for (const reservation of reservations) {
    if (["canceled", "blocked", "maintenance"].includes(reservation.status)) continue;
    const monthNights = nights(reservation.checkInDate, reservation.checkOutDate, rangeFrom, rangeTo);
    occupiedNights += monthNights;
    grossCents += reservation.grossCents;
    paidCents += reservation.paidCents;
    recognizedRevenueCents += recognizedInRange(reservation, rangeFrom, rangeTo);
  }
  const availableNights = listings.length * daysInMonth;
  return {
    competence, asOfDate, recognizedRevenueCents, grossCents, paidCents,
    openCents: Math.max(grossCents - paidCents, 0),
    occupiedNights, availableNights,
    occupancy: availableNights ? occupiedNights / availableNights : 0,
    adrCents: occupiedNights ? Math.round(recognizedRevenueCents / occupiedNights) : null,
    revparCents: availableNights ? Math.round(recognizedRevenueCents / availableNights) : null,
  };
}

type ReadyStaysConnection = Extract<StaysConnection, { state: "ready" }>;

async function refreshStaysHospitalitySnapshot(
  environment: Readonly<Record<string, string | undefined>>,
  connection: ReadyStaysConnection,
  now: Date,
  window: { from: string; to: string },
  cacheKey: string,
): Promise<StaysHospitalitySnapshot> {
  const active = snapshotInflight.get(cacheKey);
  if (active) return active;
  const request = (async (): Promise<StaysHospitalitySnapshot> => {
    try {
      const coverage = await new StaysReadOnlyClient({
        baseUrl: connection.baseUrl,
        login: connection.login,
        password: connection.password,
        maxRecords: 2_000,
        paginationConcurrency: PAGINATION_CONCURRENCY,
      }).getCoverage(window);
      if (coverage.truncated.listings || coverage.truncated.reservations) return { state: "unavailable", reason: "STAYS_COVERAGE_PARTIAL", window };
      const asOfDate = businessDate(now);
      const value = {
        state: "connected" as const, window, syncedAt: coverage.syncedAt,
        complete: true,
        listings: coverage.listings, reservations: coverage.reservations,
        metrics: calculateHospitalityMetrics(coverage.listings, coverage.reservations, asOfDate.slice(0, 7), asOfDate),
      };
      snapshotCache.set(cacheKey, {
        value,
        expiresAt: now.getTime() + SNAPSHOT_CACHE_MS,
        staleUntil: now.getTime() + SNAPSHOT_STALE_MS,
        observedAt: now.getTime(),
      });
      while (snapshotCache.size > 12) snapshotCache.delete(snapshotCache.keys().next().value!);
      if (operationalSnapshotConfigured(environment)) {
        await saveOperationalSnapshot("stays", connection.accountKey, value,
          value.reservations.length, new Date().toISOString(), environment);
      }
      return value;
    } catch (error) {
      return { state: "unavailable", reason: error instanceof StaysApiError ? error.code : "STAYS_UNAVAILABLE", window };
    }
  })();
  snapshotInflight.set(cacheKey, request);
  try { return await request; }
  finally { snapshotInflight.delete(cacheKey); }
}

export async function getStaysHospitalitySnapshot(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  now = new Date(),
): Promise<StaysHospitalitySnapshot> {
  const window = collectionWindow(now);
  const connection = resolveStaysConnection(environment);
  if (connection.state === "disabled") return { state: "disabled", reason: connection.reason, window };
  if (connection.state !== "ready") return { state: "unavailable", reason: connection.reason, window };
  const cacheKey = `${connection.accountKey}:${window.from}:${window.to}`;
  const cached = snapshotCache.get(cacheKey);
  if (cached && cached.expiresAt > now.getTime()) return cached.value;
  return refreshStaysHospitalitySnapshot(environment, connection, now, window, cacheKey);
}

/**
 * Fast list-page path: once a complete snapshot exists, render it immediately
 * while a fresh GET-only collection is performed after the response. Cold
 * starts still wait for complete coverage, so partial data is never exposed.
 */
export async function getStaysHospitalitySnapshotForPage(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  now = new Date(),
): Promise<StaysHospitalitySnapshot> {
  const window = collectionWindow(now);
  const connection = resolveStaysConnection(environment);
  if (connection.state === "disabled") return { state: "disabled", reason: connection.reason, window };
  if (connection.state !== "ready") return { state: "unavailable", reason: connection.reason, window };
  const cacheKey = `${connection.accountKey}:${window.from}:${window.to}`;
  const cached = snapshotCache.get(cacheKey);
  if (cached && cached.staleUntil > now.getTime()) {
    if (now.getTime() - cached.observedAt >= PAGE_REFRESH_MS) {
      after(async () => {
        await refreshStaysHospitalitySnapshot(environment, connection, new Date(), window, cacheKey);
      });
    }
    return cached.value;
  }
  if (operationalSnapshotConfigured(environment)) {
    const stored = await readOperationalSnapshot<Extract<StaysHospitalitySnapshot, { state: "connected" }>>(
      "stays", connection.accountKey, environment);
    const observed = stored ? Date.parse(stored.observedAt) : NaN;
    if (stored?.data.state === "connected" && stored.data.complete && stored.data.window.from === window.from
      && stored.data.window.to === window.to && Number.isFinite(observed)
      && observed <= now.getTime() && now.getTime() - observed < DURABLE_MAX_AGE_MS
      && Array.isArray(stored.data.listings) && Array.isArray(stored.data.reservations)) {
      const asOfDate = businessDate(now);
      const value = { ...stored.data, sourceState: "stored" as const,
        metrics: calculateHospitalityMetrics(stored.data.listings, stored.data.reservations, asOfDate.slice(0, 7), asOfDate) };
      snapshotCache.set(cacheKey, { value, expiresAt: observed + SNAPSHOT_CACHE_MS, observedAt: observed,
        staleUntil: Math.max(observed + SNAPSHOT_STALE_MS, now.getTime() + SNAPSHOT_CACHE_MS) });
      if (now.getTime() - observed >= PAGE_REFRESH_MS) {
        after(async () => { await refreshStaysHospitalitySnapshot(environment, connection, new Date(), window, cacheKey); });
      }
      return value;
    }
  }
  return refreshStaysHospitalitySnapshot(environment, connection, now, window, cacheKey);
}

export async function getStaysListings(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): Promise<readonly StaysListingCore[]> {
  const connection = resolveStaysConnection(environment);
  if (connection.state !== "ready") return [];
  const cacheKey = connection.accountKey;
  const cached = listingsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const active = listingsInflight.get(cacheKey);
  if (active) return active;
  const request = new StaysReadOnlyClient({ baseUrl: connection.baseUrl, login: connection.login, password: connection.password, maxRecords: 2_000 })
    .getListings()
    .then((result) => {
      if (result.truncated) return [];
      listingsCache.set(cacheKey, { value: result.records, expiresAt: Date.now() + REVENUE_CACHE_MS });
      while (listingsCache.size > 12) listingsCache.delete(listingsCache.keys().next().value!);
      return result.records;
    })
    .catch(() => []);
  listingsInflight.set(cacheKey, request);
  try { return await request; }
  finally { listingsInflight.delete(cacheKey); }
}

export async function getStaysReservationDetail(
  reference: string,
  environment: Readonly<Record<string, string | undefined>> = process.env,
  fallbackReservation?: StaysReservationCore,
): Promise<{ state: "connected"; detail: StaysReservationDetail; syncedAt: string } | { state: "unavailable"; reason: string }> {
  const connection = resolveStaysConnection(environment);
  if (connection.state !== "ready") return { state: "unavailable", reason: connection.reason };
  try {
    const detail = await new StaysReadOnlyClient({
      baseUrl: connection.baseUrl,
      login: connection.login,
      password: connection.password,
    }).getReservationDetail(reference, fallbackReservation);
    return { state: "connected", detail, syncedAt: new Date().toISOString() };
  } catch (error) {
    return {
      state: "unavailable",
      reason: error instanceof StaysApiError
        ? error.code
        : error instanceof StaysContractError
          ? "STAYS_INVALID_RESPONSE"
          : "STAYS_UNAVAILABLE",
    };
  }
}

/**
 * Situação atual de reservas pelo código, consultadas uma a uma na Stays (até 5 de cada vez). Serve para as
 * reservas que sumiram da listagem, como as canceladas. Reserva que não deu para ler fica de fora do resultado.
 */
export async function getStaysReservationCores(
  references: readonly string[],
  environment: Readonly<Record<string, string | undefined>> = process.env,
): Promise<ReadonlyMap<string, StaysReservationCore>> {
  const connection = resolveStaysConnection(environment);
  const found = new Map<string, StaysReservationCore>();
  if (connection.state !== "ready") return found;
  const client = new StaysReadOnlyClient({ baseUrl: connection.baseUrl, login: connection.login, password: connection.password, maxAttempts: 2 });
  const unique = [...new Set(references)].filter(reference => /^[A-Za-z0-9_-]{1,80}$/.test(reference));
  for (let start = 0; start < unique.length; start += 5) {
    const results = await Promise.all(unique.slice(start, start + 5).map(reference =>
      client.getReservationCore(reference).then(core => [reference, core] as const).catch(() => null)));
    for (const result of results) if (result) found.set(result[0], result[1]);
  }
  return found;
}

export async function getVisiblePrimaryGuestNames(
  reservations: readonly StaysReservationCore[],
  environment: Readonly<Record<string, string | undefined>> = process.env,
  now = Date.now(),
): Promise<ReadonlyMap<string, string>> {
  const connection = resolveStaysConnection(environment);
  if (connection.state !== "ready") return new Map();
  for (const [key, value] of guestNameCache) {
    if (value.expiresAt <= now) guestNameCache.delete(key);
  }
  const accountScope = connection.accountScope;
  const client = new StaysReadOnlyClient({
    baseUrl: connection.baseUrl,
    login: connection.login,
    password: connection.password,
    maxAttempts: 2,
  });
  const names = new Map<string, string>();
  const pending = reservations.filter((reservation) => {
    if (reservation.primaryGuestName) {
      names.set(reservation.externalId, reservation.primaryGuestName);
      return false;
    }
    const cacheKey = `${accountScope}:${reservation.externalId}`;
    const cached = guestNameCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      guestNameCache.delete(cacheKey);
      guestNameCache.set(cacheKey, cached);
      if (cached.name) names.set(reservation.externalId, cached.name);
      return false;
    }
    return true;
  });
  const batchSize = 5;
  for (let index = 0; index < pending.length; index += batchSize) {
    const batch = pending.slice(index, index + batchSize);
    const results = await Promise.all(batch.map(async (reservation) => {
      try {
        return [reservation, await client.getReservationPrimaryGuestName(
          reservation.reference,
          reservation.clientId,
        )] as const;
      } catch {
        return [reservation, null] as const;
      }
    }));
    for (const [reservation, name] of results) {
      const cacheKey = `${accountScope}:${reservation.externalId}`;
      guestNameCache.delete(cacheKey);
      // Nome encontrado quase nunca muda; nome não encontrado é tentado de novo em menos de 1 minuto.
      guestNameCache.set(cacheKey, { name, expiresAt: now + (name ? GUEST_CACHE_MS : GUEST_MISS_CACHE_MS) });
      while (guestNameCache.size > GUEST_CACHE_MAX) {
        const oldest = guestNameCache.keys().next().value;
        if (oldest === undefined) break;
        guestNameCache.delete(oldest);
      }
      if (name) names.set(reservation.externalId, name);
    }
  }
  return names;
}

/**
 * Nomes de hóspede que outra tela já buscou na Stays (getVisiblePrimaryGuestNames) e que ainda valem na memória.
 * Não chama a Stays: o que não estiver guardado simplesmente fica de fora.
 */
export function getCachedPrimaryGuestNames(
  reservationExternalIds: readonly string[],
  environment: Readonly<Record<string, string | undefined>> = process.env,
  now = Date.now(),
): ReadonlyMap<string, string> {
  const connection = resolveStaysConnection(environment);
  const names = new Map<string, string>();
  if (connection.state !== "ready") return names;
  for (const externalId of new Set(reservationExternalIds)) {
    const cached = guestNameCache.get(`${connection.accountScope}:${externalId}`);
    const name = cached && cached.expiresAt > now ? cached.name?.trim() : null;
    if (name) names.set(externalId, name);
  }
  return names;
}

export async function loadScopedStaysReservationDetail(
  reference: string,
  loadSnapshot: () => Promise<StaysHospitalitySnapshot> = () => getStaysHospitalitySnapshot(),
  loadDetail: (target: string, fallback: StaysReservationCore) => ReturnType<typeof getStaysReservationDetail>
    = (target, fallback) => getStaysReservationDetail(target, process.env, fallback),
) {
  const snapshot = await loadSnapshot();
  if (snapshot.state !== "connected" || !snapshot.complete) return { state: "not_found" as const };
  const listed = snapshot.reservations.find((item) => item.reference === reference);
  if (!listed) return { state: "not_found" as const };
  const result = await loadDetail(reference, listed);
  if (result.state !== "connected") {
    return { state: "partial" as const, snapshot, reservation: listed, reason: result.reason };
  }
  if (result.detail.externalId !== listed.externalId) {
    return {
      state: "partial" as const,
      snapshot,
      reservation: listed,
      reason: "STAYS_DETAIL_ID_MISMATCH",
    };
  }
  return { state: "connected" as const, snapshot, detail: result.detail, syncedAt: result.syncedAt };
}

/**
 * Fast path for the operational reservation screen.  A detail GET already
 * includes the reservation, its payments and its client, so the screen must
 * not wait for the complete reservations collection when that GET succeeds.
 * The broader snapshot remains the safe fallback for partial responses.
 */
export async function loadStaysReservationDetailForPage(
  reference: string,
  loadDetail: (target: string, fallback?: StaysReservationCore) => ReturnType<typeof getStaysReservationDetail>
    = (target, fallback) => getStaysReservationDetail(target, process.env, fallback),
  loadListings: () => Promise<readonly StaysListingCore[]> = () => getStaysListings(),
  loadSnapshot: () => Promise<StaysHospitalitySnapshot> = () => getStaysHospitalitySnapshot(),
) {
  const [detailResult, listings] = await Promise.all([loadDetail(reference), loadListings()]);
  if (detailResult.state === "connected") {
    return { state: "connected" as const, detail: detailResult.detail, listings, syncedAt: detailResult.syncedAt };
  }

  const snapshot = await loadSnapshot();
  if (snapshot.state !== "connected" || !snapshot.complete) return { state: "not_found" as const };
  const reservation = snapshot.reservations.find((item) => item.reference === reference);
  if (!reservation) return { state: "not_found" as const };

  // O GET individual às vezes omite campos secundários. Quando o contrato do
  // detalhe não fecha, reaproveitamos o núcleo já validado da coleção e ainda
  // buscamos cliente e pagamentos separadamente, sem degradar a tela inteira.
  if (detailResult.reason === "STAYS_INVALID_RESPONSE") {
    const recovered = await loadDetail(reference, reservation);
    if (recovered.state === "connected") {
      return { state: "connected" as const, detail: recovered.detail, listings, syncedAt: recovered.syncedAt };
    }
  }
  return { state: "partial" as const, snapshot, reservation, reason: detailResult.reason };
}

export type StaysRevenueReadModel =
  | { state: "disabled" | "unavailable"; reason: string; window: { from: string; to: string } }
  | {
    state: "connected";
    window: { from: string; to: string };
    syncedAt: string;
    items: readonly StaysReceivable[];
    totals: ReturnType<typeof receivableTotals>;
    reservationPaidSummaryCents: number;
    reconciliationDifferenceCents: number;
    reservationCount: number;
    failedReservationCount: number;
    duplicateCount: number;
    conflictCount: number;
    rejectedPaymentCount: number;
    listings: readonly StaysListingCore[];
    reservations: readonly StaysReservationCore[];
  };

export async function collectStaysRevenueReceivables(
  reservations: readonly StaysReservationCore[],
  listings: readonly StaysListingCore[],
  asOfDate: string,
  load: (reservation: StaysReservationCore) => Promise<{
    reservation: StaysReservationCore;
    guestName: string | null;
    payments: readonly import("./stays-contract").StaysPayment[];
    rejectedCount: number;
  }>,
) {
  const items: StaysReceivable[] = [];
  let failedReservationCount = 0, duplicateCount = 0, conflictCount = 0, rejectedPaymentCount = 0;
  for (let index = 0; index < reservations.length; index += 5) {
    const batch = reservations.slice(index, index + 5);
    const results = await Promise.all(batch.map(async (reservation) => {
      try { return { reservation, detail: await load(reservation) }; }
      catch { return { reservation, detail: null }; }
    }));
    for (const { reservation, detail } of results) {
      if (!detail || detail.reservation.externalId !== reservation.externalId) {
        failedReservationCount += 1;
        continue;
      }
      const mapped = mapReservationReceivables(
        reservation, detail.payments, listings, asOfDate, detail.guestName,
      );
      items.push(...mapped.items);
      duplicateCount += mapped.duplicateCount;
      conflictCount += mapped.conflictCount;
      rejectedPaymentCount += detail.rejectedCount;
    }
  }
  return { items, failedReservationCount, duplicateCount, conflictCount, rejectedPaymentCount };
}

export async function getStaysRevenueReadModel(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  now = new Date(),
): Promise<StaysRevenueReadModel> {
  const snapshot = await getStaysHospitalitySnapshot(environment, now);
  if (snapshot.state !== "connected") return snapshot;
  const connection = resolveStaysConnection(environment);
  if (connection.state !== "ready") return { state: "unavailable", reason: connection.reason, window: snapshot.window };
  const accountScope = connection.accountScope;
  const cacheKey = `${accountScope}:${snapshot.window.from}:${snapshot.window.to}`;
  const cached = revenueCache.get(cacheKey);
  if (cached && cached.expiresAt > now.getTime()) return cached.value;
  const active = revenueInflight.get(cacheKey);
  if (active) return active;
  const request = (async (): Promise<StaysRevenueReadModel> => {
    const client = new StaysReadOnlyClient({
      baseUrl: connection.baseUrl,
      login: connection.login,
      password: connection.password,
      maxAttempts: 2,
    });
    const collected = await collectStaysRevenueReceivables(
      snapshot.reservations,
      snapshot.listings,
      now.toISOString().slice(0, 10),
      async (reservation) => {
        const result = await client.getReservationFinancialDetail(reservation.reference);
        return {
          reservation,
          guestName: result.guestName,
          payments: result.payments,
          rejectedCount: result.rejectedCount,
        };
      },
    );
    const { items, failedReservationCount, duplicateCount, conflictCount, rejectedPaymentCount } = collected;
    const totals = receivableTotals(items);
    const reservationPaidSummaryCents = snapshot.reservations.reduce((sum, item) => sum + item.paidCents, 0);
    const value: StaysRevenueReadModel = {
      state: "connected", window: snapshot.window, syncedAt: new Date().toISOString(),
      items, totals, reservationPaidSummaryCents,
      reconciliationDifferenceCents: totals.paidCents - reservationPaidSummaryCents,
      reservationCount: snapshot.reservations.length, failedReservationCount,
      duplicateCount, conflictCount, rejectedPaymentCount, listings: snapshot.listings, reservations: snapshot.reservations,
    };
    revenueCache.set(cacheKey, { value, expiresAt: now.getTime() + REVENUE_CACHE_MS });
    while (revenueCache.size > 20) revenueCache.delete(revenueCache.keys().next().value!);
    return value;
  })();
  revenueInflight.set(cacheKey, request);
  try { return await request; }
  finally { revenueInflight.delete(cacheKey); }
}
