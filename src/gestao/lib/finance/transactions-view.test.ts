import { describe, expect, it } from "vitest";
import { activeFilterCount, clampPage, financeReportHref, inSituation, parsePeriod, parseTransactionsQuery as parse, receiptMatchesSearch, transactionTotals, transactionsHref } from "./transactions-view";

const id = "0b0e3f0a-6a55-4d0c-9a51-3c1f1f3d2a10";

describe("parseTransactionsQuery", () => {
  it("sem nada na URL mostra tudo, sem período", () => {
    expect(parse({})).toEqual({ flow: "all", month: null, dateFrom: null, dateTo: null, situation: null, method: null, search: "", receiptId: null, registered: false, page: 1 });
  });
  it("mês rápido vira primeiro e último dia e ignora de/até; de/até de um mês inteiro contam como ele", () => {
    expect(parsePeriod({ month: "2026-02", dateFrom: "2025-01-01" })).toEqual({ month: "2026-02", dateFrom: "2026-02-01", dateTo: "2026-02-28" });
    expect(parsePeriod({ month: "2026-13", dateFrom: "2026-01-10", dateTo: "2026-01-20" })).toEqual({ month: null, dateFrom: "2026-01-10", dateTo: "2026-01-20" });
    expect(parsePeriod({ dateFrom: "2026-02-01", dateTo: "2026-02-28" }).month).toBe("2026-02");
    expect(parsePeriod({ dateFrom: "2026-02-01", dateTo: "2026-02-27" }).month).toBeNull();
  });
  it("ignora datas que não existem e intervalo invertido", () => {
    expect(parsePeriod({ dateFrom: "2026-02-30", dateTo: "x" })).toMatchObject({ dateFrom: null, dateTo: null });
    expect(parsePeriod({ dateFrom: "2026-03-10", dateTo: "2026-03-01" })).toMatchObject({ dateFrom: null, dateTo: "2026-03-01" });
  });
  it("situação: as da tela e as de links antigos; as do extrato são ignoradas", () => {
    expect(parse({ situation: "pending" }).situation).toBe("pending");
    expect(["without", "with", "cash"].map(situation => parse({ situation }).situation)).toEqual(["pending", "done", "done"]);
    expect(parse({ status: "cancelled" }).situation).toBe("cancelled");
    for (const situation of ["open", "classified", "statement_only", "toString"]) expect(parse({ situation }).situation).toBeNull();
  });
  it("links antigos do banco (lado, categoria, movimento) abrem a lista comum", () => {
    expect(parse({ view: "out", category: "energia", entryId: id })).toEqual(parse({}));
  });
  it("forma, busca e página", () => {
    expect(parse({ method: "pix", q: "  maria (teste)%  ", page: "3" })).toMatchObject({ method: "pix", search: "maria (teste)%", page: 3 });
    expect(parse({ method: "cheque", page: "0" })).toMatchObject({ method: null, page: 1 });
    expect(parse({ q: " 150,35 " }).search).toBe("150,35");
  });
  it("uma entrada só: os outros filtros deixam de valer", () => {
    expect(parse({ receiptId: id, registered: "1", situation: "pending", month: "2026-02" })).toMatchObject({ receiptId: id, registered: true, situation: null, month: null });
    expect(parse({ receiptId: "abc" }).receiptId).toBeNull();
  });
});

describe("abas", () => {
  const rows = [{ state: "with", cents: 300 }, { state: "without", cents: 200 }, { state: "cash", cents: 50 }, { state: "cancelled", cents: 999 }] as const;
  it("pendente é só a que espera o banco; cancelada nunca entra nas outras", () => {
    const shown = (situation: Parameters<typeof inSituation>[1]) => rows.filter(row => inSituation(row.state, situation)).map(row => row.state);
    expect(shown(null)).toEqual(["with", "without", "cash"]);
    expect(shown("pending")).toEqual(["without"]);
    expect(shown("done")).toEqual(["with", "cash"]);
    expect(shown("cancelled")).toEqual(["cancelled"]);
  });
  it("soma cada aba", () => {
    expect(transactionTotals(rows)).toEqual({ all: { count: 3, cents: 550 }, pending: { count: 1, cents: 200 }, done: { count: 2, cents: 350 }, cancelled: { count: 1, cents: 999 } });
  });
});

describe("links", () => {
  it("escreve só o que não é padrão", () => {
    expect(transactionsHref(parse({}))).toBe("/financeiro/transacoes");
    expect(transactionsHref(parse({ month: "2026-02", situation: "pending", method: "pix", q: "luz" }))).toBe("/financeiro/transacoes?month=2026-02&situation=pending&method=pix&q=luz");
    expect(transactionsHref(parse({ dateFrom: "2026-02-03" }))).toBe("/financeiro/transacoes?dateFrom=2026-02-03");
    // Entradas guarda os filtros; saídas leva só o período, que volta junto para as outras abas.
    expect(transactionsHref(parse({ month: "2026-02", situation: "pending", q: "luz" }), { flow: "in" })).toBe("/financeiro/transacoes?month=2026-02&flow=in&situation=pending&q=luz");
    expect(parse({ flow: "in", situation: "pending" })).toMatchObject({ flow: "in", situation: "pending" });
    expect(transactionsHref(parse({ flow: "out", month: "2026-02" }), { flow: "all" })).toBe("/financeiro/transacoes?month=2026-02");
    expect(transactionsHref(parse({ month: "2026-02", situation: "pending", q: "luz" }), { flow: "out" })).toBe("/financeiro/transacoes?month=2026-02&flow=out");
    expect(transactionsHref(parse({ flow: "out", month: "2026-02", q: "luz" }), { flow: "in" })).toBe("/financeiro/transacoes?month=2026-02&flow=in");
  });
  it("mudar filtro volta para a primeira página", () => {
    const query = parse({ page: "3", situation: "done" });
    expect(transactionsHref(query, { month: "2026-01" })).toBe("/financeiro/transacoes?month=2026-01&situation=done");
    expect(transactionsHref(query, { page: 4 })).toBe("/financeiro/transacoes?situation=done&page=4");
  });
  it("uma entrada só e relatório", () => {
    expect(transactionsHref(parse({ receiptId: id, registered: "1" }))).toBe(`/financeiro/transacoes?receiptId=${id}&registered=1`);
    expect(financeReportHref(parsePeriod({ month: "2026-02" }))).toBe("/financeiro/relatorio?month=2026-02");
    expect(financeReportHref(parsePeriod({}))).toBe("/financeiro/relatorio");
  });
});

describe("apoio", () => {
  it("conta os filtros além do mês e da aba", () => {
    expect(activeFilterCount(parse({ month: "2026-02", situation: "pending" }))).toBe(0);
    expect(activeFilterCount(parse({ dateFrom: "2026-02-01", method: "pix", q: "ana" }))).toBe(3);
  });
  it("busca em entrada do sistema por código, descrição sem acento ou valor", () => {
    const receipt = { code: "REC-000123", description: "Depósito João", amountCents: 15000 };
    for (const text of ["", "rec-000123", "joao", "150,00", "R$ 150"]) expect(receiptMatchesSearch(receipt, text), text).toBe(true);
    expect(receiptMatchesSearch(receipt, "151")).toBe(false);
    expect(receiptMatchesSearch({ ...receipt, description: null }, "maria")).toBe(false);
    expect(receiptMatchesSearch({ ...receipt, amountCents: 15_035 }, "R$ 150,35")).toBe(true);
  });
  it("página dentro do que existe", () => {
    expect(clampPage(9, 120, 50)).toEqual({ page: 3, pages: 3 });
    expect(clampPage(1, 0, 50)).toEqual({ page: 1, pages: 1 });
  });
});
