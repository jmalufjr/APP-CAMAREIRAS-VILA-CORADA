import type { NextRequest } from "next/server";
import { parseNfceIssueOptions } from "@/gestao/lib/integrations/fiscal/nfce-issue-options";
import { previewNfce } from "@/gestao/lib/integrations/fiscal/nfce-issuance.server";
import { fiscalAdmin, fiscalBody, fiscalFailure, fiscalOk, nfceFailure } from "@/gestao/lib/integrations/fiscal/nfce-route.server";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Prévia da nota de consumo de uma conta: itens, valores e bloqueios. Só lê; não reserva número nem envia nada. */
export async function POST(request: NextRequest) {
  const access = await fiscalAdmin(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await fiscalBody(request);
  // source "manual" = consumo lançado à mão; paymentMethod = a forma escolhida na confirmação (conta sem forma registrada).
  const options = body ? parseNfceIssueOptions(body) : null;
  if (!body || typeof body.accountId !== "string" || !options) return fiscalFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  try {
    return fiscalOk({ preview: await previewNfce(body.accountId, options) });
  } catch (error) {
    return nfceFailure(error);
  }
}
