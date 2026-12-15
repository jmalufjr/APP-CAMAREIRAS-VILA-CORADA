import { NextRequest } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { categorizeBankEntries } from "@/gestao/lib/finance/bank-statements.server";
import { CATEGORY_CODE_PATTERN, CATEGORY_NOTE_MAX, CLASSIFY_MAX_ENTRIES, RESERVATION_REFERENCE_PATTERN } from "@/gestao/lib/finance/bank-entry-situation";
import { isUuid } from "@/gestao/lib/finance/reservation-receivables";
import { actionErrors, actionFailure, json } from "../respostas";

/** Texto opcional: ausente, null ou só espaços = sem valor. undefined = inválido. */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  return value.trim() || null;
}

/**
 * Define a categoria de um ou vários movimentos não conciliados (categoryCode null tira a classificação).
 * Cada movimento é gravado separado: a resposta diz quantos deram certo (doneIds), quais foram recusados (failed) e
 * se o lote parou no meio (interrupted). Com algo gravado a resposta é sempre 200, para a tela mostrar o estado real.
 */
export async function POST(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return json({ error: "Não autorizado." }, 401);
  const identity = requestSessionIdentity(request);
  if (!identity || identity.readOnly) return json({ error: "Este acesso é somente leitura." }, 403);
  const body = await request.json().catch(() => null);
  const accountId = body?.accountId, entryIds = body?.entryIds, categoryCode = body?.categoryCode;
  const note = optionalText(body?.note), reservationReference = optionalText(body?.reservationReference);
  if (!isUuid(accountId) || !Array.isArray(entryIds) || entryIds.length < 1 || entryIds.length > CLASSIFY_MAX_ENTRIES
    || !entryIds.every(isUuid) || new Set(entryIds).size !== entryIds.length
    || (categoryCode !== null && (typeof categoryCode !== "string" || !CATEGORY_CODE_PATTERN.test(categoryCode))))
    return json({ error: "Seleção inválida." }, 400);
  if (note === undefined || (note !== null && note.length > CATEGORY_NOTE_MAX))
    return json({ error: `A observação pode ter até ${CATEGORY_NOTE_MAX} caracteres.` }, 400);
  if (reservationReference === undefined || (reservationReference !== null && !RESERVATION_REFERENCE_PATTERN.test(reservationReference)))
    return json({ error: "Código da reserva inválido: use letras sem acento, números, espaço, vírgula, ponto, barra ou hífen (até 80)." }, 400);
  if (categoryCode === null && (note !== null || reservationReference !== null))
    return json({ error: "Para tirar a classificação, não informe observação nem reserva." }, 400);
  try {
    const result = await categorizeBankEntries({ accountId, entryIds, categoryCode, note, reservationReference, actor: identity.username });
    const failed = result.failed.map(item => ({ id: item.id, code: item.code, error: actionErrors[item.code] ?? "Não foi possível classificar este movimento." }));
    if (result.done === 0) return json({ error: failed[0]?.error ?? "Não foi possível classificar.", code: failed[0]?.code ?? "BANK_FAILED", done: 0, total: result.total, failed }, 409);
    return json({ ok: failed.length === 0 && !result.interrupted, done: result.done, total: result.total, doneIds: result.doneIds, failed,
      interrupted: result.interrupted !== null,
      ...(result.interrupted ? { error: actionErrors[result.interrupted] ?? "A gravação parou no meio por uma falha de comunicação." } : {}) });
  } catch (caught) {
    return actionFailure(caught, "Não foi possível classificar. Atualize a página para ver o que já foi gravado.");
  }
}
