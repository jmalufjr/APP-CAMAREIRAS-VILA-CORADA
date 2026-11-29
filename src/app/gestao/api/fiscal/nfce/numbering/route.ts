import type { NextRequest } from "next/server";
import { reviewNfceNumber } from "@/gestao/lib/integrations/fiscal/nfce-issuance.server";
import { fiscalAdmin, fiscalBody, fiscalFailure, fiscalOk, nfceFailure } from "@/gestao/lib/integrations/fiscal/nfce-route.server";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Decisão de pessoa sobre o número de nota de consumo que parou a série (recusado 3 vezes pela SEFAZ depois de
 * enviado): { number, decision: "retry" | "retire" }. "retry" libera mais 3 tentativas com o mesmo número; "retire"
 * pula o número, que fica sem nota. Exige administrador logado e pedido vindo da própria área. Não fala com a SEFAZ
 * e não emite nada; o banco confere de novo se o número está mesmo aguardando decisão.
 */
export async function POST(request: NextRequest) {
  const access = await fiscalAdmin(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await fiscalBody(request);
  if (!body || typeof body.number !== "number" || (body.decision !== "retry" && body.decision !== "retire"))
    return fiscalFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  try {
    return fiscalOk(await reviewNfceNumber({ number: body.number, decision: body.decision, actor: access.identity.username }));
  } catch (error) {
    return nfceFailure(error);
  }
}
