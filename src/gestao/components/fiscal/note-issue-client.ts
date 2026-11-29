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

export const browserIssueTransport: IssueTransport = { load: reference => loadReservationNotes(reference), post: postFiscal };
