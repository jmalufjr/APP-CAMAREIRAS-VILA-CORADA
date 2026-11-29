import { after, NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { getStaysHospitalitySnapshotForPage, getVisiblePrimaryGuestNames } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { businessDate } from "@/gestao/lib/integrations/stays/stays.server";
import { staysConnectionCacheScope } from "@/gestao/lib/integrations/stays/stays-connection.server";
import { listReservationCardReadModels } from "@/gestao/lib/finance/manual-reservation-transactions.server";
import { loadReservationMapFinancials } from "@/gestao/lib/reservations/reservation-map-financial.server";
import { listReservationNotes } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { invoiceCheckoutPassed } from "@/gestao/lib/integrations/fiscal/invoice";
import { listVisibleStayCharges } from "@/gestao/lib/finance/receipt-distributions.server";
import { lodgingNoteExpectedAmounts, type LodgingExpectedAmounts } from "@/gestao/components/fiscal/note-state-display";
import { addMapDays, buildReservationMap, mapDate, MAP_VIEWS, type MapFinancial, type MapViewDays } from "@/gestao/lib/reservations/reservation-map";
import { mapNotesDetail, needsChargesForDifference, type MapNotesDetail } from "./map-notes";
import { peekReservationMapResponse, refreshReservationMapResponse } from "@/gestao/lib/reservations/reservation-map-response-cache.server";
import type { ReservationMapResponse } from "@/gestao/lib/reservations/reservation-map-cache";

const headers = { "Cache-Control": "private, no-store" };
export const maxDuration = 60;
class MapReadError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

type NoteStore = Awaited<ReturnType<typeof listReservationNotes>>;
type MapSourceReservation = { externalId: string; checkOutDate: string; checkOutTime?: string | null };

/**
 * Estado das duas notas (hospedagem e consumo) de cada reserva visível: só o estado e marcas sim/não (check-out
 * passou, há nota de teste, nota emitida com valor diferente), sem número, valor ou documento.
 * A falha desta leitura nunca derruba o mapa nem vira "sem nota": sem resposta, as notas ficam "indisponíveis".
 */
async function buildMapNotes(reservations: readonly MapSourceReservation[], store: NoteStore | null,
  financials: ReadonlyMap<string, MapFinancial>): Promise<Map<string, MapNotesDetail>> {
  // Só quando existe nota emitida só de hospedagem: as cobranças dizem quanto do consumo fica fora dela.
  const needing = new Set(reservations.filter(reservation => needsChargesForDifference(store?.notes.get(reservation.externalId)))
    .map(reservation => reservation.externalId));
  const charges = needing.size ? await listVisibleStayCharges([...needing]).catch(() => null) : null;
  return new Map(reservations.map(reservation => {
    const total = financials.get(reservation.externalId)?.totalCents;
    let expected: LodgingExpectedAmounts | null = null;
    if (typeof total === "number") {
      const list = needing.has(reservation.externalId) && charges?.state === "connected" ? charges.charges.get(reservation.externalId) ?? [] : null;
      const amounts = list ? lodgingNoteExpectedAmounts(total, list) : null;
      // oldNoteCents: nota só de hospedagem antiga, que saiu levando parte do consumo, não é "diferença".
      expected = { totalCents: total, lodgingOnlyCents: amounts?.lodgingOnlyCents ?? null, oldNoteCents: amounts?.oldNoteCents ?? null };
    }
    return [reservation.externalId, mapNotesDetail(store?.notes.get(reservation.externalId), { environment: store?.environment,
      checkoutPassed: invoiceCheckoutPassed(reservation.checkOutDate, reservation.checkOutTime ?? null), expected })];
  }));
}

async function loadMap(start: string, days: MapViewDays, today: string): Promise<ReservationMapResponse> {
  const snapshot = await getStaysHospitalitySnapshotForPage();
  if (snapshot.state !== "connected" || !snapshot.complete)
    throw new MapReadError(503, "A Stays está indisponível. Nenhuma reserva parcial será exibida.");
  if (start < snapshot.window.from || addMapDays(start, days) > addMapDays(snapshot.window.to, 1))
    throw new MapReadError(422, "Este período está fora da cobertura consultada na Stays.");
  const map = buildReservationMap(snapshot.listings, snapshot.reservations, start, days, today);
  const visibleIds = new Set(map.reservations.filter(reservation => reservation.stage !== "blocked" && reservation.stage !== "maintenance")
    .map(reservation => reservation.externalId));
  const visibleSource = snapshot.reservations.filter(reservation => visibleIds.has(reservation.externalId));
  const [financials, cardReadModels, noteStore] = await Promise.all([
    loadReservationMapFinancials(visibleSource), listReservationCardReadModels([...visibleIds]),
    listReservationNotes([...visibleIds]).catch(() => null),
  ]);
  const notes = await buildMapNotes(visibleSource, noteStore, financials);
  const knownNames = new Map(visibleSource.flatMap(reservation => {
    const name = reservation.primaryGuestName?.trim() || cardReadModels.guestNames.get(reservation.externalId)?.trim();
    return name ? [[reservation.externalId, name] as const] : [];
  }));
  const unresolved = visibleSource.filter(reservation => !knownNames.has(reservation.externalId));
  const fetchedNames = unresolved.length ? await getVisiblePrimaryGuestNames(unresolved) : new Map<string, string>();
  return { ...map, reservations: map.reservations.map(reservation => ({
    ...reservation, primaryGuestName: knownNames.get(reservation.externalId) ?? fetchedNames.get(reservation.externalId)
      ?? reservation.primaryGuestName, financial: financials.get(reservation.externalId) ?? null,
    notes: notes.get(reservation.externalId) ?? null,
  })), syncedAt: snapshot.syncedAt, sourceState: snapshot.sourceState ?? "live" };
}

export async function GET(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return NextResponse.json({ error: "Não autorizado." }, { status: 401, headers });
  const start = request.nextUrl.searchParams.get("start") ?? "";
  const days = Number(request.nextUrl.searchParams.get("days"));
  if (mapDate(start) === null || !MAP_VIEWS.includes(days as MapViewDays))
    return NextResponse.json({ error: "Período inválido. Escolha 7, 15 ou 30 dias." }, { status: 400, headers });
  const today = businessDate(new Date());
  const key = `${staysConnectionCacheScope()}:${today}:${start}:${days}`;
  const load = () => loadMap(start, days as MapViewDays, today);
  const respond = (entry: { data: ReservationMapResponse; savedAt: number }, state: "fresh" | "stale") =>
    NextResponse.json({ ...entry.data, cacheState: state, mapCalculatedAt: new Date(entry.savedAt).toISOString() }, { headers });
  const cached = peekReservationMapResponse(key);
  if (cached) {
    if (cached.state === "stale") after(async () => { try { await refreshReservationMapResponse(key, load); } catch { /* Retain the last complete snapshot. */ } });
    return respond(cached, cached.state);
  }
  try { return respond(await refreshReservationMapResponse(key, load), "fresh"); }
  catch (error) {
    const failure = error instanceof MapReadError ? error : new MapReadError(503, "Não foi possível consultar o mapa completo.");
    return NextResponse.json({ error: failure.message }, { status: failure.status, headers });
  }
}
