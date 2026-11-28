import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { listKnownGuestNamesByReservation } from "@/gestao/lib/finance/manual-reservation-transactions.server";
import { getStaysHospitalitySnapshotForPage, getStaysListings, getStaysReservationDetail, getVisiblePrimaryGuestNames } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { listAllPendingDirectStayCharges, listVisibleStayCharges } from "@/gestao/lib/finance/receipt-distributions.server";
import { listPriceBooks } from "@/gestao/lib/finance/reservation-pricing.server";
import { includeHistoricalPendingReservations, pendingReservationOptions } from "@/gestao/lib/finance/pending-reservation-options";
import { matchingPendingReservations } from "@/gestao/lib/finance/reservation-option-search";

const response = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const looksLikeReservationCode = (query: string) => /^[A-Za-z0-9]{5,8}$/.test(query) && /\d/.test(query);

async function findExactCodeOutsideList(query: string) {
  const [detail, listings] = await Promise.all([getStaysReservationDetail(query), getStaysListings()]);
  if (detail.state !== "connected" || detail.detail.reference.toUpperCase() !== query.toUpperCase()) return null;
  if (!listings.some(listing => listing.externalId === detail.detail.listingId)) throw new Error("LISTING_UNVERIFIED");
  const id = detail.detail.externalId;
  const [charges, pricing] = await Promise.all([listVisibleStayCharges([id]), listPriceBooks([id])]);
  if (charges.state !== "connected" || pricing.state !== "connected") throw new Error("BALANCES_UNAVAILABLE");
  const guest = detail.detail.client?.name ?? detail.detail.guestsList.find(person => person.primary)?.name;
  return pendingReservationOptions([detail.detail], charges.charges, pricing.books,
    guest ? new Map([[id, guest]]) : new Map());
}

export async function GET(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return response({ error: "Não autorizado." }, 401);
  const query = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (query.length < 2 || query.length > 80) return response({ error: "Digite pelo menos dois caracteres para buscar uma reserva." }, 400);
  // Search the same complete, persisted operational snapshot used by /reservas.
  const snapshot = await getStaysHospitalitySnapshotForPage();
  if (snapshot.state !== "connected" || !snapshot.complete) return response({ error: "Reservas indisponíveis. Tente novamente." }, 503);
  const ids = snapshot.reservations.map(reservation => reservation.externalId);
  const currentIds = new Set(ids);
  const [charges, pricing, allPending] = await Promise.all([listVisibleStayCharges(ids), listPriceBooks(ids), listAllPendingDirectStayCharges()]);
  if (charges.state !== "connected" || pricing.state !== "connected" || allPending.state !== "connected")
    return response({ error: "Saldos das reservas indisponíveis. Tente novamente." }, 503);
  try {
    const preliminary = pendingReservationOptions(snapshot.reservations, charges.charges, pricing.books, new Map());
    const pendingReferences = new Set(preliminary.map(option => option.reference));
    const missingNames = snapshot.reservations.filter(reservation => pendingReferences.has(reservation.reference) && !reservation.primaryGuestName)
      .map(reservation => reservation.externalId);
    const historicalIds = [...allPending.pending.keys()].filter(id => !currentIds.has(id));
    const guests = await listKnownGuestNamesByReservation([...missingNames, ...historicalIds]);
    let resolvedNames = guests;
    if (!looksLikeReservationCode(query) && missingNames.length) {
      const unresolvedIds = new Set(missingNames);
      const unresolved = snapshot.reservations.filter(reservation => unresolvedIds.has(reservation.externalId));
      const liveNames = await getVisiblePrimaryGuestNames(unresolved);
      if (liveNames.size) resolvedNames = new Map([...guests, ...liveNames]);
    }
    const options = includeHistoricalPendingReservations(
      pendingReservationOptions(snapshot.reservations, charges.charges, pricing.books, resolvedNames),
      currentIds, allPending.pending, resolvedNames);
    let matches = matchingPendingReservations(options, query);
    // Some codes can be opened by the individual Stays GET but are absent from its collection.
    if (!matches.length && looksLikeReservationCode(query)) matches = await findExactCodeOutsideList(query) ?? [];
    return response({ options: matches, total: matches.length });
  } catch {
    return response({ error: "Não foi possível conferir todas as reservas pendentes." }, 503);
  }
}
