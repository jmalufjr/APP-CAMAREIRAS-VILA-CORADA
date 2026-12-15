import { NextRequest } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { changeBankMatch } from "@/gestao/lib/finance/bank-statements.server";
import { MATCH_MAX_RECEIPTS } from "@/gestao/lib/finance/bank-entry-situation";
import { isUuid } from "@/gestao/lib/finance/reservation-receivables";
import { actionFailure, json } from "../../respostas";

/**
 * action "unmatch": desfaz a conciliação do crédito e de todo o grupo dele.
 * action "match": concilia este crédito com as entradas informadas, soma exata (para grupos e diferença, use /conciliar).
 */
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
    || (action === "match" && (!Array.isArray(receiptIds) || receiptIds.length < 1 || receiptIds.length > MATCH_MAX_RECEIPTS || !receiptIds.every(isUuid) || new Set(receiptIds).size !== receiptIds.length)))
    return json({ error: "Seleção inválida." }, 400);
  try {
    await changeBankMatch(accountId, id, action === "match" ? receiptIds : null, identity.username);
    return json({ ok: true });
  } catch (caught) {
    return actionFailure(caught, "Não foi possível alterar a conciliação. Confira os dados e tente novamente.");
  }
}
