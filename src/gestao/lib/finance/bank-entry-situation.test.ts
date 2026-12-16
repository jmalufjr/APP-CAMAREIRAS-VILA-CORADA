import { describe, expect, it } from "vitest";
import {
  bankDirection, bankSituation, canSelectMore, cleanSearch, dayDistance, differenceLimitCents, matchDifference, matchShape,
  payerName, proximity, rankCandidates, receiptBankState, samePerson, referenceFor, searchAmountCents, searchAmountRange, searchesText, situationFilterLabel, situationFiltersFor, situationLabel,
} from "./bank-entry-situation";

describe("busca por valor", () => {
  it("sem centavos vale o real inteiro; com centavos é exato", () => {
    expect(searchAmountRange("150")).toEqual({ from: 15_000, to: 15_099 });
    expect(searchAmountRange("150,")).toEqual({ from: 15_000, to: 15_099 });
    expect(searchAmountRange("1.500")).toEqual({ from: 150_000, to: 150_099 });
    expect(searchAmountRange("R$ 150,35")).toEqual({ from: 15_035, to: 15_035 });
    expect(searchAmountRange("150.35")).toEqual({ from: 15_035, to: 15_035 });
    expect(searchAmountRange("maria")).toBeNull();
  });
  it("valor curto não procura em texto; documento comprido procura", () => {
    expect([searchesText("150"), searchesText("150,35"), searchesText("12345678901"), searchesText("maria")]).toEqual([false, false, true, true]);
  });
});

describe("situação do movimento do extrato", () => {
  it("entrada: conciliada, classificada ou em aberto", () => {
    expect(bankSituation({ amountCents: 100, matchedAt: "2026-08-02T10:00:00Z", categoryCode: null })).toBe("matched");
    expect(bankSituation({ amountCents: 100, matchedAt: null, categoryCode: "resgate_aplicacao" })).toBe("classified");
    expect(bankSituation({ amountCents: 100, matchedAt: null, categoryCode: null })).toBe("open");
  });
  it("categoria que ainda espera a entrada do sistema continua a conciliar", () => {
    for (const categoryCode of ["consumo_hospede", "hospedagem_sem_lancamento", "repasse_ota_pendente", "entrada_a_identificar"]) {
      expect(bankSituation({ amountCents: 100, matchedAt: null, categoryCode })).toBe("open");
      expect(bankSituation({ amountCents: 100, matchedAt: "2026-08-02T10:00:00Z", categoryCode })).toBe("matched");
    }
    for (const categoryCode of ["pix_devolvido", "estorno", "repasse_ota_anterior", "outra_entrada", "aporte_socios"])
      expect(bankSituation({ amountCents: 100, matchedAt: null, categoryCode })).toBe("classified");
  });
  it("nomes: entrada se concilia, saída se classifica", () => {
    expect([situationLabel("credit", "open"), situationLabel("credit", "classified"), situationLabel("credit", "matched")]).toEqual(["Pendente", "Não precisa conciliar", "Conciliada"]);
    expect([situationLabel("debit", "open"), situationLabel("debit", "classified")]).toEqual(["Pendente", "Classificada"]);
    expect(situationFilterLabel("credit", "open")).toBe("Pendentes");
    expect(situationFilterLabel("debit", "open")).toBe("Pendentes");
  });
  it("saída: só classificada ou em aberto", () => {
    expect(bankSituation({ amountCents: -100, matchedAt: null, categoryCode: "energia" })).toBe("classified");
    expect(bankSituation({ amountCents: -100, matchedAt: null, categoryCode: null })).toBe("open");
    expect(bankSituation({ amountCents: -100, matchedAt: "2026-08-02T10:00:00Z", categoryCode: null })).toBe("open");
    expect(situationFiltersFor("debit")).toEqual(["open", "classified", "all"]);
    expect(situationFiltersFor("credit")).toContain("matched");
  });
  it("sentido pelo sinal do valor", () => {
    expect(bankDirection(1)).toBe("credit");
    expect(bankDirection(-1)).toBe("debit");
  });
});

describe("entrada do sistema × extrato", () => {
  it("com extrato, sem extrato e dinheiro", () => {
    expect(receiptBankState({ method: "pix", matched: true })).toBe("with");
    expect(receiptBankState({ method: "pix", matched: false, accountKind: "bank" })).toBe("without");
    expect(receiptBankState({ method: "cash", matched: false, accountKind: "bank" })).toBe("cash");
    expect(receiptBankState({ method: "other", matched: false, accountKind: "cash" })).toBe("cash");
    expect(receiptBankState({ method: "other", matched: false })).toBe("without");
    expect(receiptBankState({ method: "cash", matched: true })).toBe("with");
    // A conta decide: Pix na Conta da Érika (fora do banco) já está resolvido; cartão na conta do cartão espera.
    expect(receiptBankState({ method: "pix", matched: false, accountKind: "other" })).toBe("cash");
    expect(receiptBankState({ method: "credit_card", matched: false, accountKind: "other" })).toBe("cash");
    expect(receiptBankState({ method: "credit_card", matched: false, accountKind: "card" })).toBe("without");
    expect(receiptBankState({ method: "debit_card", matched: false, accountKind: "bank" })).toBe("without");
  });
});

describe("dinheiro e devolução", () => {
  it("dinheiro da Stays e do consumo entra como outro, com a marca na descrição", () => {
    for (const description of ["Dinheiro (Stays)", "Consumo bar/frigobar pago à camareira Ana em 01/12/2026 às 09:53 · dinheiro · conta 2b03a6af"])
      expect(receiptBankState({ method: "other", description, matched: false, accountKind: "bank" })).toBe("cash");
    for (const description of ["Consumo bar/frigobar pago à camareira Ana em 01/12/2026 às 09:53 · cartão de crédito · conta 2b03a6af", "Stays · pagamento 736c7e", "Cliente disse que paga em dinheiro", null])
      expect(receiptBankState({ method: "other", description, matched: false, accountKind: "bank" })).toBe("without");
    expect(receiptBankState({ method: "pix", description: "Dinheiro (Stays)", matched: false, accountKind: "bank" })).toBe("without");
    expect(receiptBankState({ method: "other", description: "Dinheiro (Stays)", matched: true, accountKind: "bank" })).toBe("with");
  });
  it("mesma pessoa mesmo com o nome cortado pelo banco", () => {
    expect(samePerson("GABRIELA NERY REYNAUD SCHAEFER", "Gabriela Nery Reynaud Sch")).toBe(true);
    expect(samePerson("JOÃO DA SILVA", "Joao Da")).toBe(true);
    expect(samePerson("MARIA SILVA", "MARIA SOUZA")).toBe(false);
    expect(samePerson("MARIA", "MARIA")).toBe(false);
    expect(samePerson(null, "MARIA SILVA")).toBe(false);
  });
});

describe("nome do pagador", () => {
  it("pega o nome no fim do detalhe", () => {
    expect(payerName("Pix - Recebido · 02/08 10:15 12345678901 MARIA DA SILVA")).toBe("MARIA DA SILVA");
    expect(payerName("TED-Crédito em Conta · 755 1234 00012345678 João D'Ávila-Souza")).toBe("João D'Ávila-Souza");
    expect(payerName("Pix - Recebido · 02/08 10:15 12.345.678/0001-90 BOOKING.COM BRASIL LTDA.")).toBe("BOOKING.COM BRASIL LTDA.");
    expect(payerName("Transferência recebida · 10/09 · 1234-5 ANA")).toBe("ANA");
  });
  it("sem nome reconhecível devolve null", () => {
    expect(payerName("Tarifa Pacote de Serviços")).toBeNull();
    expect(payerName("Pix - Recebido · 02/08 10:15 12345678901")).toBeNull();
    expect(payerName("Depósito · 000123")).toBeNull();
    expect(payerName("Pix · 10/09 AB")).toBeNull();
    expect(payerName("")).toBeNull();
  });
});

describe("formato do grupo de conciliação", () => {
  it("aceita N↔1 e 1↔N, nunca N↔N", () => {
    expect(matchShape(1, 1)).toBe("ok");
    expect(matchShape(3, 1)).toBe("ok");
    expect(matchShape(1, 4)).toBe("ok");
    expect(matchShape(2, 2)).toBe("many_to_many");
    expect(matchShape(0, 1)).toBe("empty");
    expect(matchShape(1, 0)).toBe("empty");
    expect(matchShape(21, 1)).toBe("too_many");
    expect(matchShape(1, 51)).toBe("too_many");
  });
  it("diz se ainda dá para marcar mais um", () => {
    expect(canSelectMore("entry", 0, 5)).toBe(true);
    expect(canSelectMore("entry", 1, 2)).toBe(false);
    expect(canSelectMore("entry", 1, 1)).toBe(true);
    expect(canSelectMore("entry", 20, 1)).toBe(false);
    expect(canSelectMore("receipt", 3, 0)).toBe(true);
    expect(canSelectMore("receipt", 3, 1)).toBe(false);
    expect(canSelectMore("receipt", 1, 49)).toBe(true);
    expect(canSelectMore("receipt", 1, 50)).toBe(false);
  });
});

describe("limite de diferença", () => {
  it("é o maior entre R$ 100,00 e 20% do banco, com divisão inteira", () => {
    expect(differenceLimitCents(10_000)).toBe(10_000);
    expect(differenceLimitCents(50_000)).toBe(10_000);
    expect(differenceLimitCents(50_005)).toBe(10_001);
    expect(differenceLimitCents(50_004)).toBe(10_000);
    expect(differenceLimitCents(123_457)).toBe(24_691);
  });
  it("diferença = banco − sistema, com estado", () => {
    expect(matchDifference([30_000, 20_000], [50_000])).toMatchObject({ bankCents: 50_000, systemCents: 50_000, differenceCents: 0, state: "exact" });
    expect(matchDifference([50_000], [45_000])).toMatchObject({ differenceCents: 5_000, limitCents: 10_000, state: "within_limit" });
    expect(matchDifference([50_000], [60_000])).toMatchObject({ differenceCents: -10_000, state: "within_limit" });
    expect(matchDifference([50_000], [60_001])).toMatchObject({ differenceCents: -10_001, state: "over_limit" });
    expect(matchDifference([200_000], [160_000])).toMatchObject({ differenceCents: 40_000, limitCents: 40_000, state: "within_limit" });
    expect(matchDifference([200_000], [159_999])).toMatchObject({ state: "over_limit" });
  });
});

describe("ordenação de sugestões", () => {
  const candidates = [
    { id: "a", amountCents: 50_000, date: "2026-08-20" },
    { id: "b", amountCents: 50_000, date: "2026-08-03" },
    { id: "c", amountCents: 49_000, date: "2026-08-02" },
    { id: "d", amountCents: 80_000, date: "2026-08-02" },
    { id: "e", amountCents: 51_000, date: "2026-07-01" },
    { id: "f", amountCents: 50_000, date: "2026-08-01" },
  ];
  const reference = { amountCents: 50_000, postedOn: "2026-08-02" };
  it("mesmo valor primeiro, depois valor próximo, depois data próxima", () => {
    expect(rankCandidates(candidates, reference).map(item => item.id)).toEqual(["b", "f", "a", "c", "e", "d"]);
    expect(candidates[0].id).toBe("a");
  });
  it("empate em valor e distância: mais recente primeiro", () => {
    expect(rankCandidates([{ id: "x", amountCents: 100, date: "2026-08-01" }, { id: "y", amountCents: 100, date: "2026-08-03" }],
      { amountCents: 100, postedOn: "2026-08-02" }).map(item => item.id)).toEqual(["y", "x"]);
  });
  it("sem referência, mais recentes primeiro", () => {
    expect(rankCandidates(candidates, null).map(item => item.id)).toEqual(["a", "b", "d", "c", "f", "e"]);
  });
  it("Sugestão = mesmo valor e até 10 dias", () => {
    expect(proximity({ amountCents: 50_000, date: "2026-08-12" }, reference)).toEqual({ amountDeltaCents: 0, dayDistance: 10, suggestion: true });
    expect(proximity({ amountCents: 50_000, date: "2026-08-13" }, reference).suggestion).toBe(false);
    expect(proximity({ amountCents: 50_000, date: "2026-07-23" }, reference).suggestion).toBe(true);
    expect(proximity({ amountCents: 50_001, date: "2026-08-02" }, reference).suggestion).toBe(false);
  });
  it("distância em dias atravessa mês e ano", () => {
    expect(dayDistance("2026-08-30", "2026-09-02")).toBe(3);
    expect(dayDistance("2027-01-01", "2026-12-31")).toBe(1);
    expect(Number.isNaN(dayDistance("x", "2026-12-31"))).toBe(true);
  });
  it("vários créditos: soma dos valores e data mais recente", () => {
    expect(referenceFor([{ amountCents: 20_000, postedOn: "2026-08-01" }, { amountCents: 30_000, postedOn: "2026-08-05" }]))
      .toEqual({ amountCents: 50_000, postedOn: "2026-08-05" });
    expect(referenceFor([])).toBeNull();
  });
});

describe("busca", () => {
  it("reconhece valor em reais", () => {
    expect(searchAmountCents("150")).toBe(15_000);
    expect(searchAmountCents("150,5")).toBe(15_050);
    expect(searchAmountCents("1.234,56")).toBe(123_456);
    expect(searchAmountCents("R$ 89,90")).toBe(8_990);
    expect(searchAmountCents("-45,00")).toBe(4_500);
  });
  it("texto, data e código não são valor", () => {
    expect(searchAmountCents("maria")).toBeNull();
    expect(searchAmountCents("02/08")).toBeNull();
    expect(searchAmountCents("REC-000123")).toBeNull();
    expect(searchAmountCents("1.5")).toBeNull();
    expect(searchAmountCents("0")).toBeNull();
    expect(searchAmountCents("")).toBeNull();
  });
  it("limpa o que quebraria o filtro", () => {
    expect(cleanSearch("  maria, (silva)%*  ")).toBe("maria silva");
    expect(cleanSearch("REC-000123")).toBe("REC-000123");
    expect(cleanSearch("a".repeat(120))).toHaveLength(80);
  });
});
