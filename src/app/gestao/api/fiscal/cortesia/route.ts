import { NextRequest, NextResponse } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { LODGING_WAIVER_MESSAGES, isLodgingWaiverErrorCode } from "@/gestao/lib/integrations/fiscal/lodging-waiver";
import { LodgingWaiverError, markLodgingWaiver, removeLodgingWaiver } from "@/gestao/lib/integrations/fiscal/lodging-waiver.server";

export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
/** Falha sempre em { ok:false, code, message }; "error" repete a frase para as telas que já liam esse campo. */
const failure = (code: string, message: string, status: number) =>
  NextResponse.json({ ok: false, code, message, error: message }, { status, headers });
const FALLBACK = "Não foi possível concluir. Atualize a página e confira a situação da reserva antes de tentar de novo.";

/**
 * Cortesia 100% sem nota de hospedagem. POST { action: "mark", reference, note? } marca; POST { action: "remove",
 * reference } desfaz. Só administrador da área fiscal (o mesmo acesso de emitir) e só da própria origem.
 * O servidor confere de novo: valor da nota exatamente R$ 0,00 agora e nenhuma nota de hospedagem viva.
 */
export async function POST(request: NextRequest) {
  const identity = requestSessionIdentity(request);
  if (request.headers.get("origin") !== request.nextUrl.origin || !await canStartFiscalSync(identity))
    return failure("FORBIDDEN", "Você não tem permissão para marcar cortesia.", 403);
  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 4000) return failure("INVALID_INPUT", "Formulário inválido.", 400);
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return failure("INVALID_INPUT", "Formulário inválido.", 400);
    body = parsed as Record<string, unknown>;
  } catch {
    return failure("INVALID_INPUT", "Formulário inválido.", 400);
  }
  if (typeof body.reference !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(body.reference) || (body.action !== "mark" && body.action !== "remove"))
    return failure("INVALID_INPUT", "Formulário inválido.", 400);
  try {
    if (body.action === "mark") {
      const waiver = await markLodgingWaiver(body.reference, identity!.username, body.note);
      return NextResponse.json({ ok: true, waiver }, { headers });
    }
    await removeLodgingWaiver(body.reference, identity!.username);
    return NextResponse.json({ ok: true, waiver: null }, { headers });
  } catch (error) {
    const code = error instanceof LodgingWaiverError ? error.code : "";
    if (code && isLodgingWaiverErrorCode(code)) {
      const status = code === "RESERVATION_NOT_FOUND" ? 404 : code === "WAIVER_NOTE_INVALID" ? 400
        : code === "WAIVER_UNAVAILABLE" || code === "WAIVER_AMOUNT_UNKNOWN" || code === "WAIVER_NOT_INSTALLED" ? 503 : 409;
      return failure(code, LODGING_WAIVER_MESSAGES[code], status);
    }
    return failure("WAIVER_FAILED", FALLBACK, 500);
  }
}
