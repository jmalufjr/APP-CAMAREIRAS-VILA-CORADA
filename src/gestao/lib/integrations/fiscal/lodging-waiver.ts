/**
 * Cortesia 100% sem nota de hospedagem: regras puras (sem I/O, sem "server-only"), para a tela e para o servidor.
 * Tabela: gestao.reservation_invoice_waivers (supabase/gestao/11-gestao-cortesia-hospedagem.sql).
 *
 * Regra decidida: só marca quando a nota de hospedagem da reserva valeria EXATAMENTE R$ 0,00 (nada a cobrar) e não
 * há nota de hospedagem viva (emitida, enviando ou sem resposta). Cortesia parcial continua com nota, pelo valor
 * reduzido. Marcada, a nota de hospedagem não sai e a reserva deixa de contar como "sem nota de hospedagem";
 * desfazer volta tudo como era. Nota viva nunca é escondida pela marcação.
 */
import type { InvoiceState } from "./invoice";
import type { NoteState, ReservationLodgingNote } from "./notes-contract";

export type LodgingWaiverReason = "courtesy";
/** A marcação ativa de uma reserva, como as telas recebem. */
export type LodgingWaiverView = {
  reason: LodgingWaiverReason;
  /** Observação de quem marcou; null = sem observação. */
  note: string | null;
  createdBy: string;
  /** Instante ISO da marcação. */
  createdAt: string;
};

export const LODGING_WAIVER_LABEL = "Cortesia 100% (sem nota)";
export const LODGING_WAIVER_DESCRIPTION = "Cortesia 100%: esta reserva não tem nota de hospedagem a emitir";
export const LODGING_WAIVER_MARK_ACTION = "Marcar como cortesia 100% (sem nota)";
export const LODGING_WAIVER_UNDO_ACTION = "Desfazer cortesia";
/** O que a confirmação explica antes de marcar. */
export const LODGING_WAIVER_CONFIRM_TEXT = "A estadia foi cortesia total: não há valor de hospedagem a cobrar, então não sai nota de hospedagem. "
  + "A reserva deixa de aparecer como pendente de nota de hospedagem e a emissão fica bloqueada enquanto a marcação valer. "
  + "As notas de consumo (bar e frigobar) não mudam. Dá para desfazer depois; fica registrado quem marcou e quando.";
export const LODGING_WAIVER_UNDO_TEXT = "A reserva volta a ficar como antes: se não tiver nota de hospedagem, aparece de novo como pendente. "
  + "A marcação desfeita fica no histórico, com quem desfez e quando.";
export const LODGING_WAIVER_NOTE_MAX = 300;

/** Nota de hospedagem nestes estados existe de verdade (ou pode existir): a cortesia nunca a esconde. */
export const LIVE_LODGING_INVOICE_STATUSES: readonly InvoiceState[] = ["issued", "submitting", "unknown"];
export const isLiveLodgingInvoice = (status: InvoiceState | null | undefined): boolean => !!status && LIVE_LODGING_INVOICE_STATUSES.includes(status);

export type LodgingWaiverErrorCode =
  | "WAIVER_AMOUNT_NOT_ZERO" | "WAIVER_AMOUNT_UNKNOWN" | "WAIVER_LIVE_INVOICE" | "WAIVER_EXISTS" | "WAIVER_NOT_FOUND"
  | "WAIVER_NOTE_INVALID" | "WAIVER_UNAVAILABLE" | "WAIVER_NOT_INSTALLED" | "RESERVATION_NOT_FOUND" | "INVOICE_NOT_APPLICABLE";
/** Frases das recusas, no mesmo estilo das demais rotas fiscais (ver notes-contract.ts e a rota de emissão). */
export const LODGING_WAIVER_MESSAGES: Record<LodgingWaiverErrorCode, string> = {
  WAIVER_AMOUNT_NOT_ZERO: "Só dá para marcar cortesia 100% quando a nota de hospedagem valeria R$ 0,00. Cortesia parcial continua com nota, pelo valor reduzido. Nada foi alterado.",
  WAIVER_AMOUNT_UNKNOWN: "Não foi possível conferir o valor da hospedagem desta reserva agora. Nada foi alterado; tente de novo em instantes.",
  WAIVER_LIVE_INVOICE: "Esta reserva já tem nota de hospedagem emitida ou enviada. A cortesia não pode ser marcada. Nada foi alterado.",
  WAIVER_EXISTS: "Esta reserva já está marcada como cortesia 100%. Atualize a página.",
  WAIVER_NOT_FOUND: "Esta reserva não está marcada como cortesia. Atualize a página.",
  WAIVER_NOTE_INVALID: `A observação pode ter até ${LODGING_WAIVER_NOTE_MAX} caracteres.`,
  WAIVER_UNAVAILABLE: "Não foi possível gravar agora. Nada foi alterado; tente de novo em instantes.",
  WAIVER_NOT_INSTALLED: "A marcação de cortesia aguarda a atualização do banco de dados. Nada foi alterado.",
  RESERVATION_NOT_FOUND: "Reserva não encontrada.",
  INVOICE_NOT_APPLICABLE: "Reserva cancelada: não há nota de hospedagem a emitir.",
};
export const isLodgingWaiverErrorCode = (code: string): code is LodgingWaiverErrorCode => Object.hasOwn(LODGING_WAIVER_MESSAGES, code);

/**
 * Pode marcar? amountCents é o valor que a próxima nota de hospedagem teria hoje (null = não deu para conferir).
 * Exatamente zero: valor negativo também não é cortesia, é dado a conferir.
 */
export function lodgingWaiverEligibility(input: { amountCents: number | null | undefined; invoiceStatus: InvoiceState | null | undefined; waived: boolean }):
  { ok: true } | { ok: false; code: LodgingWaiverErrorCode } {
  if (input.waived) return { ok: false, code: "WAIVER_EXISTS" };
  if (isLiveLodgingInvoice(input.invoiceStatus)) return { ok: false, code: "WAIVER_LIVE_INVOICE" };
  if (typeof input.amountCents !== "number" || !Number.isSafeInteger(input.amountCents)) return { ok: false, code: "WAIVER_AMOUNT_UNKNOWN" };
  if (input.amountCents !== 0) return { ok: false, code: "WAIVER_AMOUNT_NOT_ZERO" };
  return { ok: true };
}

/** Observação digitada: espaços aparados; vazio = null; undefined = inválida (longa demais ou não é texto). */
export function cleanLodgingWaiverNote(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  return clean.length <= LODGING_WAIVER_NOTE_MAX ? clean : undefined;
}

/**
 * O selo de hospedagem com a cortesia aplicada. Sem nota viva, a reserva fica "Não se aplica" com a frase da
 * cortesia (e a nota anterior, recusada ou cancelada, continua identificada). Com nota viva, a nota vence: o selo não
 * muda, só a marcação vem junto (para a tela oferecer desfazer).
 */
export function applyLodgingWaiver(lodging: ReservationLodgingNote, waiver: LodgingWaiverView | null | undefined): ReservationLodgingNote {
  if (!waiver) return lodging;
  if (lodging.state === "unavailable") return lodging;
  if (isLiveLodgingInvoice(lodging.status) || lodging.state === "issued" || lodging.state === "processing") return { ...lodging, waiver };
  // Sem amountMismatch/expected: não há nota a comparar.
  const { amountMismatch: _mismatch, expectedAmountCents: _expected, ...rest } = lodging;
  void _mismatch; void _expected;
  return { ...rest, state: "not_applicable", detail: LODGING_WAIVER_LABEL, waiver };
}

/** A cortesia está valendo: marcação presente e nenhuma nota viva. */
export function lodgingWaiverActive(lodging: { state: NoteState | string; status?: InvoiceState | null; waiver?: LodgingWaiverView | null }): boolean {
  return !!lodging.waiver && !isLiveLodgingInvoice(lodging.status ?? null) && lodging.state !== "issued" && lodging.state !== "processing";
}

/** Estados em que a nota de hospedagem ainda falta (os mesmos de "Falta nota de hospedagem"). */
const OPEN_LODGING_STATES: readonly string[] = ["pending", "rejected", "cancelled"];

/**
 * Botões da cortesia numa linha ou cartão. expectedCents: valor da próxima nota de hospedagem (null = sem dados
 * confiáveis; aí não se oferece marcar). Quem decide de verdade é o servidor.
 */
export function lodgingWaiverActions(lodging: { state: NoteState | string; status?: InvoiceState | null; waiver?: LodgingWaiverView | null },
  expectedCents: number | null | undefined, canWrite: boolean): { waive: boolean; unwaive: boolean } {
  return {
    waive: canWrite && !lodging.waiver && expectedCents === 0 && OPEN_LODGING_STATES.includes(lodging.state) && !isLiveLodgingInvoice(lodging.status ?? null),
    unwaive: canWrite && !!lodging.waiver,
  };
}

/** A cortesia está marcada, mas a reserva hoje daria nota com valor: alguém precisa conferir. */
export function lodgingWaiverStale(waiver: LodgingWaiverView | null | undefined, expectedCents: number | null | undefined): boolean {
  return !!waiver && typeof expectedCents === "number" && expectedCents > 0;
}

/** "Marcada por Ana em 05/11/2026 · observação". Data no horário da pousada. */
export function lodgingWaiverSentence(waiver: LodgingWaiverView): string {
  const when = Number.isFinite(Date.parse(waiver.createdAt))
    ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Fortaleza", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(waiver.createdAt))
    : null;
  return `Marcada por ${waiver.createdBy}${when ? ` em ${when}` : ""}${waiver.note ? ` · ${waiver.note}` : ""}`;
}

/** Lê a marcação vinda de uma resposta (JSON); null quando ausente ou fora do formato. */
export function parseLodgingWaiver(raw: unknown): LodgingWaiverView | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (value.reason !== "courtesy" || typeof value.createdBy !== "string" || !value.createdBy.trim() || typeof value.createdAt !== "string") return null;
  const note = typeof value.note === "string" && value.note.trim() ? value.note.trim().slice(0, LODGING_WAIVER_NOTE_MAX) : null;
  return { reason: "courtesy", note, createdBy: value.createdBy.trim().slice(0, 120), createdAt: value.createdAt.slice(0, 40) };
}
