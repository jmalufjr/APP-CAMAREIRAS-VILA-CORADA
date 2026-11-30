import { describe, expect, it } from "vitest";
import { NOTE_STATE_LABELS, NOTE_STATE_TONES } from "@/gestao/lib/integrations/fiscal/notes-contract";
import {
  AFTER_CHECKOUT_STATE, AWAITING_PAYMENT_STATE, INCLUDED_IN_LODGING_STATE, TEST_NOTE_STATE, UNKNOWN_NOTE_STATE_LABEL,
  isHandAdjustedConsumption, lodgingNoteDiffers, lodgingNoteExpectedAmounts, noteLines, noteSealLabel, noteStateDescription, noteStateLabel,
  noteStateTone, readHasTestNote, shownNoteState, testNoteContext,
} from "./note-state-display";

describe("rótulo, cor e frase de cada estado de nota", () => {
  it("usa os rótulos do contrato para os estados que ele já conhece", () => {
    for (const [state, label] of Object.entries(NOTE_STATE_LABELS)) {
      // "Teste" nunca fica verde, venha a cor que vier do contrato.
      expect(noteStateLabel(state)).toBe(label);
      if (state !== TEST_NOTE_STATE) expect(noteStateTone(state)).toBe(NOTE_STATE_TONES[state as keyof typeof NOTE_STATE_TONES]);
    }
    expect(noteSealLabel("lodging", "issued")).toBe("Hospedagem: Emitida");
    expect(noteStateDescription("consumption", "pending")).toBe("Há consumo sem nota emitida");
  });

  it("escreve os estados novos com os nomes combinados e nunca em verde", () => {
    expect(noteStateLabel(TEST_NOTE_STATE)).toBe("Teste");
    expect(noteStateLabel(INCLUDED_IN_LODGING_STATE)).toBe("Incluído na hospedagem (nota antiga)");
    expect(noteStateLabel(AWAITING_PAYMENT_STATE)).toBe("Aguardando pagamento da conta");
    expect(noteStateLabel(AFTER_CHECKOUT_STATE)).toBe("Após o check-out");
    for (const state of [TEST_NOTE_STATE, INCLUDED_IN_LODGING_STATE, AWAITING_PAYMENT_STATE, AFTER_CHECKOUT_STATE]) {
      expect(noteStateTone(state)).not.toBe("success");
      for (const kind of ["lodging", "consumption"] as const) expect(noteStateDescription(kind, state)).not.toMatch(/undefined|^$/);
    }
    expect(noteStateDescription("consumption", TEST_NOTE_STATE)).toContain("sem valor fiscal");
  });

  it("estado que a tela não conhece aparece com rótulo neutro: nunca verde, nunca 'Pendente'", () => {
    for (const state of ["estado_do_futuro", "toString", "constructor", "__proto__", ""]) {
      expect(noteStateLabel(state)).toBe(UNKNOWN_NOTE_STATE_LABEL);
      expect(noteStateTone(state)).toBe("neutral");
      expect(noteStateDescription("lodging", state)).toBe("Situação da nota de hospedagem a conferir");
      expect(noteStateDescription("consumption", state)).toBe("Situação da nota de consumo a conferir");
    }
  });
});

describe("estado que a tela mostra", () => {
  it("sem leitura fica 'indisponível', nunca 'pendente' nem 'não se aplica'", () => {
    for (const missing of [null, undefined, ""]) expect(shownNoteState("lodging", missing)).toBe("unavailable");
  });

  it("nota de hospedagem antes do check-out não é pendência; depois do check-out é", () => {
    expect(shownNoteState("lodging", "pending", { checkoutPassed: false })).toBe(AFTER_CHECKOUT_STATE);
    expect(shownNoteState("lodging", "pending", { checkoutPassed: true })).toBe("pending");
    // A página que sabe do check-out vale mais que o estágio; sem saber, o estágio decide.
    expect(shownNoteState("lodging", "pending", { stage: "hosted", checkoutPassed: true })).toBe("pending");
    expect(shownNoteState("lodging", "pending", { stage: "finalized", checkoutPassed: false })).toBe(AFTER_CHECKOUT_STATE);
    expect(shownNoteState("lodging", "pending", { stage: "reserved" })).toBe(AFTER_CHECKOUT_STATE);
    expect(shownNoteState("lodging", "pending", { stage: "finalized" })).toBe("pending");
    expect(shownNoteState("lodging", "pending")).toBe("pending");
    // Só a nota de hospedagem espera o check-out; e só o que ainda não foi emitido muda de nome.
    expect(shownNoteState("consumption", "pending", { checkoutPassed: false })).toBe("pending");
    for (const state of ["issued", "processing", "rejected", "cancelled", "unavailable"])
      expect(shownNoteState("lodging", state, { checkoutPassed: false })).toBe(state);
  });

  it("ENCAIXE DO PAINEL: antes do check-out a rota do painel manda 'não se aplica' e o selo recebe 'pendente'; os dois aparecem com o mesmo nome", () => {
    expect(shownNoteState("lodging", "not_applicable", { stage: "hosted", checkoutPassed: false })).toBe(AFTER_CHECKOUT_STATE);
    expect(shownNoteState("lodging", "not_applicable", { stage: "hosted", checkoutPassed: false }))
      .toBe(shownNoteState("lodging", "pending", { stage: "hosted", checkoutPassed: false }));
    expect(shownNoteState("lodging", "not_applicable", { stage: "reserved" })).toBe(AFTER_CHECKOUT_STATE);
    // Depois do check-out, ou em reserva cancelada, 'não se aplica' continua 'não se aplica'.
    expect(shownNoteState("lodging", "not_applicable", { stage: "finalized", checkoutPassed: true })).toBe("not_applicable");
    expect(shownNoteState("lodging", "not_applicable", { stage: "canceled", checkoutPassed: false })).toBe("not_applicable");
    expect(shownNoteState("lodging", "not_applicable")).toBe("not_applicable");
    // Só a hospedagem espera o check-out.
    expect(shownNoteState("consumption", "not_applicable", { checkoutPassed: false })).toBe("not_applicable");
  });

  it("reserva cancelada sem nota de hospedagem não tem o que emitir; consumo pago sem nota continua pendente", () => {
    for (const stage of ["canceled", "blocked", "maintenance"]) {
      expect(shownNoteState("lodging", "pending", { stage, checkoutPassed: true })).toBe("not_applicable");
      expect(shownNoteState("lodging", "issued", { stage })).toBe("issued");
      expect(shownNoteState("lodging", "rejected", { stage })).toBe("rejected");
    }
    expect(shownNoteState("consumption", "pending", { stage: "canceled" })).toBe("pending");
    expect(shownNoteState("consumption", "not_applicable", { stage: "canceled" })).toBe("not_applicable");
    expect(shownNoteState("consumption", "pending", { stage: "blocked" })).toBe("not_applicable");
  });

  it("nota de consumo emitida lida do ambiente de teste é 'teste'; a de hospedagem não muda", () => {
    expect(shownNoteState("consumption", "issued", { testEnvironment: true })).toBe(TEST_NOTE_STATE);
    expect(shownNoteState("consumption", "issued", { testEnvironment: false })).toBe("issued");
    expect(shownNoteState("consumption", "pending", { testEnvironment: true })).toBe("pending");
    expect(shownNoteState("lodging", "issued", { testEnvironment: true })).toBe("issued");
  });

  it("lê hasTestNote onde o servidor o colocar e só trata o ambiente quando ele não informou", () => {
    expect(readHasTestNote({ consumption: { hasTestNote: true } })).toBe(true);
    expect(readHasTestNote({ hasTestNote: false, consumption: {} })).toBe(false);
    expect(readHasTestNote({ consumption: { hasTestNote: "sim" } })).toBeUndefined();
    expect(readHasTestNote(null)).toBeUndefined();
    expect(testNoteContext({ consumption: {} }, "homologation")).toEqual({ testEnvironment: true, hasTestNote: false });
    expect(testNoteContext({ consumption: {} }, "production")).toEqual({ testEnvironment: false, hasTestNote: false });
    expect(testNoteContext({ consumption: { hasTestNote: true } }, "homologation")).toEqual({ testEnvironment: false, hasTestNote: true });
    expect(testNoteContext({ consumption: { hasTestNote: false } }, "homologation")).toEqual({ testEnvironment: false, hasTestNote: false });
    expect(testNoteContext(undefined, undefined)).toEqual({ testEnvironment: false, hasTestNote: false });
  });
});

describe("as duas linhas de notas (lista, topo da reserva e mapa)", () => {
  it("sem notas não há linha; com notas, uma para hospedagem e outra para consumo, na mesma ordem", () => {
    expect(noteLines(null)).toEqual([]);
    const lines = noteLines({ lodging: "issued", consumption: "pending" });
    expect(lines.map(line => [line.kind, line.state, line.tone, line.label, line.text])).toEqual([
      ["lodging", "issued", "success", "Hospedagem: Emitida", "Nota de hospedagem emitida"],
      ["consumption", "pending", "pending", "Consumo: Pendente", "Há consumo sem nota emitida"],
    ]);
  });

  it("valor diferente só marca nota de hospedagem emitida; nota de teste só marca consumo com estado real", () => {
    const [lodging, consumption] = noteLines({ lodging: "issued", consumption: "pending", lodgingDiffers: true, hasTestNote: true });
    expect(lodging).toMatchObject({ differs: true, testMark: false, tone: "pending", label: "Hospedagem: Emitida · conferir diferença" });
    expect(lodging.text).toBe("Nota de hospedagem emitida · valor diferente do valor atual da reserva");
    expect(consumption).toMatchObject({ differs: false, testMark: true, label: "Consumo: Pendente (há nota de teste)" });
    expect(consumption.text).toContain("há nota de teste, sem valor fiscal");
    const [pending, test] = noteLines({ lodging: "pending", consumption: TEST_NOTE_STATE, lodgingDiffers: true, hasTestNote: true }, { checkoutPassed: true });
    expect(pending.differs).toBe(false);
    // O próprio estado já diz "teste": não repete a marca.
    expect(test).toMatchObject({ state: TEST_NOTE_STATE, testMark: false, label: "Consumo: Teste" });
  });

  it("valor ausente vira 'indisponível'", () => {
    expect(noteLines({}).map(line => line.state)).toEqual(["unavailable", "unavailable"]);
  });
});

describe("diferença entre a nota de hospedagem emitida e o valor atual da reserva", () => {
  const charge = (extra: Record<string, unknown> = {}) => ({ kind: "consumption", source: "consumption_api", status: "active", amountCents: 8450, sourceAmountCents: 8450, localItems: null, ...extra });

  it("todo o consumo sai da nota só de hospedagem: o do aplicativo, o lançado à mão e o ajustado à mão", () => {
    expect(lodgingNoteExpectedAmounts(108450, [charge()])).toEqual({ totalCents: 108450, lodgingOnlyCents: 100000, oldNoteCents: [108450] });
    expect(lodgingNoteExpectedAmounts(108450, [charge({ source: "manual" })])).toMatchObject({ totalCents: 108450, lodgingOnlyCents: 100000 });
    expect(lodgingNoteExpectedAmounts(108450, [charge({ status: "cancelled" })]).lodgingOnlyCents).toBe(108450);
    expect(lodgingNoteExpectedAmounts(108450, [charge({ kind: "extra" })]).lodgingOnlyCents).toBe(108450);
    // Valor corrigido à mão (valor diferente do que veio do aplicativo, ou itens locais): também fica fora da nota de hospedagem.
    expect(lodgingNoteExpectedAmounts(108450, [charge({ sourceAmountCents: 9000 })]).lodgingOnlyCents).toBe(100000);
    expect(lodgingNoteExpectedAmounts(108450, [charge({ localItems: [{ name: "Item sintético" }] })]).lodgingOnlyCents).toBe(100000);
    // Nota só de hospedagem ANTIGA pode ter saído com parte do consumo dentro: esses valores não são "diferença".
    const two = lodgingNoteExpectedAmounts(110450, [charge(), charge({ source: "manual", amountCents: 2000 })]);
    expect(two).toMatchObject({ totalCents: 110450, lodgingOnlyCents: 100000 });
    expect([...two.oldNoteCents].sort()).toEqual([102000, 108450, 110450]);
    expect(lodgingNoteDiffers({ state: "issued", amountCents: 102000, scope: "lodging_only" }, two)).toBe(false);
    // Nota que o servidor já sabe que é NOVA (texto e data gravados nela): o mesmo valor é diferença.
    expect(lodgingNoteDiffers({ state: "issued", amountCents: 102000, scope: "lodging_only", oldRule: false }, two)).toBe(true);
    expect(lodgingNoteDiffers({ state: "issued", amountCents: 100000, scope: "lodging_only" }, two)).toBe(false);
    expect(lodgingNoteDiffers({ state: "issued", amountCents: 101000, scope: "lodging_only" }, two)).toBe(true);
    expect(isHandAdjustedConsumption(charge())).toBe(false);
    expect(isHandAdjustedConsumption(charge({ sourceAmountCents: null }))).toBe(false);
    // Regra única (consumption-note-routing.ts): itens corrigidos presentes, mesmo vazios, contam como ajuste à mão.
    expect(isHandAdjustedConsumption(charge({ localItems: [] }))).toBe(true);
    expect(lodgingNoteExpectedAmounts(108450, [charge({ localItems: [] })]).lodgingOnlyCents).toBe(100000);
    expect(isHandAdjustedConsumption(charge({ sourceAmountCents: 9000 }))).toBe(true);
    expect(isHandAdjustedConsumption(charge({ source: "manual", sourceAmountCents: 1 }))).toBe(false);
  });

  it("compara com o total (nota antiga, com o consumo junto) ou com o valor sem o consumo (nota só de hospedagem)", () => {
    const expected = { totalCents: 108450, lodgingOnlyCents: 100000 };
    expect(lodgingNoteDiffers({ state: "issued", amountCents: 100000, scope: "lodging_only" }, expected)).toBe(false);
    expect(lodgingNoteDiffers({ state: "issued", amountCents: 100000, scope: "total" }, expected)).toBe(true);
    expect(lodgingNoteDiffers({ state: "issued", amountCents: 108450, scope: "total" }, expected)).toBe(false);
    expect(lodgingNoteDiffers({ state: "issued", amountCents: 108450 }, expected)).toBe(false);
    expect(lodgingNoteDiffers({ state: "issued", amountCents: 108450, scope: "lodging_only" }, expected)).toBe(true);
  });

  it("falha fechada: sem os dois valores em mãos, ou sem nota emitida, não acusa diferença", () => {
    const expected = { totalCents: 108450, lodgingOnlyCents: 100000 };
    expect(lodgingNoteDiffers(null, expected)).toBe(false);
    expect(lodgingNoteDiffers({ state: "issued", amountCents: 1 }, null)).toBe(false);
    expect(lodgingNoteDiffers({ state: "issued" }, expected)).toBe(false);
    expect(lodgingNoteDiffers({ state: "issued", amountCents: 1, scope: "lodging_only" }, { totalCents: 108450, lodgingOnlyCents: null })).toBe(false);
    for (const state of ["pending", "processing", "rejected", "cancelled", "unavailable"])
      expect(lodgingNoteDiffers({ state, amountCents: 1, scope: "total" }, expected)).toBe(false);
  });
});
