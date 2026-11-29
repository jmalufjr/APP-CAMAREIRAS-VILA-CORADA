/**
 * Opções da prévia e da emissão da nota de consumo que vêm do navegador, além da conta:
 *  - source "manual": a nota é de um consumo lançado à mão na reserva (accountId é a cobrança);
 *  - paymentMethod: forma de pagamento escolhida na confirmação, quando a conta não tem forma registrada;
 *  - manualItems: produtos informados para o consumo lançado à mão (da lista real do frigobar e do bar).
 * Só confere o FORMATO. Quem confere o conteúdo (produto existe, soma fecha, forma aceita) é o serviço.
 * Sem banco, sem rede e sem "server-only": serve às rotas, às telas e aos testes.
 */
import { NFCE_PAYMENT_BY_METHOD, type NfcePaymentMethod } from "./nfce/payments";
import type { NfceManualItemInput, NfcePaymentOption } from "./notes-contract";

export type NfceIssueOptions = { source?: "account" | "manual"; paymentMethod?: string | null; manualItems?: NfceManualItemInput[] | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Tamanho máximo do corpo do pedido quando ele leva produtos informados. */
export const NFCE_ISSUE_BODY_MAX_LENGTH = 40000;
export const NFCE_MANUAL_ITEMS_MAX = 200;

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
  if (body.manualItems !== undefined && body.manualItems !== null) {
    if (options.source !== "manual" || !Array.isArray(body.manualItems) || !body.manualItems.length || body.manualItems.length > NFCE_MANUAL_ITEMS_MAX) return null;
    const items: NfceManualItemInput[] = [];
    for (const raw of body.manualItems) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
      const item = raw as Record<string, unknown>;
      if ((item.category !== "minibar" && item.category !== "pool_bar") || typeof item.productId !== "string" || !UUID.test(item.productId)
        || !Number.isSafeInteger(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > 100000
        || !Number.isSafeInteger(item.unitPriceCents) || Number(item.unitPriceCents) < 1 || Number(item.unitPriceCents) > 100_000_000) return null;
      items.push({ category: item.category, productId: item.productId.toLowerCase(), quantity: Number(item.quantity), unitPriceCents: Number(item.unitPriceCents) });
    }
    options.manualItems = items;
  }
  return options;
}

/** Soma dos produtos informados (quantidade x preço), em centavos. */
export function manualItemsTotalCents(items: readonly Pick<NfceManualItemInput, "quantity" | "unitPriceCents">[]): number {
  return items.reduce((sum, item) => sum + item.quantity * item.unitPriceCents, 0);
}
