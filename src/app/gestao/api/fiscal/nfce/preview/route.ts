import type { NextRequest } from "next/server";
import { nfceConsumerEcho, parseNfceConsumer } from "@/gestao/lib/integrations/fiscal/nfce-consumer";
import { parseNfceIssueOptions } from "@/gestao/lib/integrations/fiscal/nfce-issue-options";
import { previewNfce } from "@/gestao/lib/integrations/fiscal/nfce-issuance.server";
import { fiscalAdmin, fiscalBody, fiscalFailure, fiscalOk, nfceFailure } from "@/gestao/lib/integrations/fiscal/nfce-route.server";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Prévia da nota de consumo de uma conta: itens, valores e bloqueios. Só lê; não reserva número nem envia nada.
 * Aceita também o cliente que vai na nota (consumerDocument = CPF ou CNPJ, consumerName; consumerCpf continua
 * aceito), só para conferir antes da emissão: a resposta traz consumer = { kind, document, formatted, name }; sem
 * cliente informado o campo não vem (nota sem identificação). Documento ou nome que não servem: 400 { ok:false, code:"CONSUMER_INVALID", message }.
 * O cliente não muda a prévia (itens, valor e itemsHash são os mesmos com ou sem ele).
 */
export async function POST(request: NextRequest) {
  const access = await fiscalAdmin(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await fiscalBody(request);
  // source "manual" = consumo lançado à mão; paymentMethod = a forma escolhida na confirmação (conta sem forma registrada).
  const options = body ? parseNfceIssueOptions(body) : null;
  if (!body || typeof body.accountId !== "string" || !options) return fiscalFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  try {
    const consumer = nfceConsumerEcho(parseNfceConsumer({ consumerDocument: body.consumerDocument, consumerCpf: body.consumerCpf, consumerName: body.consumerName }));
    const preview = await previewNfce(body.accountId, options);
    // Sem cliente informado, a resposta é a de sempre.
    return fiscalOk(consumer ? { preview, consumer } : { preview });
  } catch (error) {
    return nfceFailure(error);
  }
}
