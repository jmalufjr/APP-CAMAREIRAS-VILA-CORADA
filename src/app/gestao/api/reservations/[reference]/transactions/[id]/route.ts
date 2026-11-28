import { NextRequest, NextResponse } from "next/server";
import { parseManualTransactionInput } from "@/gestao/lib/finance/manual-reservation-transactions";
import { deleteManualReservationTransaction, updateManualReservationTransaction } from "@/gestao/lib/finance/manual-reservation-transactions.server";
import { requestHasDirectorSession } from "@/gestao/lib/auth/manual-transaction-request-auth.server";

const transactionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const noStore = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ reference: string; id: string }> }) {
  if (!requestHasDirectorSession(request)) return noStore({ error: "Não autorizado." }, 401);
  const { reference, id } = await params;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference) || !transactionId.test(id)) return noStore({ error: "Transação inválida." }, 400);
  const input = parseManualTransactionInput(await request.json().catch(() => null));
  if (!input) return noStore({ error: "Revise valor, origem, status e datas da transação." }, 400);
  try { return noStore({ transaction: await updateManualReservationTransaction(id, reference, input) }); }
  catch { return noStore({ error: "Transação não encontrada ou indisponível." }, 404); }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ reference: string; id: string }> }) {
  if (!requestHasDirectorSession(request)) return noStore({ error: "Não autorizado." }, 401);
  const { reference, id } = await params;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference) || !transactionId.test(id)) return noStore({ error: "Transação inválida." }, 400);
  try { await deleteManualReservationTransaction(id, reference); return new NextResponse(null, { status: 204, headers: { "Cache-Control": "private, no-store" } }); }
  catch { return noStore({ error: "Transação não encontrada ou indisponível." }, 404); }
}
