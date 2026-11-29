import { describe, expect, it } from "vitest";
import type { NoteState, ReservationNotesSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import {
  emissionNeed, matchesEmissionFilter, missingSentence, parseEmissionFilter, parseEmissionPeriod, summarizeEmission,
} from "./emission-board";

function notes(lodging: NoteState, consumption: NoteState, pendingCount = 0): ReservationNotesSummary {
  return { lodging: { state: lodging }, consumption: { state: consumption, count: pendingCount, issuedCount: 0, pendingCount } };
}

describe("o que falta emitir em uma reserva encerrada", () => {
  it("falta = nunca emitida, recusada ou cancelada; emitida e sem consumo não faltam", () => {
    expect(emissionNeed(notes("pending", "not_applicable"))).toMatchObject({ lodging: true, consumption: false, consumptionAccounts: 0, problems: 0 });
    expect(emissionNeed(notes("issued", "pending", 2))).toMatchObject({ lodging: false, consumption: true, consumptionAccounts: 2 });
    expect(emissionNeed(notes("cancelled", "cancelled", 1))).toMatchObject({ lodging: true, consumption: true, consumptionAccounts: 1 });
    expect(emissionNeed(notes("issued", "issued"))).toMatchObject({ lodging: false, consumption: false, problems: 0, unknown: false });
  });

  it("conta de consumo pendente vale pelo menos uma, mesmo se a contagem vier zerada", () => {
    expect(emissionNeed(notes("issued", "rejected", 0)).consumptionAccounts).toBe(1);
  });

  it("problema = recusada ou enviada sem resposta; consulta indisponível nunca vira pendência", () => {
    expect(emissionNeed(notes("rejected", "processing"))).toMatchObject({ lodging: true, consumption: false, problems: 2 });
    expect(emissionNeed(notes("processing", "issued"))).toMatchObject({ lodging: false, problems: 1 });
    const unknown = emissionNeed(notes("unavailable", "unavailable"));
    expect(unknown).toMatchObject({ lodging: false, consumption: false, problems: 0, unknown: true });
    expect(matchesEmissionFilter(unknown, "pendentes")).toBe(false);
    expect(missingSentence(unknown)).toBe("Não foi possível consultar agora");
  });

  it("filtros da lista", () => {
    const both = emissionNeed(notes("pending", "pending", 1));
    const waiting = emissionNeed(notes("processing", "not_applicable"));
    const done = emissionNeed(notes("issued", "not_applicable"));
    expect(matchesEmissionFilter(both, "pendentes")).toBe(true);
    expect(matchesEmissionFilter(both, "hospedagem")).toBe(true);
    expect(matchesEmissionFilter(both, "consumo")).toBe(true);
    expect(matchesEmissionFilter(both, "problemas")).toBe(false);
    expect(matchesEmissionFilter(waiting, "pendentes")).toBe(true);
    expect(matchesEmissionFilter(waiting, "problemas")).toBe(true);
    expect(matchesEmissionFilter(waiting, "hospedagem")).toBe(false);
    expect(matchesEmissionFilter(done, "pendentes")).toBe(false);
    expect(matchesEmissionFilter(done, "todas")).toBe(true);
  });

  it("números da visão geral somam reservas, contas e notas com problema", () => {
    const summary = summarizeEmission([
      emissionNeed(notes("pending", "pending", 2)),
      emissionNeed(notes("issued", "rejected", 1)),
      emissionNeed(notes("processing", "not_applicable")),
      emissionNeed(notes("issued", "issued")),
      emissionNeed(notes("unavailable", "issued")),
    ]);
    expect(summary).toEqual({ reservations: 5, lodgingMissing: 1, consumptionAccountsMissing: 3, problemNotes: 2, unknown: 1 });
    expect(summarizeEmission([])).toEqual({ reservations: 0, lodgingMissing: 0, consumptionAccountsMissing: 0, problemNotes: 0, unknown: 0 });
  });

  it("frase curta do que falta", () => {
    expect(missingSentence(emissionNeed(notes("pending", "pending", 1)))).toBe("Faltam as notas de hospedagem e de consumo");
    expect(missingSentence(emissionNeed(notes("pending", "issued")))).toBe("Falta a nota de hospedagem");
    expect(missingSentence(emissionNeed(notes("issued", "pending", 1)))).toBe("Falta a nota de consumo");
    expect(missingSentence(emissionNeed(notes("issued", "pending", 3)))).toBe("Faltam 3 notas de consumo");
    expect(missingSentence(emissionNeed(notes("processing", "not_applicable")))).toBe("Nota aguardando resposta");
    expect(missingSentence(emissionNeed(notes("issued", "not_applicable")))).toBe("Nada pendente");
  });

  it("parâmetros da URL fora do esperado caem no padrão", () => {
    expect(parseEmissionFilter("consumo")).toBe("consumo");
    expect(parseEmissionFilter("x")).toBe("pendentes");
    expect(parseEmissionFilter(undefined)).toBe("pendentes");
    expect(parseEmissionPeriod("180").days).toBe(180);
    expect(parseEmissionPeriod("tudo").days).toBeNull();
    expect(parseEmissionPeriod("9999").days).toBe(60);
    expect(parseEmissionPeriod(undefined).key).toBe("60");
  });
});
