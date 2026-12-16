/**
 * Regras puras da lista de Reservas: quanto do valor da reserva já foi recebido e se esse recebimento está no extrato
 * do banco. Sem banco de dados e sem tela.
 */
import { receiptBankState } from "./bank-entry-situation";

/** "unknown" = não foi possível ler as cobranças da reserva (nunca vira "sem recebimento"). */
export type ReservationReceiptState = "full" | "partial" | "none" | "unknown";
export const RESERVATION_RECEIPT_LABELS: Record<ReservationReceiptState, string> = {
  full: "Completo", partial: "Parcial", none: "Sem recebimento", unknown: "Indisponível",
};
export type ReceiptFilter = "full" | "partial" | "none";
export const RECEIPT_FILTERS: readonly { value: ReceiptFilter; label: string; hint: string }[] = [
  { value: "full", label: "Recebimento completo", hint: "Já entrou todo o valor esperado da reserva" },
  { value: "partial", label: "Recebimento parcial", hint: "Entrou uma parte, ou ainda não dá para saber o valor esperado" },
  { value: "none", label: "Sem recebimento", hint: "Nenhuma entrada distribuída para a reserva (canceladas e bloqueios não entram)" },
];
/**
 * Completo: o recebido cobre o valor esperado. Parcial: entrou algo, mas menos que o esperado — ou o esperado ainda não
 * é conhecido (OTA sem comissão definida). Sem recebimento: nada distribuído para a reserva.
 * Não é o mesmo que "Quitada": uma reserva com recebimento completo pode seguir pendente por consumo ou lote.
 */
export function reservationReceiptState(input: { receivedCents: number; expectedCents: number | null; chargesAvailable: boolean }): ReservationReceiptState {
  if (!input.chargesAvailable) return "unknown";
  if (input.receivedCents <= 0) return "none";
  return input.expectedCents !== null && input.expectedCents > 0 && input.receivedCents >= input.expectedCents ? "full" : "partial";
}

/** Uma entrada do sistema distribuída para a reserva. */
export type ReservationReceiptLink = { receiptId: string; code: string; cents: number; method: string; description?: string | null; accountKind: string | null; matched: boolean };
/**
 * all = todo recebimento que passa pelo banco está no extrato; some = parte está; none = nada está;
 * cash = só dinheiro ou Conta da Érika (nunca terá extrato); no_receipt = a reserva não tem recebimento.
 */
export type ReservationBankCoverage = "all" | "some" | "none" | "cash" | "no_receipt";
export const RESERVATION_BANK_LABELS: Record<ReservationBankCoverage, string> = {
  all: "Com extrato", some: "Parte sem extrato", none: "Sem extrato", cash: "Não passa no banco", no_receipt: "Sem recebimento",
};
export type StatementFilter = "com" | "sem";
export const STATEMENT_FILTERS: readonly { value: StatementFilter; label: string; hint: string }[] = [
  { value: "com", label: "Recebido com extrato", hint: "Todo recebimento pelo banco já está ligado ao extrato" },
  { value: "sem", label: "Recebido sem extrato", hint: "Há entrada do sistema que ainda não foi ligada ao extrato do banco" },
];
/** Dinheiro não conta como falta de extrato. */
export function reservationBankCoverage(receipts: readonly Pick<ReservationReceiptLink, "method" | "description" | "accountKind" | "matched">[]): ReservationBankCoverage {
  if (!receipts.length) return "no_receipt";
  const states = receipts.map(receipt => receiptBankState(receipt));
  const withBank = states.filter(state => state === "with").length, withoutBank = states.filter(state => state === "without").length;
  if (!withBank && !withoutBank) return "cash";
  return !withoutBank ? "all" : withBank ? "some" : "none";
}
/** Códigos das entradas que ainda faltam no extrato (para o aviso do selo). */
export function receiptsMissingStatement(receipts: readonly ReservationReceiptLink[]): string[] {
  return receipts.filter(receipt => receiptBankState(receipt) === "without").map(receipt => receipt.code);
}

export function receiptFilterMatches(state: ReservationReceiptState, filter: ReceiptFilter | ""): boolean {
  return filter === "" || state === filter;
}
/** null = não foi possível ler o extrato: a reserva não entra em nenhum dos dois filtros. Só dinheiro também não entra. */
export function statementFilterMatches(coverage: ReservationBankCoverage | null, filter: StatementFilter | ""): boolean {
  if (filter === "") return true;
  if (coverage === null) return false;
  return filter === "com" ? coverage === "all" : coverage === "some" || coverage === "none";
}

export type ReservationPendencies = { financeiro: boolean; nota: boolean; consumo: boolean };
export type PendencyFilter = "" | "any" | "financeiro" | "nota" | "consumo" | "ok";
export function pendencyFilterMatches(pend: ReservationPendencies, filter: PendencyFilter): boolean {
  return filter === "" ? true : filter === "any" ? pend.financeiro || pend.nota || pend.consumo
    : filter === "ok" ? !pend.financeiro && !pend.nota && !pend.consumo : pend[filter];
}
