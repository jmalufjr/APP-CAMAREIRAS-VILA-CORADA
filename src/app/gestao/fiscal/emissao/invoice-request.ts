import type { Recipient } from "@/gestao/lib/integrations/fiscal/invoice";

/**
 * Pedido e resposta da rota da nota de hospedagem (POST /gestao/api/fiscal/issuance), para a tela de preparação.
 * Regra da confirmação: ao autorizar, a tela manda o valor que a pessoa viu (expectedAmountCents). Se o servidor
 * recalcular e der outro valor, ele NÃO emite e responde "o valor mudou"; a tela então mostra o valor novo e
 * pede a confirmação de novo. Sem valor conhecido na tela não se monta pedido de autorização.
 */
export type InvoiceAction = "prepare" | "authorize" | "check";

export type InvoiceRequestInput = {
  action: InvoiceAction; invoiceId?: string; reference: string; revision: number; recipient: Recipient;
  authorized: boolean; notIssuedElsewhere: boolean;
  /** Valor da nota mostrado na tela, em centavos. */
  amountCents: number | null;
};

export function invoiceRequestBody(input: InvoiceRequestInput): Record<string, unknown> | null {
  const base = { action: input.action, invoiceId: input.invoiceId, reference: input.reference, revision: input.revision,
    recipient: input.recipient, authorized: input.authorized, notIssuedElsewhere: input.notIssuedElsewhere };
  if (input.action !== "authorize") return base;
  if (typeof input.amountCents !== "number" || !Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) return null;
  return { ...base, expectedAmountCents: input.amountCents };
}

export type InvoiceFailure = {
  message: string;
  /** true = o servidor recusou porque o valor da nota mudou; nada foi emitido e é preciso confirmar de novo. */
  amountChanged: boolean;
  /** Valor novo informado pelo servidor, quando veio. */
  amountCents: number | null;
};

const FALLBACK = "Não foi possível concluir. Atualize a página e confira a situação da nota antes de tentar de novo.";

/** Lê uma resposta de erro da rota. Aceita o formato novo ({code, message}) e o antigo ({error}). */
export function invoiceFailure(body: unknown): InvoiceFailure {
  const data = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const phrase = (value: unknown) => typeof value === "string" && value.trim() && value.length <= 400 ? value.trim() : null;
  const amountChanged = data.code === "AMOUNT_CHANGED";
  const amountCents = amountChanged && typeof data.amountCents === "number" && Number.isSafeInteger(data.amountCents) && data.amountCents >= 0 ? data.amountCents : null;
  return {
    message: phrase(data.message) ?? phrase(data.error) ?? (amountChanged ? "O valor da nota mudou. Confira o valor novo e confirme de novo." : FALLBACK),
    amountChanged, amountCents,
  };
}
