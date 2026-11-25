import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { parseReclassificationInput } from "@/gestao/lib/finance/reservation-reclassification";
import { reclassifyReservationLine } from "@/gestao/lib/finance/reservation-reclassification.server";
import { pricingError } from "@/gestao/lib/finance/reservation-pricing";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function POST(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  if (!requestHasDirectorSession(request)) return reply({ error: "Não autorizado." }, 401);
  const { reference } = await params;
  const input = parseReclassificationInput(await request.json().catch(() => null));
  if (!input || !/^[A-Za-z0-9_-]{1,80}$/.test(reference)) return reply({ error: "Revise o tipo, a descrição, o valor, a competência e o motivo." }, 400);
  try { return reply({ revision: await reclassifyReservationLine(reference, input, requestSessionIdentity(request)!.username) }); }
  catch (error) {
    const code = error instanceof Error ? error.message : "";
    const message = /CHARGE_BELOW_DISTRIBUTED/.test(code)
      ? "Este valor já tem dinheiro atribuído. Retire a distribuição em Contas a receber antes de mudar o tipo."
      : /CONSUMPTION_DUPLICATE_REVIEW/.test(code)
        ? "Já existe uma conta de consumo importada com este valor. Atualize a reserva e vincule a conta antes de mudar o tipo."
        : /CONSUMPTION_LINK_CONFLICT/.test(code)
          ? "A conta importada mudou, já foi vinculada ou recebeu dinheiro. Atualize a reserva e confira a associação."
      : /DISTRIBUTION_CONFLICT|CHARGE_NOT_FOUND/.test(code)
        ? "O consumo mudou. Atualize a reserva e tente novamente."
        : /PGRST202|42883/.test(code)
          ? "A troca de tipo aguarda a atualização do banco; nenhum valor foi alterado."
          : pricingError(code);
    return reply({ error: message }, 409);
  }
}
