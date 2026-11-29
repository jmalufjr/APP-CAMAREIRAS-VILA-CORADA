import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NOTE_STATE_LABELS, NOTE_STATE_TONES, type NoteState } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { hasTestNote, noteStateLabel, noteStateView } from "./fiscal-note-state";
import { StatePill } from "./fiscal-ui";

describe("nome e cor do estado de uma nota nas telas fiscais", () => {
  it("usa exatamente o nome e a cor do contrato, os mesmos dos selos da reserva", () => {
    for (const state of Object.keys(NOTE_STATE_LABELS) as NoteState[]) {
      if ((state as string) === "test") continue; // a nota de teste tem regra própria de cor, abaixo
      expect(noteStateView(state), state).toEqual({ label: NOTE_STATE_LABELS[state], tone: NOTE_STATE_TONES[state] });
    }
  });

  it("os três estados combinados para a área têm nome mesmo antes de o contrato trazê-los", () => {
    expect(noteStateLabel("test")).toBe((NOTE_STATE_LABELS as Record<string, string>).test ?? "Teste");
    expect(noteStateLabel("included_in_lodging")).toBe((NOTE_STATE_LABELS as Record<string, string>).included_in_lodging ?? "Incluído na hospedagem");
    expect(noteStateLabel("awaiting_payment")).toBe((NOTE_STATE_LABELS as Record<string, string>).awaiting_payment ?? "Aguardando pagamento da conta");
  });

  it("nota de teste nunca é verde", () => {
    expect(noteStateView("test").tone).not.toBe("success");
    const html = renderToStaticMarkup(<StatePill state="test" />);
    expect(html).not.toMatch(/data-tone="(success|ok)"/);
    expect(html).toContain("Teste");
  });

  it("estado desconhecido, vazio ou ausente vira Indisponível, nunca Emitida", () => {
    for (const state of ["qualquer_coisa", "", null, undefined, "ISSUED"]) {
      const view = noteStateView(state);
      expect(view.label, String(state)).toBe(NOTE_STATE_LABELS.unavailable);
      expect(view.tone, String(state)).toBe("neutral");
    }
  });

  it("o selo aceita um aviso junto do nome e uma cor de atenção", () => {
    const html = renderToStaticMarkup(<StatePill state="issued" tone="pending" suffix="conferir diferença" />);
    expect(html).toContain(`${NOTE_STATE_LABELS.issued} · conferir diferença`);
    expect(html).toContain('data-tone="pending"');
  });

  it("reconhece o aviso de nota de teste vindo da leitura das notas", () => {
    expect(hasTestNote({ state: "test" })).toBe(true);
    expect(hasTestNote({ state: "pending", hasTestNote: true })).toBe(true);
    expect(hasTestNote({ state: "pending", testCount: 2 })).toBe(true);
    expect(hasTestNote({ state: "issued", hasTestNote: false, testCount: 0 })).toBe(false);
    expect(hasTestNote({ state: "issued" })).toBe(false);
    expect(hasTestNote(null)).toBe(false);
  });
});
