import type { NextRequest } from "next/server";
import { issueNfce } from "@/gestao/lib/integrations/fiscal/nfce-issuance.server";
import { fiscalAdmin, fiscalBody, fiscalFailure, fiscalOk, nfceFailure } from "@/gestao/lib/integrations/fiscal/nfce-route.server";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Emite a nota de consumo de uma conta. Exige administrador logado, pedido vindo da própria área e a chave de
 * emissão ligada no servidor. requestId é o identificador do clique: repetir o mesmo pedido nunca gera duas notas.
 * accountVersion e itemsHash (opcionais) são o que a pessoa viu na conferência; se a conta mudou, nada é enviado.
 */
export async function POST(request: NextRequest) {
  const access = await fiscalAdmin(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await fiscalBody(request);
  const invalid = () => fiscalFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  if (!body || typeof body.accountId !== "string" || typeof body.requestId !== "string") return invalid();
  if (body.consumerCpf !== undefined && body.consumerCpf !== null && typeof body.consumerCpf !== "string") return invalid();
  if (body.accountVersion !== undefined && typeof body.accountVersion !== "number") return invalid();
  if (body.itemsHash !== undefined && typeof body.itemsHash !== "string") return invalid();
  try {
    const result = await issueNfce({
      accountId: body.accountId, requestId: body.requestId, consumerCpf: body.consumerCpf ?? null, actor: access.identity.username,
      ...(body.accountVersion !== undefined ? { expectedAccountVersion: body.accountVersion } : {}),
      ...(body.itemsHash !== undefined ? { expectedItemsHash: body.itemsHash } : {}),
    });
    if (result.outcome === "issued") return fiscalOk(result);
    // Recusada, sem confirmação ou ainda em envio: a nota existe, mas não está emitida. A tela mostra a frase e a situação.
    const code = result.outcome === "rejected" ? "NFCE_REJECTED" : result.outcome === "processing" ? "IN_PROGRESS" : "NFCE_UNCERTAIN";
    return fiscalFailure(code, result.message, 409, { outcome: result.outcome, document: result.document });
  } catch (error) {
    return nfceFailure(error);
  }
}
