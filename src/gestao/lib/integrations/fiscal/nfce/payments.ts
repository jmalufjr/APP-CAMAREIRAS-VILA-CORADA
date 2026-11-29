import type { NfcePaymentInput } from "./types";

/**
 * Forma de pagamento da conta (public.room_bills.payment_method) -> tPag da NF-e 4.00.
 * Mapa único do sistema (o serviço de emissão usa este mesmo): pix 17, crédito 03, débito 04, dinheiro 01,
 * boleto 15, transferência 18 (na tabela da NF-e, 16 é "Depósito bancário" e 18 é "Transferência bancária").
 *
 * Cartão e PIX levam o grupo <card> com tpIntegra=2 (pagamento NÃO integrado ao sistema: a maquininha e o
 * PIX não conversam com este sistema), que dispensa CNPJ da credenciadora, bandeira e autorização. A regra
 * da NT 2020.006 (rejeição 391) cobra o grupo para 03, 04 e 17; mandar o grupo com tpIntegra=2 é aceito em
 * qualquer UF, não mandar pode ser rejeitado. Por isso o PIX segue a mesma regra do cartão.
 */
export type NfcePaymentMethod = "pix" | "cartao_credito" | "cartao_debito" | "dinheiro" | "boleto" | "transferencia_bancaria";

export const NFCE_PAYMENT_BY_METHOD: Record<NfcePaymentMethod, { tPag: string; label: string; tpIntegra?: "2" }> = {
  pix: { tPag: "17", label: "PIX", tpIntegra: "2" },
  cartao_credito: { tPag: "03", label: "Cartão de crédito", tpIntegra: "2" },
  cartao_debito: { tPag: "04", label: "Cartão de débito", tpIntegra: "2" },
  dinheiro: { tPag: "01", label: "Dinheiro" },
  boleto: { tPag: "15", label: "Boleto bancário" },
  transferencia_bancaria: { tPag: "18", label: "Transferência bancária" },
};

/** null quando a forma de pagamento não tem tPag definido: quem chama bloqueia a nota. */
export function nfcePaymentForMethod(method: string | null | undefined): { tPag: string; label: string; tpIntegra?: "2" } | null {
  return method && Object.prototype.hasOwnProperty.call(NFCE_PAYMENT_BY_METHOD, method) ? NFCE_PAYMENT_BY_METHOD[method as NfcePaymentMethod] : null;
}

/** Pagamento único da conta, pronto para NfceBuildInput.payments. */
export function nfcePaymentInput(method: string | null | undefined, amountCents: number): NfcePaymentInput | null {
  const mapped = nfcePaymentForMethod(method);
  return mapped ? { tPag: mapped.tPag, amountCents, ...(mapped.tpIntegra ? { tpIntegra: mapped.tpIntegra } : {}) } : null;
}

/** Formas que exigem o grupo <card>. 20 é o PIX estático do leiaute mais novo (NT 2023.004). */
export const NFCE_CARD_GROUP_TPAG: ReadonlySet<string> = new Set(["03", "04", "17", "20"]);

/** tPag aceitos por este emissor. 90 (sem pagamento) e 99 (outros, que exige xPag) ficam de fora. */
export const NFCE_SUPPORTED_TPAG: ReadonlySet<string> = new Set(["01", "02", "03", "04", "05", "10", "11", "12", "13", "15", "16", "17", "18", "19", "20"]);

const TPAG_LABELS: Record<string, string> = {
  "01": "Dinheiro", "02": "Cheque", "03": "Cartão de crédito", "04": "Cartão de débito", "05": "Crédito da loja",
  "10": "Vale-alimentação", "11": "Vale-refeição", "12": "Vale-presente", "13": "Vale-combustível",
  "15": "Boleto bancário", "16": "Depósito bancário", "17": "PIX", "18": "Transferência bancária",
  "19": "Programa de fidelidade", "20": "PIX", "90": "Sem pagamento", "99": "Outros",
};

/** Nome impresso no DANFE para cada tPag. */
export function nfcePaymentLabel(tPag: string): string {
  return TPAG_LABELS[tPag] ?? `Forma ${tPag}`;
}
