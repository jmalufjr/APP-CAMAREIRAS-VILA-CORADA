/**
 * Situação de um movimento do extrato na conciliação. "internal" = crédito que não é recebimento de hóspede:
 * resgate de aplicação (BB Rende Fácil), Pix enviado que voltou, Pix rejeitado e estorno de débito. Esses nunca
 * casam com uma entrada do sistema e ficam fora de "Entradas a conciliar".
 */
export const INTERNAL_CREDIT_PREFIXES = ["BB Rende F", "Pix-Envio devolvido", "Pix - Rejeitado", "Estorno de D"] as const;
export type BankFilter = "credits" | "internal" | "matched" | "debits" | "all";
export const BANK_FILTERS: readonly BankFilter[] = ["credits", "internal", "matched", "debits", "all"];
export const BANK_FILTER_LABELS: Record<BankFilter, string> = {
  credits: "Entradas a conciliar", internal: "Não é recebimento", matched: "Conciliadas", debits: "Saídas", all: "Todos",
};
export function isInternalCredit(description: string): boolean {
  return INTERNAL_CREDIT_PREFIXES.some(prefix => description.startsWith(prefix));
}
export type BankSituation = "matched" | "credit" | "internal" | "debit";
export function bankSituation(entry: { amountCents: number; description: string; matchedAt: string | null }): BankSituation {
  if (entry.matchedAt) return "matched";
  if (entry.amountCents < 0) return "debit";
  return isInternalCredit(entry.description) ? "internal" : "credit";
}
export const BANK_SITUATION_LABELS: Record<BankSituation, string> = {
  matched: "Conciliado", credit: "A conciliar", internal: "Não é recebimento (aplicação, devolução ou estorno)", debit: "Saída",
};
