import type { StaysListingCore, StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import { NOTE_KINDS, NOTE_STATE_DESCRIPTIONS, NOTE_STATE_TONES, noteIndicatorLabel,
  type NoteKind, type NoteState, type NoteTone } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { reservationOriginLabel } from "./reservation-display";

const DAY_MS = 86_400_000;
export const MAP_VIEWS = [7, 15, 30] as const;
export type MapViewDays = typeof MAP_VIEWS[number];
export type MapStage = "reserved" | "hosted" | "finalized" | "blocked" | "maintenance";
export type MapUnit = Pick<StaysListingCore, "externalId" | "internalName" | "status">;
export type MapReservation = Pick<StaysReservationCore,
  "externalId" | "reference" | "listingId" | "primaryGuestName" | "checkInDate" | "checkOutDate" | "guestCount"> &
  { stage: MapStage; channel: string };
export type MapFinancial = {
  status: "pending" | "completed";
  totalCents: number | null;
  lodgingCents: number | null;
  extrasCents: number | null;
  consumptionCents: number | null;
  commissionCents: number | null;
  commissionOrigin: "batch" | "manual" | "stays" | "missing" | "stale" | "unavailable" | "not_applicable";
  expectedCents: number | null;
  /** OTA estimate before a batch is defined; never counts as a confirmed settlement. */
  previewExpectedCents: number | null;
  receivedCents: number | null;
  remainingCents: number | null;
  isOta: boolean;
};
/**
 * Mínimo fiscal por reserva no mapa: só o estado de cada nota, sem número, valor nem documento.
 * "unavailable" é o terceiro estado: a leitura falhou e não dá para afirmar que não existe nota.
 */
export type MapNotes = { lodging: NoteState; consumption: NoteState };
/** notes é null em bloqueio e manutenção (não há nota a emitir); ausente em resposta antiga ainda em memória. */
export type MapReservationWithFinancial = MapReservation & { financial: MapFinancial | null; notes?: MapNotes | null };

/** Resumo de notas de uma reserva para o mapa. Sem leitura (summary ausente), os dois ficam "indisponível". */
export function mapReservationNotes(summary: { lodging: { state: NoteState }; consumption: { state: NoteState } } | null | undefined): MapNotes {
  return summary ? { lodging: summary.lodging.state, consumption: summary.consumption.state }
    : { lodging: "unavailable", consumption: "unavailable" };
}
/** Uma linha por extenso para cada nota: tooltip do mapa, title dos pontinhos e leitor de tela. */
export function mapNoteLines(notes: MapNotes | null | undefined): { kind: NoteKind; state: NoteState; tone: NoteTone; label: string; text: string }[] {
  if (!notes) return [];
  return NOTE_KINDS.map(kind => ({ kind, state: notes[kind], tone: NOTE_STATE_TONES[notes[kind]],
    label: noteIndicatorLabel(kind, notes[kind]), text: NOTE_STATE_DESCRIPTIONS[kind][notes[kind]] }));
}
export type MapMetrics = { units: number; occupied: number; unavailable: number; available: number;
  occupancyPercent: number | null; arrivals: number; departures: number; inHouseGuests: number };

export function mapDate(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(`${value}T12:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : null;
}

export function addMapDays(value: string, days: number): string {
  const timestamp = mapDate(value);
  if (timestamp === null || !Number.isSafeInteger(days)) throw new Error("MAP_DATE_INVALID");
  return new Date(timestamp + days * DAY_MS).toISOString().slice(0, 10);
}

export function mapDayDifference(from: string, to: string): number {
  const first = mapDate(from), last = mapDate(to);
  if (first === null || last === null) throw new Error("MAP_DATE_INVALID");
  return Math.round((last - first) / DAY_MS);
}

/** Midday endpoints let checkout and next check-in share a calendar day. */
export function reservationMapGeometry(reservation: Pick<MapReservation, "checkInDate" | "checkOutDate">,
  visibleStart: string, days: MapViewDays): { left: number; width: number; clippedStart: boolean; clippedEnd: boolean } | null {
  if (mapDate(reservation.checkInDate) === null || mapDate(reservation.checkOutDate) === null ||
    reservation.checkOutDate <= reservation.checkInDate) return null;
  const first = mapDayDifference(visibleStart, reservation.checkInDate) + .5;
  const last = mapDayDifference(visibleStart, reservation.checkOutDate) + .5;
  const left = Math.max(0, first), right = Math.min(days, last);
  if (right <= left) return null;
  return { left, width: right - left, clippedStart: first < 0, clippedEnd: last > days };
}

export function layoutMapBars<T extends MapReservation>(reservations: readonly T[], start: string, days: MapViewDays) {
  const lanes: number[] = [];
  const bars = reservations.flatMap(reservation => {
    const geometry = reservationMapGeometry(reservation, start, days);
    return geometry ? [{ reservation, ...geometry }] : [];
  }).sort((a, b) => a.left - b.left || a.reservation.externalId.localeCompare(b.reservation.externalId));
  return { bars: bars.map(bar => {
    let lane = lanes.findIndex(end => end <= bar.left);
    if (lane < 0) { lane = lanes.length; lanes.push(0); }
    lanes[lane] = bar.left + bar.width;
    return { ...bar, lane };
  }), lanes: Math.max(1, lanes.length) };
}

function stage(reservation: StaysReservationCore, today: string): MapStage {
  if (reservation.status === "blocked" || reservation.status === "maintenance") return reservation.status;
  if (today < reservation.checkInDate) return "reserved";
  if (today >= reservation.checkOutDate) return "finalized";
  return "hosted";
}

export function buildReservationMap(listings: readonly StaysListingCore[], reservations: readonly StaysReservationCore[],
  start: string, days: MapViewDays, today: string) {
  if (mapDate(start) === null || mapDate(today) === null || !MAP_VIEWS.includes(days)) throw new Error("MAP_RANGE_INVALID");
  const end = addMapDays(start, days);
  const units: MapUnit[] = listings.map(({ externalId, internalName, status }) => ({ externalId, internalName, status }))
    .sort((a, b) => a.internalName.localeCompare(b.internalName, "pt-BR", { numeric: true, sensitivity: "base" }) || a.externalId.localeCompare(b.externalId));
  const knownUnits = new Set(units.map(unit => unit.externalId));
  const usable = reservations.filter(reservation => reservation.status !== "canceled"
    && mapDate(reservation.checkInDate) !== null && mapDate(reservation.checkOutDate) !== null
    && reservation.checkOutDate > reservation.checkInDate);
  const inPeriod: MapReservation[] = usable.filter(reservation => reservation.checkInDate < end && reservation.checkOutDate >= start)
    .map(reservation => ({ externalId: reservation.externalId, reference: reservation.reference,
      listingId: reservation.listingId, primaryGuestName: reservation.primaryGuestName,
      checkInDate: reservation.checkInDate, checkOutDate: reservation.checkOutDate,
      guestCount: reservation.guestCount, channel: reservationOriginLabel(reservation.originName),
      stage: stage(reservation, today) }));
  const visible = inPeriod.filter(reservation => knownUnits.has(reservation.listingId));
  const unassigned = inPeriod.filter(reservation => !knownUnits.has(reservation.listingId));
  const activeUnits = new Set(units.filter(unit => unit.status === "active").map(unit => unit.externalId));
  const inHouse = usable.filter(reservation => !["blocked", "maintenance"].includes(reservation.status)
    && reservation.checkInDate <= today && reservation.checkOutDate > today && activeUnits.has(reservation.listingId));
  const occupied = new Set(inHouse.map(reservation => reservation.listingId)).size;
  const blocked = new Set(usable.filter(reservation => ["blocked", "maintenance"].includes(reservation.status)
    && reservation.checkInDate <= today && reservation.checkOutDate > today && activeUnits.has(reservation.listingId))
    .map(reservation => reservation.listingId));
  const unavailable = [...blocked].filter(id => !inHouse.some(reservation => reservation.listingId === id)).length;
  const metrics: MapMetrics = { units: activeUnits.size, occupied, unavailable,
    available: Math.max(0, activeUnits.size - occupied - unavailable),
    occupancyPercent: activeUnits.size ? Math.round(occupied / activeUnits.size * 100) : null,
    arrivals: usable.filter(reservation => !["blocked", "maintenance"].includes(reservation.status) && reservation.checkInDate === today).length,
    departures: usable.filter(reservation => !["blocked", "maintenance"].includes(reservation.status) && reservation.checkOutDate === today).length,
    inHouseGuests: inHouse.reduce((count, reservation) => count + Math.max(0, reservation.guestCount), 0) };
  return { units, reservations: visible, unassigned, metrics, start, end, days, today };
}
