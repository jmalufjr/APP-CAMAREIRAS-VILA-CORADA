import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { parseCommissionInput } from "@/gestao/lib/finance/reservation-commission";
import { saveReservationCommission } from "@/gestao/lib/finance/reservation-commission.server";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function POST(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  if (!requestHasDirectorSession(request)) return reply({ error: "Não autorizado." }, 401);
  if (!requestSessionIdentity(request)?.pageAccess.includes("batches")) return reply({ error: "Acesso a Lotes necessário para editar a comissão." }, 403);
  const { reference } = await params;
  const input = parseCommissionInput(await request.json().catch(() => null));
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference) || !input) return reply({ error: "Revise a reserva e o valor da comissão." }, 400);
  try { return reply({ revision: await saveReservationCommission(reference, input, requestSessionIdentity(request)!.username) }); }
  catch (caught) {
    const code = caught instanceof Error ? caught.message : "COMMISSION_UNAVAILABLE";
    const messages: Record<string, string> = {
      COMMISSION_IN_BATCH: "Esta hospedagem já está em um lote. Edite a comissão pelo lote aberto; se foi recebido, desfaça a baixa antes.",
      COMMISSION_CONFLICT: "A comissão mudou em outra sessão. Atualize a reserva antes de editar.",
      IDEMPOTENCY_CONFLICT: "Esta solicitação já foi usada para outra alteração. Atualize a reserva.",
      COMMISSION_PRICE_CHANGED: "A Stays mudou o valor da reserva. Confira a composição antes de editar a comissão.",
      COMMISSION_PRICE_UNAVAILABLE: "Separe hospedagem e extras antes de definir a comissão.",
      COMMISSION_NOT_OTA: "Esta reserva não é de uma OTA com comissão.",
      INVALID_COMMISSION: "A comissão deve ser válida e o repasse da hospedagem deve continuar positivo.",
    };
    return reply({ error: messages[code] ?? "Não foi possível salvar a comissão. Atualize a reserva e tente novamente." },
      code === "COMMISSION_CONFLICT" || code === "COMMISSION_IN_BATCH" ? 409 : 503);
  }
}
