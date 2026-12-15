import { describe, expect, it } from "vitest";
import {
  activeFilterCount, clampPage, parseTransactionsQuery, situationTotals, receiptMatchesSearch, transactionsHref, transactionsSections, viewChange,
} from "./transactions-view";

const categories = [
  { code: "resgate_aplicacao", direction: "credit" as const },
  { code: "energia", direction: "debit" as const },
];
const parse = (raw: Record<string, string>) => parseTransactionsQuery(raw, categories);

describe("parseTransactionsQuery", () => {
  it("sem nada na URL mostra tudo, sem período", () => {
    const query = parse({});
    expect(query).toMatchObject({ view: "all", month: null, dateFrom: null, dateTo: null, situation: null, category: null, search: "", page: 1 });
    expect(transactionsSections(query)).toEqual({ receipts: true, statementOnly: true, out: true, receiptsNeedScan: false });
  });
  it("mês rápido vira primeiro e último dia e ignora de/até", () => {
    expect(parse({ month: "2026-02", dateFrom: "2025-01-01" })).toMatchObject({ month: "2026-02", dateFrom: "2026-02-01", dateTo: "2026-02-28" });
    expect(parse({ month: "2026-13", dateFrom: "2026-01-10", dateTo: "2026-01-20" })).toMatchObject({ month: null, dateFrom: "2026-01-10", dateTo: "2026-01-20" });
  });
  it("de/até de um mês inteiro contam como o mês rápido", () => {
    expect(parse({ dateFrom: "2026-02-01", dateTo: "2026-02-28" }).month).toBe("2026-02");
    expect(parse({ dateFrom: "2026-02-01", dateTo: "2026-02-27" }).month).toBeNull();
  });
  it("ignora datas que não existem e intervalo invertido", () => {
    expect(parse({ dateFrom: "2026-02-30", dateTo: "x" })).toMatchObject({ dateFrom: null, dateTo: null });
    expect(parse({ dateFrom: "2026-03-10", dateTo: "2026-03-01" })).toMatchObject({ dateFrom: null, dateTo: "2026-03-01" });
  });
  it("a situação escolhe o lado", () => {
    expect(parse({ situation: "without" })).toMatchObject({ view: "in", situation: "without" });
    expect(parse({ view: "in", situation: "open" })).toMatchObject({ view: "out", situation: "open" });
    expect(parse({ situation: "matched" })).toMatchObject({ view: "all", situation: null });
  });
  it("a categoria escolhe o lado e só vale se existir", () => {
    expect(parse({ category: "energia" })).toMatchObject({ view: "out", category: "energia" });
    expect(parse({ category: "resgate_aplicacao" })).toMatchObject({ view: "in", category: "resgate_aplicacao" });
    expect(parse({ category: "sem_classificacao" })).toMatchObject({ view: "out", category: "sem_classificacao" });
    expect(parse({ category: "inventada" })).toMatchObject({ view: "all", category: null });
    expect(parse({ category: "DROP TABLE" })).toMatchObject({ category: null });
  });
  it("filtros de lados diferentes: vale a situação e o resto sai", () => {
    expect(parse({ situation: "without", category: "energia", method: "pix" })).toMatchObject({ view: "in", category: null, method: "pix" });
    expect(parse({ situation: "classified", category: "sem_classificacao" })).toMatchObject({ view: "out", category: null });
    expect(parse({ situation: "open", method: "pix", status: "reconciled" })).toMatchObject({ view: "out", method: null, status: null });
    expect(parse({ situation: "with", category: "resgate_aplicacao" })).toMatchObject({ situation: "with", category: null });
  });
  it("forma e andamento são das entradas do sistema", () => {
    const query = parse({ method: "pix" });
    expect(query).toMatchObject({ view: "in", method: "pix" });
    expect(transactionsSections(query)).toMatchObject({ receipts: true, statementOnly: false, out: false });
    expect(parse({ method: "cheque", status: "nope" })).toMatchObject({ view: "all", method: null, status: null });
  });
  it("Só no extrato esconde as entradas do sistema", () => {
    expect(transactionsSections(parse({ situation: "statement_only" }))).toMatchObject({ receipts: false, statementOnly: true, out: false });
    expect(transactionsSections(parse({ category: "resgate_aplicacao" }))).toMatchObject({ receipts: false, statementOnly: true });
  });
  it("situação no extrato ou busca pedem a leitura filtrada das entradas", () => {
    expect(transactionsSections(parse({ situation: "cash" }))).toMatchObject({ receipts: true, statementOnly: false, receiptsNeedScan: true });
    expect(transactionsSections(parse({ q: "maria" }))).toMatchObject({ receipts: true, statementOnly: true, out: true, receiptsNeedScan: true });
    expect(transactionsSections(parse({ view: "out", q: "maria" }))).toMatchObject({ receipts: false, receiptsNeedScan: false });
  });
  it("uma entrada só: os outros filtros deixam de valer", () => {
    const id = "0b0e3f0a-6a55-4d0c-9a51-3c1f1f3d2a10";
    const query = parse({ receiptId: id, registered: "1", view: "out", situation: "open", month: "2026-02" });
    expect(query).toMatchObject({ view: "in", receiptId: id, registered: true, situation: null, month: null });
    expect(transactionsSections(query)).toEqual({ receipts: true, statementOnly: false, out: false, receiptsNeedScan: false });
    expect(parse({ receiptId: "abc" }).receiptId).toBeNull();
  });
  it("limpa a busca e as páginas", () => {
    expect(parse({ q: "  maria (teste)%  ", page: "0", outPage: "3", statementPage: "x" })).toMatchObject({ search: "maria (teste)%", page: 1, outPage: 3, statementPage: 1 });
  });
});

describe("um movimento do extrato", () => {
  const id = "7633ac64-f61c-47ea-ac87-a9f92075906d";
  it("mostra só ele, e trocar de lado volta para a lista", () => {
    const query = parse({ entryId: id, view: "out", situation: "open" });
    expect(query).toMatchObject({ entryId: id, receiptId: null, situation: null });
    expect(transactionsSections(query)).toEqual({ receipts: false, statementOnly: false, out: false, receiptsNeedScan: false });
    expect(transactionsHref(query)).toBe(`/financeiro/transacoes?entryId=${id}`);
    expect(transactionsHref(query, viewChange(query, "out"))).toBe("/financeiro/transacoes?view=out");
    expect(parse({ entryId: "abc" }).entryId).toBeNull();
  });
});

describe("pendentes e conciliadas", () => {
  it("vale nos dois lados e continua ao trocar de lado", () => {
    expect(parse({ situation: "pending" })).toMatchObject({ view: "all", situation: "pending" });
    const out = parse({ view: "out", situation: "done" });
    expect(out).toMatchObject({ view: "out", situation: "done" });
    expect(viewChange(out, "in")).toMatchObject({ view: "in", situation: "done" });
    expect(transactionsSections(parse({ view: "in", situation: "pending" }))).toEqual({ receipts: true, statementOnly: true, out: false, receiptsNeedScan: true });
  });
  it("soma o que falta e o que já está resolvido em cada lado", () => {
    const line = (count: number, cents: number) => ({ count, cents });
    const summary = { receipts: { withBank: line(3, 300), withoutBank: line(2, 200), cash: line(1, 50) },
      statement: { creditsMatched: line(3, 300), creditsOnlyInStatement: line(5, 500), creditsPending: line(4, 400), creditsOpen: line(1, 10), debitsClassified: line(2, -20), debitsOpen: line(6, -60) } };
    expect(situationTotals("in", summary).pending).toEqual([{ label: "No sistema", ...line(2, 200) }, { label: "No banco", ...line(5, 410) }]);
    expect(situationTotals("in", summary).done).toEqual([{ label: "No sistema", ...line(4, 350) }, { label: "No banco", ...line(4, 400) }]);
    expect(situationTotals("out", summary).all).toEqual([{ label: "No banco", ...line(8, 80) }]);
    expect(situationTotals("all", summary).pending.map(item => [item.label, item.cents])).toEqual([["No sistema", 200], ["Entradas do banco", 410], ["Saídas do banco", 60]]);
  });
  it("busca por valor chega inteira, com a vírgula", () => {
    expect(parse({ q: " 150,35 " }).search).toBe("150,35");
    expect(receiptMatchesSearch({ code: "REC-1", description: null, amountCents: 15_035 }, parse({ q: "R$ 150,35" }).search)).toBe(true);
  });
  it("categoria que nunca está na situação escolhida: vale a categoria", () => {
    expect(parse({ view: "out", situation: "pending", category: "energia" })).toMatchObject({ view: "out", situation: null, category: "energia" });
  });
});

describe("transactionsHref", () => {
  it("escreve só o que não é padrão", () => {
    expect(transactionsHref(parse({}))).toBe("/financeiro/transacoes");
    expect(transactionsHref(parse({ month: "2026-02", situation: "open", q: "luz" })))
      .toBe("/financeiro/transacoes?view=out&month=2026-02&situation=open&q=luz");
  });
  it("mudar filtro volta para a primeira página; mudar a página mantém as outras", () => {
    const query = parse({ page: "3", outPage: "2" });
    expect(transactionsHref(query, { month: "2026-01" })).toBe("/financeiro/transacoes?month=2026-01");
    expect(transactionsHref(query, { outPage: 4 })).toBe("/financeiro/transacoes?page=3&outPage=4");
  });
  it("trocar de lado tira os filtros do outro lado", () => {
    const query = parse({ situation: "without", method: "pix", month: "2026-02" });
    expect(transactionsHref(query, viewChange(query, "out"))).toBe("/financeiro/transacoes?view=out&month=2026-02");
    expect(transactionsHref(query, viewChange(query, "in"))).toBe("/financeiro/transacoes?view=in&month=2026-02&situation=without&method=pix");
    expect(transactionsHref(query, viewChange(query, "all"))).toBe("/financeiro/transacoes?month=2026-02");
  });
  it("link de uma entrada só", () => {
    const id = "0b0e3f0a-6a55-4d0c-9a51-3c1f1f3d2a10";
    expect(transactionsHref(parse({ receiptId: id, registered: "1" }))).toBe(`/financeiro/transacoes?receiptId=${id}&registered=1`);
    expect(transactionsHref(parse({ receiptId: id }), viewChange(parse({ receiptId: id }), "all"))).toBe("/financeiro/transacoes");
  });
});

describe("apoio", () => {
  it("conta os filtros além do período rápido e do lado", () => {
    expect(activeFilterCount(parse({ month: "2026-02", view: "in" }))).toBe(0);
    expect(activeFilterCount(parse({ dateFrom: "2026-02-01", situation: "cash", q: "ana" }))).toBe(3);
  });
  it("busca em entrada do sistema por código, descrição sem acento ou valor", () => {
    const receipt = { code: "REC-000123", description: "Depósito João", amountCents: 15000 };
    expect(receiptMatchesSearch(receipt, "")).toBe(true);
    expect(receiptMatchesSearch(receipt, "rec-000123")).toBe(true);
    expect(receiptMatchesSearch(receipt, "joao")).toBe(true);
    expect(receiptMatchesSearch(receipt, "150,00")).toBe(true);
    expect(receiptMatchesSearch(receipt, "R$ 150")).toBe(true);
    expect(receiptMatchesSearch(receipt, "151")).toBe(false);
    expect(receiptMatchesSearch({ ...receipt, description: null }, "maria")).toBe(false);
  });
  it("página dentro do que existe", () => {
    expect(clampPage(9, 120, 50)).toEqual({ page: 3, pages: 3 });
    expect(clampPage(1, 0, 50)).toEqual({ page: 1, pages: 1 });
  });
});
