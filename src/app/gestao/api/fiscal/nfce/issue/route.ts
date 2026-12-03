import type { NextRequest } from "next/server";
import { parseNfceIssueOptions } from "@/gestao/lib/integrations/fiscal/nfce-issue-options";
import { issueNfce } from "@/gestao/lib/integrations/fiscal/nfce-issuance.server";
import { fiscalAdmin, fiscalBody, fiscalFailure, fiscalOk, nfceFailure } from "@/gestao/lib/integrations/fiscal/nfce-route.server";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Emite a nota de consumo de uma conta. Exige administrador logado, pedido vindo da própria área e a chave de
 * emissão ligada no servidor. requestId é o identificador do clique: repetir o mesmo pedido nunca gera duas notas.
 * expectedAmountCents e expectedItemsHash são o valor e a impressão digital da prévia que a pessoa confirmou
 * (obrigatórios; itemsHash e accountVersion continuam aceitos). Se o valor de agora for outro, ou se eles não
 * vierem, nada é enviado e a resposta é 409 { ok:false, code:"AMOUNT_CHANGED", message, amountCents, itemsHash,
 * accountVersion }, para a tela pedir a confirmação com o valor novo.
 * Cliente na nota (tudo opcional): consumerDocument = CPF (11 números) ou CNPJ (14 números), com ou sem máscara, e
 * consumerName = nome do cliente, que só vale junto com o documento (na nota cabem 60 letras: o que passar disso é
 * cortado). consumerCpf (só CPF) continua aceito.
 * Documento ou nome que não servem: 400 { ok:false, code:"CONSUMER_INVALID", message } e nada é enviado.
 */
export async function POST(request: NextRequest) {
  const access = await fiscalAdmin(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await fiscalBody(request);
  const invalid = () => fiscalFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  if (!body || typeof body.accountId !== "string" || typeof body.requestId !== "string") return invalid();
  // Consumo lançado à mão (source "manual") e forma de pagamento escolhida na confirmação.
  const issueOptions = parseNfceIssueOptions(body);
  if (!issueOptions) return invalid();
  for (const field of ["consumerCpf", "consumerDocument", "consumerName", "consumerEmail", "consumerPhone"] as const) {
    if (body[field] !== undefined && body[field] !== null && typeof body[field] !== "string") return invalid();
  }
  if (body.accountVersion !== undefined && typeof body.accountVersion !== "number") return invalid();
  if (body.foreignGuest !== undefined && typeof body.foreignGuest !== "boolean") return invalid();
  if (body.itemsHash !== undefined && typeof body.itemsHash !== "string") return invalid();
  if (body.expectedItemsHash !== undefined && typeof body.expectedItemsHash !== "string") return invalid();
  if (body.expectedAmountCents !== undefined && typeof body.expectedAmountCents !== "number") return invalid();
  const expectedItemsHash = (body.expectedItemsHash ?? body.itemsHash) as string | undefined;
  try {
    const result = await issueNfce({
      accountId: body.accountId, requestId: body.requestId, consumerCpf: (body.consumerCpf as string | null | undefined) ?? null, actor: access.identity.username,
      requireConfirmation: true, ...issueOptions, requireConsumer: true, foreignGuest: body.foreignGuest === true,
      ...(typeof body.consumerDocument === "string" ? { consumerDocument: body.consumerDocument } : {}),
      ...(typeof body.consumerName === "string" ? { consumerName: body.consumerName } : {}),
      ...(typeof body.consumerEmail === "string" ? { consumerEmail: body.consumerEmail } : {}),
      ...(typeof body.consumerPhone === "string" ? { consumerPhone: body.consumerPhone } : {}),
      ...(body.accountVersion !== undefined ? { expectedAccountVersion: body.accountVersion } : {}),
      ...(expectedItemsHash !== undefined ? { expectedItemsHash } : {}),
      ...(body.expectedAmountCents !== undefined ? { expectedAmountCents: body.expectedAmountCents } : {}),
    });
    if (result.outcome === "issued") return fiscalOk(result);
    // Recusada, sem confirmação ou ainda em envio: a nota existe, mas não está emitida. A tela mostra a frase e a situação.
    const code = result.outcome === "rejected" ? "NFCE_REJECTED" : result.outcome === "processing" ? "IN_PROGRESS" : "NFCE_UNCERTAIN";
    return fiscalFailure(code, result.message, 409, { outcome: result.outcome, document: result.document });
  } catch (error) {
    return nfceFailure(error);
  }
}
