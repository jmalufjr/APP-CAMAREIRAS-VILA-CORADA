import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { changeBankMatch } from "@/gestao/lib/finance/bank-statements.server";
import { isUuid } from "@/gestao/lib/finance/reservation-receivables";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const errors: Record<string, string> = {
  BANK_MATCH_AMOUNT_MISMATCH: "A soma das entradas selecionadas não é igual ao crédito do banco.",
  BANK_RECEIPT_UNAVAILABLE: "Uma entrada já está vinculada a outro movimento ou foi cancelada. Atualize a página.",
  BANK_ENTRY_UNAVAILABLE: "O movimento bancário não está disponível neste estado. Atualize a página.",
  BANK_RECEIPT_CHANGED: "A situação da entrada mudou. Atualize antes de desfazer.",
  BANK_ACCOUNT_UNAVAILABLE: "Conta bancária indisponível.",
};
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requestHasDirectorSession(request)) return json({ error: "Não autorizado." }, 401);
  const identity = requestSessionIdentity(request);
  if (!identity || identity.readOnly) return json({ error: "Este acesso é somente leitura." }, 403);
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const accountId = body?.accountId;
  const action = body?.action;
  const receiptIds = body?.receiptIds;
  if (!isUuid(id) || !isUuid(accountId) || !["match", "unmatch"].includes(action)
    || (action === "match" && (!Array.isArray(receiptIds) || receiptIds.length < 1 || receiptIds.length > 50 || !receiptIds.every(isUuid) || new Set(receiptIds).size !== receiptIds.length)))
    return json({ error: "Seleção inválida." }, 400);
  try {
    await changeBankMatch(accountId, id, action === "match" ? receiptIds : null, identity.username);
    return json({ ok: true });
  } catch (caught) {
    const code = caught instanceof Error ? caught.message : "";
    return json({ error: errors[code] ?? "Não foi possível alterar a conciliação. Confira os dados e tente novamente." }, 409);
  }
}
