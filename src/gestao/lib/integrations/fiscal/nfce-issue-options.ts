/**
 * Opções da prévia e da emissão da nota de consumo que vêm do navegador, além da conta:
 *  - source "manual": a nota é de um consumo lançado à mão na reserva (accountId é a cobrança);
 *  - paymentMethod: forma de pagamento escolhida na confirmação, quando a conta não tem forma registrada.
 * Produto digitado na hora de emitir NÃO é aceito (manualItems): a nota sai só com o que está registrado.
 * Só confere o FORMATO. Quem confere o conteúdo (forma aceita, conta sem forma registrada) é o serviço.
 * Sem banco, sem rede e sem "server-only": serve às rotas, às telas e aos testes.
 */
import { NFCE_PAYMENT_BY_METHOD, type NfcePaymentMethod } from "./nfce/payments";
import type { NfcePaymentOption } from "./notes-contract";

export type NfceIssueOptions = { source?: "account" | "manual"; paymentMethod?: string | null };

/** As formas de pagamento que a confirmação da emissão oferece, na ordem da tela. */
export const NFCE_PAYMENT_CHOICES: readonly NfcePaymentOption[] = (["pix", "cartao_credito", "cartao_debito", "dinheiro", "transferencia_bancaria", "boleto"] as const satisfies readonly NfcePaymentMethod[])
  .map(method => ({ method, label: NFCE_PAYMENT_BY_METHOD[method].label }));

export function isNfcePaymentChoice(value: unknown): value is NfcePaymentMethod {
  return typeof value === "string" && NFCE_PAYMENT_CHOICES.some(option => option.method === value);
}

/** null = pedido fora do formato. Campos ausentes ficam ausentes (a conta do aplicativo é o padrão). */
export function parseNfceIssueOptions(body: Record<string, unknown>): NfceIssueOptions | null {
  const options: NfceIssueOptions = {};
  if (body.source !== undefined) {
    if (body.source !== "account" && body.source !== "manual") return null;
    options.source = body.source;
  }
  if (body.paymentMethod !== undefined && body.paymentMethod !== null) {
    if (!isNfcePaymentChoice(body.paymentMethod)) return null;
    options.paymentMethod = body.paymentMethod;
  }
  if (body.manualItems !== undefined) return null;
  return options;
}
