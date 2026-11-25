import { NextRequest, NextResponse } from "next/server";
import { parseReceivableCreateInput } from "@/gestao/lib/finance/reservation-receivables";
import { createManualReservationReceivable } from "@/gestao/lib/finance/reservation-receivables.server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { loadScopedStaysReservationDetail } from "@/gestao/lib/integrations/stays/stays-hospitality.server";

const noStore = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  if (!requestHasDirectorSession(request)) return noStore({ error: "Não autorizado." }, 401);
  const { reference } = await params;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference)) return noStore({ error: "Reserva inválida." }, 400);
  const input = parseReceivableCreateInput(await request.json().catch(() => null));
  if (!input) return noStore({ error: "Revise o valor, as datas e o meio de pagamento da transação." }, 400);
  const result = await loadScopedStaysReservationDetail(reference);
  if (result.state === "not_found") return noStore({ error: "Reserva não encontrada na Stays." }, 404);
  const reservation = result.state === "connected" ? result.detail : result.reservation;
  const listing = result.snapshot.listings.find((item) => item.externalId === reservation.listingId);
  const guestName = result.state === "connected" ? result.detail.client?.name ?? result.detail.primaryGuestName : reservation.primaryGuestName;
  try {
    const receivable = await createManualReservationReceivable({
      reservationExternalId: reservation.externalId, reservationReference: reservation.reference,
      listingExternalId: reservation.listingId, listingName: listing?.internalName ?? "Acomodação não mapeada",
      guestName: guestName ?? null,
    }, input, requestSessionIdentity(request)!.username);
    return noStore({ receivable }, 201);
  } catch (error) {
    if (error instanceof Error && error.message.includes("MIGRATION_REQUIRED")) return noStore({ error: "A atualização financeira precisa ser concluída antes desta operação." }, 409);
    return noStore({ error: "Não foi possível criar o recebível agora." }, 503);
  }
}
