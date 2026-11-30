import { describe, expect, it } from "vitest";
import type { NoteState, ReservationNotesSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import {
  emissionActions, emissionNeed, issuedInvoiceDifferenceCents, lodgingDifferenceCents, lodgingForecastCents, matchesEmissionFilter,
  missingSentence, parseEmissionFilter, parseEmissionPeriod, splitConsumption, summarizeEmission, type EmissionCharge,
} from "./emission-board";

/** Aceita também os estados combinados para a área que o contrato pode ainda não ter (teste, incluído, aguardando). */
function notes(lodging: string, consumption: string, pendingCount = 0, extra: Record<string, unknown> = {}): ReservationNotesSummary {
  return {
    lodging: { state: lodging as NoteState },
    consumption: { state: consumption as NoteState, count: pendingCount, issuedCount: 0, pendingCount, hasTestNote: false, ...extra },
  };
}

const ACCOUNT_A = "00000000-0000-4000-8000-00000000000a";
const ACCOUNT_B = "00000000-0000-4000-8000-00000000000b";
const imported = (accountId: string, amountCents: number, extra: Partial<EmissionCharge> = {}): EmissionCharge =>
  ({ kind: "consumption", source: "consumption_api", status: "active", amountCents, sourceKey: `consumption-account:${accountId}`, sourceAmountCents: amountCents, localItems: null, ...extra });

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

  it("nota de teste nunca conta como emitida nem como pendência a resolver; fica marcada à parte", () => {
    const test = emissionNeed(notes("issued", "test"));
    expect(test).toMatchObject({ consumption: false, consumptionAccounts: 0, problems: 0, test: true });
    expect(matchesEmissionFilter(test, "pendentes")).toBe(false);
    // A leitura também pode avisar por um campo, mantendo o estado real da conta.
    const flagged = emissionNeed(notes("issued", "pending", 1, { hasTestNote: true }));
    expect(flagged).toMatchObject({ consumption: true, consumptionAccounts: 1, test: true });
    expect(summarizeEmission([test, flagged, emissionNeed(notes("issued", "issued"))]).testNotes).toBe(2);
  });

  it("consumo já incluído na nota de hospedagem e conta aguardando pagamento não são nota a emitir", () => {
    for (const state of ["included_in_lodging", "awaiting_payment", "not_applicable"]) {
      const need = emissionNeed(notes("issued", state, 0));
      expect(need, state).toMatchObject({ consumption: false, consumptionAccounts: 0, problems: 0, unknown: false, test: false });
      expect(matchesEmissionFilter(need, "consumo"), state).toBe(false);
      expect(missingSentence(need), state).toBe("Nada pendente");
    }
    // Um estado que esta tela não conhece também nunca vira "falta emitir".
    expect(emissionNeed(notes("estado_novo", "outro_estado"))).toMatchObject({ lodging: false, consumption: false, problems: 0 });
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
    expect(summary).toEqual({ reservations: 5, lodgingMissing: 1, consumptionAccountsMissing: 3, problemNotes: 2, unknown: 1, testNotes: 0 });
    expect(summarizeEmission([])).toEqual({ reservations: 0, lodgingMissing: 0, consumptionAccountsMissing: 0, problemNotes: 0, unknown: 0, testNotes: 0 });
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

describe("onde o consumo sai e quanto a nota de hospedagem leva", () => {
  const charges: EmissionCharge[] = [
    { kind: "lodging", source: "stays", status: "active", amountCents: 100000 },
    imported(ACCOUNT_A, 5000),
    imported(ACCOUNT_B, 3000, { sourceAmountCents: 3500 }),                          // valor corrigido à mão
    imported("00000000-0000-4000-8000-00000000000c", 2000, { localItems: [{ id: "x" }] }), // itens ajustados à mão
    imported("00000000-0000-4000-8000-00000000000d", 900, { status: "cancelled" }),
    { kind: "consumption", source: "manual", status: "active", amountCents: 1500 },     // lançado à mão, sem itens
  ];

  it("todo consumo sai em nota de consumo: o ajustado à mão e o lançado à mão também (pendentes), nunca na hospedagem", () => {
    expect(splitConsumption(charges)).toEqual({ ownNoteCents: 11500, adjustedCents: 5000, manualCents: 1500, consumptionCents: [5000, 3000, 2000, 1500],
      accountIds: [ACCOUNT_A, ACCOUNT_B, "00000000-0000-4000-8000-00000000000c"] });
    expect(splitConsumption([])).toEqual({ ownNoteCents: 0, adjustedCents: 0, manualCents: 0, consumptionCents: [], accountIds: [] });
    // Regra única (consumption-note-routing.ts): itens corrigidos presentes, mesmo vazios, contam como ajuste à mão.
    expect(splitConsumption([imported(ACCOUNT_A, 700, { localItems: [] })])).toEqual({ ownNoteCents: 700, adjustedCents: 700, manualCents: 0,
      consumptionCents: [700], accountIds: [ACCOUNT_A] });
    // Duas cobranças da mesma conta não viram duas contas; chave fora do padrão não vira conta.
    expect(splitConsumption([imported(ACCOUNT_A, 100), imported(ACCOUNT_A.toUpperCase(), 200), imported("x", 300, { sourceKey: "outra-coisa" })]))
      .toMatchObject({ ownNoteCents: 600, adjustedCents: 0, accountIds: [ACCOUNT_A] });
  });

  it("valor previsto da nota de hospedagem: só diárias + extras, com a nota de consumo ligada, em teste ou desligada", () => {
    const split = splitConsumption(charges);
    expect(lodgingForecastCents(111500, split, true)).toBe(100000);
    expect(lodgingForecastCents(111500, split, false)).toBe(100000);
    expect(lodgingForecastCents(111500, split)).toBe(100000);
  });

  it("aviso de diferença: nota emitida menor ou maior que o valor de hoje, conforme o que ela cobria", () => {
    const split = splitConsumption(charges);
    // Nota antiga, com o consumo dentro: compara com o total. Entrou um extra de R$ 200 depois.
    expect(lodgingDifferenceCents({ state: "issued", amountCents: 100000, scope: "total" }, 120000, split)).toBe(20000);
    expect(lodgingDifferenceCents({ state: "issued", amountCents: 120000, scope: "total" }, 120000, split)).toBe(0);
    // Nota só de hospedagem: o consumo não é diferença.
    expect(lodgingDifferenceCents({ state: "issued", amountCents: 100000, scope: "lodging_only" }, 111500, split)).toBe(0);
    // Nota só de hospedagem ANTIGA, que saiu levando parte do consumo pela regra antiga: também não é diferença.
    expect(lodgingDifferenceCents({ state: "issued", amountCents: 106500, scope: "lodging_only" }, 111500, split)).toBe(0);
    expect(lodgingDifferenceCents({ state: "issued", amountCents: 111500, scope: "lodging_only" }, 111500, split)).toBe(0);
    // Nota NOVA (pelo texto e pela data gravados nela) com esse mesmo valor: é diferença, ela não levou consumo nenhum.
    expect(lodgingDifferenceCents({ state: "issued", amountCents: 106500, scope: "lodging_only", oldRule: false }, 111500, split)).toBe(-6500);
    expect(lodgingDifferenceCents({ state: "issued", amountCents: 106500, scope: "lodging_only", oldRule: true }, 111500, split)).toBe(0);
    // Diárias que mudaram depois da emissão: diferença.
    expect(lodgingDifferenceCents({ state: "issued", amountCents: 99000, scope: "lodging_only" }, 111500, split)).toBe(1000);
    expect(lodgingDifferenceCents({ state: "issued", amountCents: 130000, scope: "lodging_only" }, 111500, split)).toBe(-30000);
    // Sem dados confiáveis, sem nota emitida ou sem saber o que a nota cobria: não afirma nada.
    expect(lodgingDifferenceCents({ state: "issued", amountCents: 100000, scope: "total" }, null, split)).toBeNull();
    expect(lodgingDifferenceCents({ state: "pending" }, 120000, split)).toBeNull();
    expect(lodgingDifferenceCents({ state: "cancelled", amountCents: 100000, scope: "total" }, 120000, split)).toBeNull();
    expect(lodgingDifferenceCents({ state: "issued", amountCents: 100000 }, 120000, split)).toBeNull();
  });

  it("na tela de uma reserva a diferença usa o valor recalculado pelo servidor", () => {
    const current = { scope: "lodging_only", amountCents: 100000, stayTotalCents: 111500 };
    expect(issuedInvoiceDifferenceCents({ status: "issued", amountCents: 100000, scope: "total" }, current)).toBe(11500);
    expect(issuedInvoiceDifferenceCents({ status: "issued", amountCents: 100000, scope: "lodging_only" }, current)).toBe(0);
    expect(issuedInvoiceDifferenceCents({ status: "issued", amountCents: 98000, scope: "lodging_only" }, current)).toBe(2000);
    // Com o valor esperado da nota já gravada (getInvoiceEditor), é ele que vale: nota antiga com consumo dentro não é diferença.
    expect(issuedInvoiceDifferenceCents({ status: "issued", amountCents: 106500, scope: "lodging_only" }, { ...current, expectedCents: 106500 })).toBe(0);
    // Nota só de hospedagem e regra de hoje diferente: não há como comparar.
    expect(issuedInvoiceDifferenceCents({ status: "issued", amountCents: 100000, scope: "lodging_only" }, { ...current, scope: "total" })).toBeNull();
    expect(issuedInvoiceDifferenceCents({ status: "draft", amountCents: 100000, scope: "total" }, current)).toBeNull();
  });
});

describe("botões da linha de Emitir notas", () => {
  const admin = { canWrite: true, testEnvironment: false, hasAccounts: true };

  it("cada pendência tem o seu botão; sem pendência não há botão", () => {
    expect(emissionActions(notes("pending", "pending", 1), admin)).toEqual({ lodging: true, consumption: true, consumptionIsTest: false });
    expect(emissionActions(notes("issued", "rejected", 1), admin)).toMatchObject({ lodging: false, consumption: true });
    expect(emissionActions(notes("cancelled", "not_applicable"), admin)).toMatchObject({ lodging: true, consumption: false });
    expect(emissionActions(notes("issued", "issued"), admin)).toMatchObject({ lodging: false, consumption: false });
  });

  it("fechado por padrão: quem só consulta, leitura indisponível ou nota sem resposta não emitem", () => {
    expect(emissionActions(notes("pending", "pending", 1), { ...admin, canWrite: false })).toMatchObject({ lodging: false, consumption: false });
    expect(emissionActions(notes("unavailable", "unavailable"), admin)).toMatchObject({ lodging: false, consumption: false });
    expect(emissionActions(notes("processing", "processing"), admin)).toMatchObject({ lodging: false, consumption: false });
  });

  it("consumo incluído na hospedagem, aguardando pagamento ou só com nota de teste não oferece emissão de verdade", () => {
    for (const state of ["included_in_lodging", "awaiting_payment", "test"])
      expect(emissionActions(notes("issued", state), admin).consumption, state).toBe(false);
  });

  it("em teste o botão avisa que é teste e deixa experimentar sem mexer na nota de hospedagem", () => {
    const testing = { canWrite: true, testEnvironment: true, hasAccounts: true };
    expect(emissionActions(notes("issued", "included_in_lodging"), testing)).toEqual({ lodging: false, consumption: true, consumptionIsTest: true });
    // Já existe nota de teste, não há conta do aplicativo ou a conta ainda não foi paga: nada a experimentar.
    expect(emissionActions(notes("issued", "included_in_lodging", 0, { hasTestNote: true }), testing).consumption).toBe(false);
    expect(emissionActions(notes("issued", "included_in_lodging"), { ...testing, hasAccounts: false }).consumption).toBe(false);
    expect(emissionActions(notes("issued", "awaiting_payment"), testing).consumption).toBe(false);
    expect(emissionActions(notes("issued", "included_in_lodging"), { ...testing, canWrite: false }).consumption).toBe(false);
  });
});

describe("tela de uma reserva: por que a nota de hospedagem não abriu", () => {
  it("reserva cancelada ou sem valor é definitivo: frase própria, sem pedir para tentar de novo", async () => {
    const { selectedInvoiceFailure } = await import("./emission-board");
    expect(selectedInvoiceFailure("INVOICE_NOT_APPLICABLE")).toMatchObject({ retry: false, title: "Esta reserva não tem nota de hospedagem a emitir" });
    expect(selectedInvoiceFailure("INVOICE_NO_AMOUNT")).toMatchObject({ retry: false, title: "Esta reserva não tem valor para nota de hospedagem" });
    for (const code of ["INVOICE_NOT_APPLICABLE", "INVOICE_NO_AMOUNT"]) expect(selectedInvoiceFailure(code).text).not.toMatch(/tentar de novo|Atualize/);
    // falha de leitura continua pedindo nova tentativa
    for (const code of ["SOURCE_UNAVAILABLE", "TOTAL_UNAVAILABLE", "FISCAL_UNAVAILABLE", ""])
      expect(selectedInvoiceFailure(code)).toMatchObject({ retry: true, title: "Não foi possível conferir os valores desta reserva" });
  });
});
