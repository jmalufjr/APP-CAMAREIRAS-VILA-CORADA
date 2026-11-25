import { NextRequest, NextResponse } from "next/server";
import { manualTransactionDescription, parseManualTransactionInput } from "@/gestao/lib/finance/manual-reservation-transactions";
import { createManualReservationTransaction } from "@/gestao/lib/finance/manual-reservation-transactions.server";
import { requestHasDirectorSession } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { loadScopedStaysReservationDetail } from "@/gestao/lib/integrations/stays/stays-hospitality.server";

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  if (!requestHasDirectorSession(request)) return noStore({ error: "Não autorizado." }, 401);
  const { reference } = await params;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference)) return noStore({ error: "Reserva inválida." }, 400);
  const input = parseManualTransactionInput(await request.json().catch(() => null));
  if (!input) return noStore({ error: "Revise valor, origem, status e datas da transação." }, 400);
  const result = await loadScopedStaysReservationDetail(reference);
  if (result.state === "not_found") return noStore({ error: "Reserva não encontrada na Stays." }, 404);
  const reservation = result.state === "connected" ? result.detail : result.reservation;
  const listing = result.snapshot.listings.find((item) => item.externalId === reservation.listingId);
  const guestName = result.state === "connected"
    ? result.detail.client?.name ?? result.detail.primaryGuestName
    : reservation.primaryGuestName;
  try {
    const transaction = await createManualReservationTransaction({
      reservationExternalId: reservation.externalId, reservationReference: reservation.reference,
      listingExternalId: reservation.listingId, listingName: listing?.internalName ?? "Acomodação não mapeada",
      guestName: guestName ?? null, description: manualTransactionDescription(guestName ?? null, reservation.reference),
    }, input);
    return noStore({ transaction }, 201);
  } catch {
    return noStore({ error: "Não foi possível gravar a transação agora." }, 503);
  }
}
