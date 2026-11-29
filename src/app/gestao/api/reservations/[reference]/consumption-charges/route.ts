import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { distributionErrorMessage, parseManualConsumptionInput } from "@/gestao/lib/finance/receipt-distributions";
import { manualConsumptionItemsStored, saveManualConsumption } from "@/gestao/lib/finance/receipt-distributions.server";
const response = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** O lançamento foi gravado, mas os produtos ainda não ficam guardados nele: a frase diz o caminho que existe hoje. */
const MANUAL_ITEMS_NOT_STORED_NOTICE = "O consumo foi gravado. Os produtos ainda não ficam guardados no lançamento: "
  + "informe os produtos ao emitir a nota de consumo, em Notas fiscais (ação “Informar produtos”).";

/**
 * Lança (ou corrige, ou cancela) um consumo à mão na reserva. O pedido aceita os PRODUTOS do consumo (items: produto
 * da lista do frigobar e do bar, quantidade e preço; o valor do lançamento tem de ser a soma). Quando eles vêm, a
 * resposta diz se ficaram gravados (itemsStored) e, se não ficaram, a frase com o caminho (notice).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  if (!requestHasDirectorSession(request)) return response({ error: "Não autorizado." }, 401);
  const { reference } = await params;
  const input = parseManualConsumptionInput(await request.json().catch(() => null));
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference) || !input) return response({ error: "Revise a descrição, o valor, os produtos e a competência do consumo." }, 400);
  try {
    const chargeId = await saveManualConsumption(reference, input, requestSessionIdentity(request)!.username);
    if (!input.items?.length) return response({ chargeId });
    const itemsStored = await manualConsumptionItemsStored(chargeId) === true;
    return response({ chargeId, itemsStored, ...(itemsStored ? {} : { notice: MANUAL_ITEMS_NOT_STORED_NOTICE }) });
  }
  catch (error) { return response({ error: distributionErrorMessage(error instanceof Error ? error.message : "") }, 409); }
}
