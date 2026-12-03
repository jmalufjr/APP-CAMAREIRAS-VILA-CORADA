import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import type { SessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { CLIENTS_PENDING_MESSAGE, CLIENTS_UNAVAILABLE_MESSAGE } from "./clients";

/** Respostas das rotas /gestao/api/clientes: sempre { ok, ... }, sem cache, frase pronta para a tela. */
export const clientsJson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export const clientsFailure = (code: string, message: string, status: number) => clientsJson({ ok: false, code, message }, status);
/** O banco ainda sem o 07 (state "missing") ou fora do ar ("unavailable"). */
export const clientsUnavailable = (state: "missing" | "unavailable") => state === "missing"
  ? clientsFailure("CLIENTS_PENDING", CLIENTS_PENDING_MESSAGE, 503)
  : clientsFailure("CLIENTS_UNAVAILABLE", CLIENTS_UNAVAILABLE_MESSAGE, 503);

/**
 * Quem pode: sessão da área com acesso a Reservas ou a Notas fiscais (ver app-access). Escrita: além disso, pedido
 * vindo da própria área (origin) e acesso que não seja só de leitura.
 */
export function clientsAccess(request: NextRequest, options: { write: boolean }): { identity: SessionIdentity } | { denied: NextResponse } {
  const identity = requestSessionIdentity(request);
  if (!identity || !requestHasDirectorSession(request)) return { denied: clientsFailure("UNAUTHENTICATED", "Sua sessão terminou. Entre de novo para continuar.", 401) };
  if (options.write && (identity.readOnly || request.headers.get("origin") !== request.nextUrl.origin))
    return { denied: clientsFailure("FORBIDDEN", "Seu acesso não permite alterar o cadastro de clientes.", 403) };
  return { identity };
}

/** Corpo JSON pequeno em formato de objeto; qualquer outra coisa vira null. */
export async function clientsBody(request: NextRequest, maxLength = 4000): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text();
    if (!text || text.length > maxLength) return null;
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}
