/**
 * Chamadas de rede das notas de uma reserva, usadas pelo painel "Notas fiscais" e pela confirmação de emissão.
 * Só navegador (fetch na própria área). Toda falha vira frase pronta para a tela, nunca texto técnico.
 */
import { gestaoPath } from "@/gestao/lib/base-path";
import {
  UNCERTAIN_MESSAGE, classifyFiscalResponse, fiscalFailureMessage, normalizeReservationNotesPanel,
  type FiscalPostResult, type ReservationNotesPanelData,
} from "@/gestao/components/reservations/reservation-notes-model";
import type { IssueTransport } from "./note-issue-flow";
import { normalizeTaxIdLookup, type TaxIdLookup } from "./note-recipient";
import { linkNoteRequest, pickClientRequest, saveClientRequest, searchClients } from "@/gestao/components/clients/clients-client";

export const NOTES_LOAD_FAILED = "Não foi possível carregar as notas fiscais desta reserva agora.";

/** Erro com frase pronta para a tela; qualquer outro erro vira a frase padrão. */
export class NotesLoadError extends Error {}
export const notesLoadMessage = (caught: unknown) => caught instanceof NotesLoadError ? caught.message : NOTES_LOAD_FAILED;

export async function loadReservationNotes(reference: string, signal?: AbortSignal): Promise<ReservationNotesPanelData> {
  const response = await fetch(gestaoPath(`/api/reservations/${encodeURIComponent(reference)}/notes`), { cache: "no-store", signal });
  const body: unknown = await response.json().catch(() => null);
  if (response.status === 401) throw new NotesLoadError("Sua sessão expirou. Entre novamente para ver as notas fiscais.");
  if (response.status === 403) throw new NotesLoadError("Seu acesso não permite ver as notas fiscais desta reserva.");
  const data = response.ok ? normalizeReservationNotesPanel(body) : null;
  if (!data) throw new NotesLoadError(fiscalFailureMessage(body, NOTES_LOAD_FAILED));
  return data;
}

export async function postFiscal(path: string, payload: unknown, fallback: string): Promise<FiscalPostResult> {
  try {
    const response = await fetch(gestaoPath(path), { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), cache: "no-store" });
    return classifyFiscalResponse(response.status, await response.json().catch(() => null), fallback);
  } catch {
    return { ok: false, answered: false, message: UNCERTAIN_MESSAGE, body: null };
  }
}

/** A rota espera até 6 s pela base pública; aqui a folga é um pouco maior. Passou disso, a pessoa segue sem os dados. */
export const TAX_ID_LOOKUP_TIMEOUT_MS = 9000;
/**
 * Consulta um CPF ou CNPJ já conferido (só números, 11 ou 14) em POST /gestao/api/fiscal/documento. O número vai
 * no CORPO do pedido ({ valor, reserva? }), nunca no endereço: assim o CPF não fica no histórico de endereços do
 * servidor nem do navegador. A reserva vai junto para a rota sugerir o nome do hóspede quando o número é um CPF.
 * null = não deu para consultar (rota fora do ar, sem permissão, demora, resposta ilegível): a tela avisa e deixa a
 * pessoa digitar o nome. Nunca lança.
 */
const LOOKUP_REFERENCE = /^[A-Za-z0-9_-]{1,80}$/;
export async function lookupTaxId(digits: string, reference: string | null, signal?: AbortSignal): Promise<TaxIdLookup | null> {
  if (!/^(\d{11}|\d{14})$/.test(digits) || signal?.aborted) return null;
  // Código de reserva fora do formato que a rota aceita não vai: a consulta segue sem o nome do hóspede.
  const payload = { valor: digits, ...(reference && LOOKUP_REFERENCE.test(reference) ? { reserva: reference } : {}) };
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, TAX_ID_LOOKUP_TIMEOUT_MS);
  try {
    const response = await fetch(gestaoPath("/api/fiscal/documento"), { method: "POST", cache: "no-store", signal: controller.signal,
      headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    if (!response.ok) return null;
    return normalizeTaxIdLookup(await response.json().catch(() => null), digits);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export const browserIssueTransport: IssueTransport = { load: reference => loadReservationNotes(reference), post: postFiscal, lookup: lookupTaxId,
  clients: { search: searchClients, pick: pickClientRequest, save: saveClientRequest, link: linkNoteRequest } };
