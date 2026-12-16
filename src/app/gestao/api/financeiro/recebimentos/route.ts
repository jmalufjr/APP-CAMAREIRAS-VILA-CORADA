import { NextRequest, NextResponse } from "next/server";
import { parseNewFinancialReceiptInput } from "@/gestao/lib/finance/financial-receipts";
import { createFinancialReceipt } from "@/gestao/lib/finance/financial-receipts.server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";

const noStore = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return noStore({ error: "Não autorizado." }, 401);
  const input = parseNewFinancialReceiptInput(await request.json().catch(() => null));
  if (!input) return noStore({ error: "Revise data, valor, método, conta financeira e observação (até 200 caracteres)." }, 400);
  try { return noStore({ receiptId: await createFinancialReceipt(input, requestSessionIdentity(request)!.username) }, 201); }
  catch (error) {
    const code = error instanceof Error ? error.message : "";
    const messages: Record<string, string> = {
      IDEMPOTENCY_CONFLICT: "Esta entrada já foi registrada. Feche a janela e atualize a lista antes de editar.",
      FINANCIAL_ACCOUNT_REQUIRED: "Cadastre e selecione uma conta ativa antes de registrar a entrada.",
      FINANCIAL_ACCOUNT_METHOD_MISMATCH: "Pix e transferência exigem conta bancária. Conta da Érika fica na conta Outros: atualize a página e tente de novo.",
      RECEIPT_BEFORE_OPENING_DATE: "A data do recebimento é anterior à abertura da conta.",
    };
    return noStore({ error: messages[code] ?? "Não foi possível confirmar o registro. Tente novamente nesta janela para evitar duplicidade." }, 503);
  }
}
