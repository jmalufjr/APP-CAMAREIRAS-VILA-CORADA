import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { batchOptions } from "@/gestao/lib/finance/ota-batches.server";
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function GET(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return reply({ error: "Não autorizado." }, 401);
  try {
    if (request.nextUrl.searchParams.has("amount")) return reply({ error: "Esta consulta não está disponível." }, 404);
    const reference = request.nextUrl.searchParams.get("reference") ?? undefined;
    if (reference && !/^[\w-]{1,120}$/.test(reference)) return reply({ error: "Reserva inválida." }, 400);
    return reply({ options: await batchOptions(reference) });
  } catch { return reply({ error: "Opções indisponíveis. Nenhuma reserva ou entrada foi alterada." }, 503); }
}
