import { NOTE_STATE_LABELS, NOTE_STATE_TONES, type NoteState, type NoteTone } from "@/gestao/lib/integrations/fiscal/notes-contract";

/**
 * Nome e cor do estado de uma nota nas telas fiscais. A fonte é o contrato (notes-contract.ts): o que ele
 * disser vale aqui e nos selos da reserva, letra por letra. Esta função só acrescenta duas garantias:
 *  - os três estados combinados para a área (nota de teste, consumo incluído na hospedagem e conta aguardando
 *    pagamento) têm nome mesmo se o contrato ainda não os trouxer;
 *  - nota de teste nunca aparece em verde, e um estado desconhecido nunca vira "Emitida".
 */
export type FiscalNoteState = NoteState | "test" | "included_in_lodging" | "awaiting_payment";

const EXTRA: Record<"test" | "included_in_lodging" | "awaiting_payment", { label: string; tone: NoteTone }> = {
  test: { label: "Teste", tone: "neutral" },
  included_in_lodging: { label: "Incluído na hospedagem (nota antiga)", tone: "neutral" },
  awaiting_payment: { label: "Aguardando pagamento da conta", tone: "pending" },
};

export type NoteStateView = { label: string; tone: NoteTone };

export function noteStateView(state: FiscalNoteState | string | null | undefined): NoteStateView {
  const key = typeof state === "string" ? state : "";
  const labels = NOTE_STATE_LABELS as Readonly<Record<string, string | undefined>>;
  const tones = NOTE_STATE_TONES as Readonly<Record<string, NoteTone | undefined>>;
  const extra = (EXTRA as Readonly<Record<string, NoteStateView | undefined>>)[key];
  const label = labels[key] ?? extra?.label;
  if (!label) return { label: labels.unavailable ?? "Indisponível", tone: "neutral" };
  const tone = tones[key] ?? extra?.tone ?? "neutral";
  return { label, tone: key === "test" && tone === "success" ? "neutral" : tone };
}

export function noteStateLabel(state: FiscalNoteState | string | null | undefined): string {
  return noteStateView(state).label;
}

/** A leitura das notas avisa, em qualquer um destes campos, que existe nota de consumo emitida só em teste. */
export function hasTestNote(note: unknown): boolean {
  if (!note || typeof note !== "object") return false;
  const row = note as Record<string, unknown>;
  return row.state === "test" || row.hasTestNote === true || (typeof row.testCount === "number" && row.testCount > 0);
}
