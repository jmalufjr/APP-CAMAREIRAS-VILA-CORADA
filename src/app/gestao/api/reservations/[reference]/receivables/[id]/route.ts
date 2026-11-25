import { NextRequest, NextResponse } from "next/server";
import { isUuid, parseReceivableEditInput } from "@/gestao/lib/finance/reservation-receivables";
import { listReservationReceivables, updateReservationReceivable } from "@/gestao/lib/finance/reservation-receivables.server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";

const noStore = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ reference: string; id: string }> }) {
  if (!requestHasDirectorSession(request)) return noStore({ error: "Não autorizado." }, 401);
  const { reference, id } = await params;
  const input = parseReceivableEditInput(await request.json().catch(() => null));
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference) || !isUuid(id) || !input) return noStore({ error: "Revise os dados da transação." }, 400);
  const scoped = await listReservationReceivables({ pageSize: 100, filters: { reservation: reference } });
  if (scoped.state !== "connected" || !scoped.receivables.some((item) => item.id === id && item.reservationReference === reference)) return noStore({ error: "Recebível não encontrado nesta reserva." }, 404);
  try { return noStore({ receivable: await updateReservationReceivable(id, input, requestSessionIdentity(request)!.username) }); }
  catch (error) {
    const message = error instanceof Error ? error.message : "";
    return noStore({ error: message.includes("MIGRATION_REQUIRED") ? "A atualização financeira precisa ser concluída antes desta operação." : "Não foi possível atualizar a receita da reserva." }, 409);
  }
}
