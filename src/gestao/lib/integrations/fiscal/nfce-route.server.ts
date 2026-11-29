import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import type { SessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { canStartFiscalSync } from "./fiscal-auth.server";
import { NfceError, nfceErrorMessage, type NfceErrorCode } from "./nfce-errors";

/**
 * Peças comuns das rotas fiscais novas (nota de consumo e vínculo de produtos): resposta JSON sempre no formato
 * { ok: true, ... } | { ok: false, code, message }, sem cache, e a mesma conferência de administrador da emissão
 * da nota de hospedagem.
 */
export const FISCAL_HEADERS = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } as const;

export function fiscalOk<T extends object>(body: T, status = 200) {
  return NextResponse.json({ ok: true, ...body }, { status, headers: FISCAL_HEADERS });
}
export function fiscalFailure(code: string, message: string, status: number, extra: object = {}) {
  return NextResponse.json({ ok: false, code, message, ...extra }, { status, headers: FISCAL_HEADERS });
}

/**
 * Só administrador logado com acesso à área fiscal. Em rota que grava ou transmite (write), o pedido também tem
 * de vir da própria área (mesma origem). Devolve a identidade ou a resposta de recusa pronta.
 */
export async function fiscalAdmin(request: NextRequest, options: { write: boolean }): Promise<{ identity: SessionIdentity } | { denied: NextResponse }> {
  const identity = requestSessionIdentity(request);
  if (!identity) return { denied: fiscalFailure("UNAUTHENTICATED", "Sua sessão terminou. Entre de novo para continuar.", 401) };
  if ((options.write && request.headers.get("origin") !== request.nextUrl.origin) || !await canStartFiscalSync(identity))
    return { denied: fiscalFailure("FORBIDDEN", "Você não tem permissão para esta ação.", 403) };
  return { identity };
}

/** Corpo JSON pequeno e em formato de objeto; qualquer outra coisa vira null. */
export async function fiscalBody(request: NextRequest, maxLength = 4000): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text();
    if (!text || text.length > maxLength) return null;
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

const STATUS: Partial<Record<NfceErrorCode, number>> = {
  INVALID_INPUT: 400, CONSUMER_INVALID: 400, CANCEL_REASON_INVALID: 400,
  ACCOUNT_NOT_FOUND: 404, NFCE_NOT_FOUND: 404, NOT_ISSUED: 404, DOCUMENT_UNAVAILABLE: 404,
  SOURCE_UNAVAILABLE: 503, FISCAL_UNAVAILABLE: 503, QUERY_UNAVAILABLE: 503,
};
/** Resposta de erro da nota de consumo: frase em português simples, bloqueios e a nota quando houver. Nunca texto cru. */
export function nfceFailure(error: unknown) {
  const { code, message } = nfceErrorMessage(error);
  const detail = error instanceof NfceError ? error.detail : {};
  return fiscalFailure(code, message, error instanceof NfceError ? STATUS[error.code] ?? 409 : 503,
    { ...(detail.blocks ? { blocks: detail.blocks } : {}), ...(detail.document ? { document: detail.document } : {}),
      // AMOUNT_CHANGED: o valor de agora (e o que identifica a prévia nova) para a tela confirmar de novo.
      ...(detail.confirmation ? { ...detail.confirmation } : {}) });
}
