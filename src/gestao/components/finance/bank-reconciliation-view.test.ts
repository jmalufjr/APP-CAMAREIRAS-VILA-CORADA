import { describe, expect, it } from "vitest";
import {
  amountSearch, candidatesQuery, categoryFilterApplies, categoryFits, classifyBody, classifyDraftError, classifyInterruption, classifyNotice, creditProgress, debitProgress, differenceExplanation, entriesQuery, entryPickState, money, parseReconciliationQuery, plural, progressHeadline, receiptPickState, reconciliationHref, selectionPlan, sideRule, signedMoney, toggled, findPair, pairHint, similarIds,
} from "./bank-reconciliation-view";

const line = (count: number, cents: number) => ({ count, cents });
const entry = (id: string, amountCents: number, situation: "open" | "matched" | "classified" = "open") =>
  ({ id, amountCents, postedOn: "2026-08-10", situation });
const receipt = (id: string, amountCents: number, matched = false) => ({ id, amountCents, matched });

describe("formatação", () => {
  it("valores em reais com sinal", () => {
    expect(money(123456)).toBe("R$ 1.234,56");
    expect(signedMoney(1500)).toBe("+R$ 15,00");
    expect(signedMoney(-1500)).toBe("−R$ 15,00");
    expect(signedMoney(0)).toBe("R$ 0,00");
    expect(plural(1, "crédito", "créditos")).toBe("1 crédito");
    expect(plural(3, "crédito", "créditos")).toBe("3 créditos");
  });
});

describe("andamento", () => {
  it("entradas: conciliadas + classificadas sobre o total, em quantidade e em valor", () => {
    const bar = creditProgress({ open: line(5, 50_000), matched: line(12, 300_000), classified: line(3, 50_000), total: line(20, 400_000) });
    expect(bar.resolvedCount).toBe(15);
    expect(bar.percentByCount).toBe(75);
    expect(bar.percentByCents).toBe(87);
    expect(bar.segments).toEqual([{ key: "matched", percent: 60 }, { key: "classified", percent: 15 }]);
    expect(progressHeadline(bar, { one: "entrada", many: "entradas" })).toBe("75% resolvido");
  });
  it("só mostra 100% quando não sobra nada", () => {
    const bar = creditProgress({ open: line(1, 100), matched: line(999, 99_900), classified: line(0, 0), total: line(1000, 100_000) });
    expect(bar.percentByCount).toBe(99);
    const done = creditProgress({ open: line(0, 0), matched: line(2, 200), classified: line(1, 100), total: line(3, 300) });
    expect(done.percentByCount).toBe(100);
    expect(progressHeadline(done, { one: "entrada", many: "entradas" })).toBe("Tudo resolvido");
  });
  it("extrato vazio não divide por zero", () => {
    const bar = creditProgress({ open: line(0, 0), matched: line(0, 0), classified: line(0, 0), total: line(0, 0) });
    expect(bar.percentByCount).toBeNull();
    expect(bar.segments.every(segment => segment.percent === 0)).toBe(true);
    expect(progressHeadline(bar, { one: "entrada", many: "entradas" })).toBe("Nenhuma entrada no extrato");
  });
  it("saídas: centavos negativos viram positivos", () => {
    const bar = debitProgress({ open: line(3, -30_000), classified: line(1, -10_000), total: line(4, -40_000) });
    expect(bar.totalCents).toBe(40_000);
    expect(bar.resolvedCents).toBe(10_000);
    expect(bar.percentByCount).toBe(25);
    expect(bar.percentByCents).toBe(25);
  });
});

describe("aviso de classificação pendente", () => {
  it("diz que continua a conciliar, antes do motivo dos recusados", () => {
    expect(classifyNotice({ done: 1, total: 1, failed: [] }, "Consumo", true)).toBe("1 movimento classificado como “Consumo”. Continua em Pendentes até ser ligado a uma entrada do sistema.");
    expect(classifyNotice({ done: 2, total: 3, failed: [{ error: "Mudou." }] }, "Consumo", true)).toMatch(/Continuam em Pendentes .* 1 ficou de fora: Mudou\.$/);
    expect(classifyNotice({ done: 0, total: 1, failed: [{ error: "Mudou." }] }, "Consumo", true)).not.toContain("Pendentes");
  });
});

describe("filtros", () => {
  it("filtro de categoria aparece onde pode haver categoria", () => {
    expect(categoryFilterApplies("credit", "classified")).toBe(true);
    expect(categoryFilterApplies("credit", "all")).toBe(true);
    expect(categoryFilterApplies("credit", "open")).toBe(true);
    expect(categoryFilterApplies("debit", "open")).toBe(false);
    expect(categoryFilterApplies("credit", "matched")).toBe(false);
  });
  it("só oferece categoria que pode aparecer na situação escolhida", () => {
    expect(categoryFits("entrada_a_identificar", "credit", "open")).toBe(true);
    expect(categoryFits("entrada_a_identificar", "credit", "classified")).toBe(false);
    expect(categoryFits("resgate_aplicacao", "credit", "open")).toBe(false);
    expect(categoryFits("resgate_aplicacao", "credit", "classified")).toBe(true);
    expect(categoryFits("energia", "debit", "classified")).toBe(true);
    expect(categoryFits("entrada_a_identificar", "credit", "all")).toBe(true);
    expect(categoryFits("entrada_a_identificar", "credit", "matched")).toBe(false);
  });
  it("consulta do extrato", () => {
    const base = { accountId: "a", page: 2, month: "2026-08", direction: "credit" as const, situation: "classified" as const, category: "rendimento", search: "  maria  " };
    expect(entriesQuery(base)).toBe("accountId=a&page=2&direction=credit&situation=classified&month=2026-08&category=rendimento&search=maria");
    expect(entriesQuery({ ...base, situation: "open", month: "", search: "" })).toBe("accountId=a&page=2&direction=credit&situation=open");
    expect(entriesQuery({ ...base, situation: "open", category: "consumo_hospede", month: "", search: "" })).toContain("situation=open&category=consumo_hospede");
    // saída não tem "conciliada": a rota recusaria
    expect(entriesQuery({ ...base, direction: "debit", situation: "matched", month: "", search: "", category: "" })).toContain("situation=all");
  });
  it("consulta das entradas do sistema manda a referência inteira ou nada", () => {
    expect(candidatesQuery({ accountId: "a", page: 1, search: "", reference: null })).toBe("view=candidates&accountId=a&page=1&scope=open");
    expect(candidatesQuery({ accountId: "a", page: 1, search: "", reference: null, scope: "matched", month: "2026-08" })).toBe("view=candidates&accountId=a&page=1&scope=matched&month=2026-08");
    expect(candidatesQuery({ accountId: "a", page: 1, search: "REC", reference: { amountCents: 15_000, postedOn: "2026-08-10" } }))
      .toBe("view=candidates&accountId=a&page=1&scope=open&amountCents=15000&postedOn=2026-08-10&search=REC");
    expect(candidatesQuery({ accountId: "a", page: 1, search: "", reference: { amountCents: 0, postedOn: "2026-08-10" } })).not.toContain("postedOn");
  });
});

describe("seleção", () => {
  it("marca e desmarca sem alterar a lista original", () => {
    const list = [entry("a", 100)];
    expect(toggled(list, entry("b", 200)).map(item => item.id)).toEqual(["a", "b"]);
    expect(toggled(list, entry("a", 100))).toEqual([]);
    expect(list).toHaveLength(1);
  });
  it("vários créditos: só uma entrada do sistema", () => {
    const entries = [entry("a", 100), entry("b", 200)];
    expect(receiptPickState(receipt("r1", 300), entries.length, []).allowed).toBe(true);
    const blocked = receiptPickState(receipt("r2", 50), entries.length, [receipt("r1", 300)]);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toContain("só uma entrada do sistema");
    // a que já está marcada sempre pode ser desmarcada
    expect(receiptPickState(receipt("r1", 300), entries.length, [receipt("r1", 300)])).toEqual({ picked: true, allowed: true, reason: null });
    // o aviso chama os lados pelo nome da tela, nunca por "direita/esquerda" (no celular só um lado aparece)
    expect(sideRule("receipt", 2, 1)).toContain("Desmarque entradas em “No banco”");
    expect(`${sideRule("receipt", 2, 1)}${sideRule("entry", 1, 2)}`).not.toMatch(/direita|esquerda|crédito/);
    expect(sideRule("receipt", 2, 0)).toBeNull();
  });
  it("várias entradas do sistema: só um crédito", () => {
    const blocked = entryPickState("credit", entry("b", 100), [entry("a", 100)], 2);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toContain("só uma entrada do banco");
    expect(entryPickState("credit", entry("b", 100), [entry("a", 100)], 1).allowed).toBe(true);
    expect(sideRule("entry", 1, 2)).toContain("Desmarque entradas");
    expect(sideRule("entry", 1, 2)).toContain("Desmarque entradas em “No sistema”");
    expect(sideRule("entry", 1, 1)).toBeNull();
  });
  it("entrada em dinheiro nunca pode ser marcada", () => {
    const state = receiptPickState({ id: "r9", amountCents: 100, bankState: "cash" }, 1, []);
    expect(state.allowed).toBe(false);
    expect(state.reason).toContain("dinheiro");
  });
  it("conciliada não se marca; classificada pode", () => {
    expect(entryPickState("credit", entry("a", 100, "matched"), [], 0).allowed).toBe(false);
    expect(entryPickState("credit", entry("a", 100, "classified"), [], 0).allowed).toBe(true);
    expect(receiptPickState(receipt("r", 100, true), 1, []).allowed).toBe(false);
  });
  it("limites: 20 créditos, 50 entradas, 100 saídas", () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => entry(`e${index}`, 100));
    expect(entryPickState("credit", entry("x", 100), many(20), 1).reason).toContain("20");
    expect(entryPickState("debit", entry("x", -100), many(99), 0).allowed).toBe(true);
    expect(entryPickState("debit", entry("x", -100), many(100), 0).reason).toContain("100");
    const receipts = Array.from({ length: 50 }, (_, index) => receipt(`r${index}`, 100));
    expect(receiptPickState(receipt("x", 100), 1, receipts).reason).toContain("50");
  });
});

describe("barra de seleção", () => {
  it("nada marcado", () => {
    const plan = selectionPlan("credit", [], []);
    expect(plan.kind).toBe("none");
    expect(plan.canMatch || plan.canClassify).toBe(false);
  });
  it("só banco: pode classificar, ainda não concilia", () => {
    const plan = selectionPlan("credit", [entry("a", 15_000)], []);
    expect(plan).toMatchObject({ kind: "bank_only", canClassify: true, canMatch: false, difference: null });
    expect(plan.bank).toEqual({ count: 1, cents: 15_000 });
  });
  it("só sistema: pede o crédito", () => {
    const plan = selectionPlan("credit", [], [receipt("r", 15_000)]);
    expect(plan).toMatchObject({ kind: "system_only", canClassify: false, canMatch: false });
  });
  it("valores fecham: Conciliar direto", () => {
    const plan = selectionPlan("credit", [entry("a", 10_000), entry("b", 5_000)], [receipt("r", 15_000)]);
    expect(plan).toMatchObject({ kind: "exact", canMatch: true, needsConfirmation: false, matchLabel: "Conciliar", canClassify: false });
    expect(plan.difference?.differenceCents).toBe(0);
  });
  it("diferença dentro do limite: pede confirmação e diz o valor", () => {
    const plan = selectionPlan("credit", [entry("a", 14_500)], [receipt("r", 15_000)]);
    expect(plan).toMatchObject({ kind: "within_limit", canMatch: true, needsConfirmation: true, matchLabel: "Conciliar com diferença de R$ 5,00" });
    expect(plan.hint).toContain("a menos");
    expect(differenceExplanation(plan.difference!)).toContain("R$ 5,00 a menos");
    const over = selectionPlan("credit", [entry("a", 15_500)], [receipt("r", 15_000)]);
    expect(differenceExplanation(over.difference!)).toContain("R$ 5,00 a mais");
  });
  it("diferença acima do limite (20% do banco ou R$ 100): não concilia e explica", () => {
    const plan = selectionPlan("credit", [entry("a", 20_000)], [receipt("r", 31_000)]);
    expect(plan).toMatchObject({ kind: "over_limit", canMatch: false, matchLabel: null });
    expect(plan.hint).toContain("R$ 110,00");
    expect(plan.hint).toContain("R$ 100,00");
    // 20% de R$ 1.000 = R$ 200
    expect(selectionPlan("credit", [entry("a", 100_000)], [receipt("r", 120_000)]).kind).toBe("within_limit");
    expect(selectionPlan("credit", [entry("a", 100_000)], [receipt("r", 120_001)]).kind).toBe("over_limit");
  });
  it("saídas: só classificar", () => {
    expect(selectionPlan("debit", [], []).kind).toBe("none");
    const plan = selectionPlan("debit", [entry("a", -5_000), entry("b", -2_000)], []);
    expect(plan).toMatchObject({ kind: "debits", canClassify: true, canMatch: false });
    expect(plan.bank).toEqual({ count: 2, cents: -7_000 });
  });
});

describe("descontar devolução", () => {
  it("entrou mais do que está no sistema: oferece descontar; com a devolução, os valores fecham", () => {
    const credit = entry("c1", 648_000), receipts = [{ id: "r1", amountCents: 162_000 }, { id: "r2", amountCents: 162_000 }];
    expect(selectionPlan("credit", [credit], receipts)).toMatchObject({ kind: "over_limit", canMatch: false, canDeduct: true, hint: expect.stringContaining("devolvido ao hóspede") });
    expect(selectionPlan("credit", [credit], receipts, [{ id: "d1", amountCents: -324_000 }]))
      .toMatchObject({ kind: "exact", canMatch: true, canDeduct: false, bank: { count: 1, cents: 648_000 }, refunds: { count: 1, cents: 324_000 } });
  });
  it("entrou menos: não há o que descontar", () => {
    expect(selectionPlan("credit", [entry("c1", 50_000)], [{ id: "r1", amountCents: 90_000 }])).toMatchObject({ kind: "over_limit", canDeduct: false });
  });
  it("saída já descontada não pode ser marcada para classificar", () => {
    expect(entryPickState("debit", { ...entry("d1", -324_000, "classified"), refundOf: { id: "c1" } }, [], 0)).toMatchObject({ allowed: false });
  });
});

describe("classificar", () => {
  it("valida como a rota", () => {
    expect(classifyDraftError({ categoryCode: "", note: "", reservationReference: "" })).toBe("Escolha uma categoria.");
    expect(classifyDraftError({ categoryCode: "energia", note: "", reservationReference: "" })).toBeNull();
    expect(classifyDraftError({ categoryCode: "energia", note: "", reservationReference: "Suíte 3" })).toContain("sem acento");
    expect(classifyDraftError({ categoryCode: "energia", note: "", reservationReference: " AB12-C, AB13 " })).toBeNull();
    expect(classifyDraftError({ categoryCode: "energia", note: "x".repeat(301), reservationReference: "" })).toContain("300");
  });
  it("corpo: textos aparados e vazio vira null", () => {
    expect(classifyBody("acc", ["e1", "e2"], { categoryCode: "energia", note: "  conta de luz ", reservationReference: "  " }))
      .toEqual({ accountId: "acc", entryIds: ["e1", "e2"], categoryCode: "energia", note: "conta de luz", reservationReference: null });
  });
  it("aviso com parte recusada", () => {
    expect(classifyNotice({ done: 3, total: 3, failed: [] }, "Energia")).toBe("3 movimentos classificados como “Energia”.");
    expect(classifyInterruption({ done: 3, total: 3, failed: [] })).toBeNull();
    const stopped = classifyInterruption({ done: 40, total: 100, failed: [{ error: "x" }], interrupted: true });
    expect(stopped).toContain("parou no meio");
    expect(stopped).toContain("59 movimentos não foram gravados");
    expect(classifyNotice({ done: 1, total: 2, failed: [{ error: "O movimento do banco mudou de situação. Atualize a página." }] }, "Energia"))
      .toBe("1 movimento classificado como “Energia”. 1 ficou de fora: O movimento do banco mudou de situação. Atualize a página.");
  });
});

describe("abrir a conciliação já no lugar certo", () => {
  const accounts = ["11111111-1111-4111-8111-111111111111"];
  it("monta o link só com o que foge do padrão", () => {
    expect(reconciliationHref()).toBe("/financeiro/conciliacao");
    expect(reconciliationHref({ accountId: accounts[0], direction: "debit", situation: "open", month: "2026-08", search: amountSearch(-12345) }))
      .toBe(`/financeiro/conciliacao?accountId=${accounts[0]}&direction=debit&month=2026-08&q=123%2C45`);
    expect(reconciliationHref({ pane: "system", systemSearch: "REC-000001" })).toBe("/financeiro/conciliacao?sq=REC-000001&pane=system");
    expect(reconciliationHref({ month: "agosto", direction: "debit", pane: "system" })).toBe("/financeiro/conciliacao?direction=debit");
  });
  it("lê a URL e ignora o que é inválido", () => {
    expect(parseReconciliationQuery({}, accounts)).toEqual({ accountId: null, direction: "credit", situation: "open", month: "", search: "", systemSearch: "", pane: "bank" });
    expect(parseReconciliationQuery({ accountId: accounts[0], direction: "debit", situation: "classified", month: "2026-08", q: " 123,45 ", sq: "REC-1", pane: "system" }, accounts))
      .toEqual({ accountId: accounts[0], direction: "debit", situation: "classified", month: "2026-08", search: "123,45", systemSearch: "", pane: "bank" });
    expect(parseReconciliationQuery({ accountId: "outra", direction: "x", situation: "matched", month: "2026-13", sq: ["REC-9", "b"], pane: "system" }, accounts))
      .toEqual({ accountId: null, direction: "credit", situation: "matched", month: "", search: "", systemSearch: "REC-9", pane: "system" });
    // saída não tem "conciliado"
    expect(parseReconciliationQuery({ direction: "debit", situation: "matched" }, accounts).situation).toBe("open");
  });
});

describe("par automático", () => {
  const reference = { amountCents: 15_000, postedOn: "2026-08-10", names: ["MARIA DA SILVA"] };
  const item = (id: string, over: object = {}) => ({ id, amountCents: 15_000, date: "2026-08-09", names: ["Outra Pessoa"], ...over });
  it("uma só de mesmo valor e data próxima: é o par", () => {
    expect(findPair([item("a"), item("b", { amountCents: 15_001 }), item("c", { date: "2026-08-21" })], reference)).toEqual({ pairId: "a", optionIds: ["a"] });
  });
  it("várias iguais: o nome decide; sem nome que separe, a pessoa escolhe", () => {
    expect(findPair([item("a"), item("b", { names: ["Maria da Silva Costa"], date: "2026-08-03" })], reference).pairId).toBe("b");
    expect(findPair([item("a", { date: "2026-08-05" }), item("b")], reference)).toEqual({ pairId: null, optionIds: ["b", "a"] });
    expect(findPair([item("a", { names: ["Maria da Silva"] }), item("b", { names: ["Maria da Silva"] })], reference).pairId).toBeNull();
  });
  it("nenhuma igual, ou busca incompleta: nunca marca sozinho", () => {
    expect(findPair([item("a", { amountCents: 14_900 })], reference)).toEqual({ pairId: null, optionIds: [] });
    expect(findPair([item("a")], reference, false)).toEqual({ pairId: null, optionIds: ["a"] });
  });
  it("parecidas: dentro da diferença aceita e até 30 dias", () => {
    expect(similarIds([item("a", { amountCents: 14_000 }), item("b", { amountCents: 90_000 }), item("c", { date: "2026-01-01" })], reference)).toEqual(["a"]);
  });
  it("frases: somem quando a pessoa marca por conta própria", () => {
    expect(pairHint({ side: "system", outcome: "none", optionIds: [] }, "system_only", 15_000)).toContain("em “No banco”");
    expect(pairHint({ side: "bank", outcome: "manual", optionIds: [] }, "over_limit", 15_000)).toBeNull();
    expect(pairHint(null, "none", 0)).toBeNull();
  });
});
