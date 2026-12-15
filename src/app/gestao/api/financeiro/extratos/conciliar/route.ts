import { NextRequest } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { matchBankGroup } from "@/gestao/lib/finance/bank-statements.server";
import { MATCH_MAX_ENTRIES, MATCH_MAX_RECEIPTS, MATCH_MAX_REFUNDS, matchShape } from "@/gestao/lib/finance/bank-entry-situation";
import { isUuid } from "@/gestao/lib/finance/reservation-receivables";
import { actionFailure, json } from "../respostas";

const uuidList = (value: unknown, max: number): value is string[] =>
  Array.isArray(value) && value.length >= 1 && value.length <= max && value.every(isUuid) && new Set(value).size === value.length;

/** Concilia um grupo: vários créditos do banco com uma entrada do sistema, ou um crédito com várias entradas. refundIds = devoluções a descontar. */
export async function POST(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return json({ error: "Não autorizado." }, 401);
  const identity = requestSessionIdentity(request);
  if (!identity || identity.readOnly) return json({ error: "Este acesso é somente leitura." }, 403);
  const body = await request.json().catch(() => null);
  const accountId = body?.accountId, entryIds = body?.entryIds, receiptIds = body?.receiptIds, allowDifference = body?.allowDifference, refundIds = body?.refundIds ?? [];
  if (!isUuid(accountId) || !uuidList(entryIds, MATCH_MAX_ENTRIES) || !uuidList(receiptIds, MATCH_MAX_RECEIPTS)
    || !Array.isArray(refundIds) || (refundIds.length > 0 && !uuidList(refundIds, MATCH_MAX_REFUNDS))
    || (allowDifference !== undefined && typeof allowDifference !== "boolean"))
    return json({ error: "Seleção inválida." }, 400);
  if (matchShape(entryIds.length, receiptIds.length) !== "ok")
    return json({ error: "Com mais de uma entrada do banco marcada, escolha uma entrada do sistema só; com mais de uma entrada do sistema, uma entrada do banco só." }, 400);
  try {
    const { differenceCents } = await matchBankGroup({ accountId, entryIds, receiptIds, ...(refundIds.length ? { refundIds } : {}), allowDifference: allowDifference === true, actor: identity.username });
    return json({ ok: true, differenceCents });
  } catch (caught) {
    return actionFailure(caught, "Não foi possível conciliar. Nada foi gravado; confira os dados e tente novamente.");
  }
}
