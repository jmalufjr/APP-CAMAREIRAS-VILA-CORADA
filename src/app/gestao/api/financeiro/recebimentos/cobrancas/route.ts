import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { distributionErrorMessage } from "@/gestao/lib/finance/receipt-distributions";
import { listExistingStayChargesByReference, listStayCharges, prepareReservationCharge } from "@/gestao/lib/finance/receipt-distributions.server";

const response = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function POST(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return response({ error: "Não autorizado." }, 401);
  const payload = await request.json().catch(() => null);
  if (!payload || typeof payload.reference !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(payload.reference)) return response({ error: "Selecione uma reserva válida." }, 400);
  try {
    let store;
    try {
      const charge = await prepareReservationCharge(payload.reference, requestSessionIdentity(request)!.username);
      store = await listStayCharges(charge.reservationExternalId);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("CHARGE_UNAVAILABLE")) throw error;
      store = await listExistingStayChargesByReference(payload.reference);
      if (store.state !== "connected" || !store.charges.some(item => item.collectionMode === "direct" && item.amountCents > item.distributedCents)) throw error;
    }
    if (store.state !== "connected") return response({ error: "As cobranças estão indisponíveis. Tente novamente." }, 503);
    return response({ charges: store.charges.filter(item => item.status === "active") });
  }
  catch (error) { return response({ error: distributionErrorMessage(error instanceof Error ? error.message : "") }, 409); }
}
