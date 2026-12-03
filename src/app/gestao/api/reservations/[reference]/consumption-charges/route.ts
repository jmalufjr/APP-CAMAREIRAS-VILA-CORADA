import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { distributionErrorMessage, parseManualConsumptionInput } from "@/gestao/lib/finance/receipt-distributions";
import { consumptionCatalog, saveManualConsumption } from "@/gestao/lib/finance/receipt-distributions.server";
const response = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** Cardápio para escolher os produtos do consumo: só os ativos, com preço. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  if (!requestHasDirectorSession(request)) return response({ error: "Não autorizado." }, 401);
  const { reference } = await params;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference)) return response({ error: "Reserva inválida." }, 400);
  try {
    const products = (await consumptionCatalog()).filter(product => product.active && product.priceCents > 0)
      .map(({ category, productId, name, priceCents, group }) => ({ category, productId, name, priceCents, group: group ?? null }));
    return response({ products });
  } catch { return response({ error: "Não foi possível ler o cardápio do aplicativo de consumo agora. Tente de novo em instantes." }, 503); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  if (!requestHasDirectorSession(request)) return response({ error: "Não autorizado." }, 401);
  const { reference } = await params;
  const input = parseManualConsumptionInput(await request.json().catch(() => null));
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference) || !input) return response({ error: "Revise o pedido: produtos, quantidades e competência. Se a tela ficou aberta muito tempo, atualize a página." }, 400);
  try { return response({ chargeId: await saveManualConsumption(reference, input, requestSessionIdentity(request)!.username) }); }
  catch (error) { return response({ error: distributionErrorMessage(error instanceof Error ? error.message : "") }, 409); }
}
