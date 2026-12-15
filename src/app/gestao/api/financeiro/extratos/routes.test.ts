import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mock = vi.hoisted(() => ({
  allowed: true, readOnly: false,
  match: vi.fn(), categorize: vi.fn(), change: vi.fn(), entries: vi.fn(), candidates: vi.fn(), categories: vi.fn(), summary: vi.fn(), refunds: vi.fn(),
  movements: vi.fn(), overview: vi.fn(), transactions: vi.fn(),
}));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({
  requestHasDirectorSession: () => mock.allowed,
  requestSessionIdentity: () => ({ username: "operador-sintetico", readOnly: mock.readOnly }),
}));
vi.mock("@/gestao/lib/finance/bank-statements.server", () => ({
  matchBankGroup: mock.match, categorizeBankEntries: mock.categorize, changeBankMatch: mock.change,
  listBankEntries: mock.entries, listReceiptCandidates: mock.candidates, listRefundCandidates: mock.refunds, listBankCategories: mock.categories, bankSummary: mock.summary,
  listBankImports: vi.fn(), previewStatement: vi.fn(), importStatement: vi.fn(),
}));
vi.mock("@/gestao/lib/finance/transactions-overview.server", () => ({
  UNCLASSIFIED_KEY: "sem_classificacao", listStatementMovements: mock.movements, listReceiptOverview: mock.overview, transactionsSummary: mock.transactions,
}));

import { GET } from "./route";
import { POST as conciliar } from "./conciliar/route";
import { POST as classificar } from "./classificar/route";
import { POST as desfazer } from "./[id]/match/route";
import { GET as transacoes } from "./transacoes/route";

const ACCOUNT = "b5c0e241-9e16-41dc-9a4a-728178a243c0";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const base = "https://example.invalid/api/financeiro/extratos";
const post = (path: string, body: unknown) => new NextRequest(`${base}${path}`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
const get = (query: string, path = "") => new NextRequest(`${base}${path}?${query}`);

beforeEach(() => {
  mock.allowed = true; mock.readOnly = false;
  for (const fn of [mock.match, mock.categorize, mock.change, mock.entries, mock.candidates, mock.categories, mock.summary, mock.movements, mock.overview, mock.transactions]) fn.mockReset();
});

describe("sessão e somente leitura", () => {
  it("sem sessão: 401 em todas as rotas, sem tocar no banco", async () => {
    mock.allowed = false;
    expect((await GET(get(`accountId=${ACCOUNT}`))).status).toBe(401);
    expect((await transacoes(get("view=summary", "/transacoes"))).status).toBe(401);
    expect((await conciliar(post("/conciliar", {}))).status).toBe(401);
    expect((await classificar(post("/classificar", {}))).status).toBe(401);
    expect((await desfazer(post(`/${id(1)}/match`, {}), { params: Promise.resolve({ id: id(1) }) })).status).toBe(401);
    expect(mock.entries).not.toHaveBeenCalled();
  });
  it("somente leitura: consulta, mas não concilia, não classifica e não desfaz", async () => {
    mock.readOnly = true;
    mock.entries.mockResolvedValue({ entries: [], count: 0, page: 1 });
    expect((await GET(get(`accountId=${ACCOUNT}`))).status).toBe(200);
    expect((await conciliar(post("/conciliar", { accountId: ACCOUNT, entryIds: [id(1)], receiptIds: [id(2)] }))).status).toBe(403);
    expect((await classificar(post("/classificar", { accountId: ACCOUNT, entryIds: [id(1)], categoryCode: "energia" }))).status).toBe(403);
    expect((await desfazer(post(`/${id(1)}/match`, { accountId: ACCOUNT, action: "unmatch" }), { params: Promise.resolve({ id: id(1) }) })).status).toBe(403);
    expect(mock.match).not.toHaveBeenCalled(); expect(mock.categorize).not.toHaveBeenCalled(); expect(mock.change).not.toHaveBeenCalled();
  });
});

describe("GET /extratos", () => {
  it("lista com sentido, situação, categoria e busca; resposta sem cache", async () => {
    mock.entries.mockResolvedValue({ entries: [], count: 0, page: 2 });
    const response = await GET(get(`accountId=${ACCOUNT}&direction=credit&situation=open&category=outra_entrada&search=maria&page=2&month=2026-08`));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mock.entries).toHaveBeenCalledWith({ accountId: ACCOUNT, page: 2, month: "2026-08", category: "outra_entrada", search: "maria", direction: "credit", situation: "open" });
  });
  it("aceita o filtro antigo (status)", async () => {
    mock.entries.mockResolvedValue({ entries: [], count: 0, page: 1 });
    await GET(get(`accountId=${ACCOUNT}&status=debits`));
    expect(mock.entries).toHaveBeenCalledWith(expect.objectContaining({ direction: "debit", situation: "all" }));
    await GET(get(`accountId=${ACCOUNT}&status=pending`));
    expect(mock.entries).toHaveBeenLastCalledWith(expect.objectContaining({ direction: "credit", situation: "open" }));
  });
  it("recusa filtro inválido antes de consultar", async () => {
    for (const query of [`accountId=${ACCOUNT}&direction=x`, `accountId=${ACCOUNT}&situation=x`, `accountId=${ACCOUNT}&direction=debit&situation=matched`,
      `accountId=${ACCOUNT}&category=Energia`, `accountId=${ACCOUNT}&page=0`, `accountId=${ACCOUNT}&month=2026-13`, `accountId=${ACCOUNT}&search=${"a".repeat(81)}`,
      `accountId=${ACCOUNT}&status=x`, `accountId=${ACCOUNT}&view=x`, "accountId=x"])
      expect((await GET(get(query))).status, query).toBe(400);
    expect(mock.entries).not.toHaveBeenCalled();
  });
  it("categorias não pedem conta", async () => {
    mock.categories.mockResolvedValue([{ code: "energia", label: "Energia", direction: "debit" }]);
    const response = await GET(get("view=categories&direction=debit"));
    expect(await response.json()).toEqual({ categories: [{ code: "energia", label: "Energia", direction: "debit" }] });
    expect(mock.categories).toHaveBeenCalledWith("debit");
  });
  it("candidatos: referência completa ou nenhuma", async () => {
    mock.candidates.mockResolvedValue({ candidates: [], count: 0, page: 1 });
    await GET(get(`view=candidates&accountId=${ACCOUNT}&amountCents=50000&postedOn=2026-08-02&search=ana`));
    expect(mock.candidates).toHaveBeenCalledWith({ accountId: ACCOUNT, page: 1, search: "ana", reference: { amountCents: 50000, postedOn: "2026-08-02" }, scope: "open", month: null });
    await GET(get(`view=candidates&accountId=${ACCOUNT}&scope=all`));
    expect(mock.candidates).toHaveBeenLastCalledWith({ accountId: ACCOUNT, page: 1, search: "", reference: null, scope: "all", month: null });
    for (const query of ["amountCents=50000", "postedOn=2026-08-02", "amountCents=0&postedOn=2026-08-02", "amountCents=-5&postedOn=2026-08-02",
      "amountCents=1.5&postedOn=2026-08-02", "amountCents=100&postedOn=2026-02-30", "scope=x"])
      expect((await GET(get(`view=candidates&accountId=${ACCOUNT}&${query}`))).status, query).toBe(400);
  });
  it("migration ausente vira 503 com aviso; conta inexistente vira 400", async () => {
    mock.summary.mockRejectedValueOnce(new Error("BANK_MIGRATION_REQUIRED"));
    const missing = await GET(get(`view=summary&accountId=${ACCOUNT}`));
    expect(missing.status).toBe(503);
    expect((await missing.json()).error).toMatch(/atualização do banco de dados/);
    mock.summary.mockRejectedValueOnce(new Error("BANK_ACCOUNT_UNAVAILABLE"));
    expect((await GET(get(`view=summary&accountId=${ACCOUNT}`))).status).toBe(400);
  });
});

describe("POST /extratos/conciliar", () => {
  it("concilia o grupo e devolve a diferença", async () => {
    mock.match.mockResolvedValue({ differenceCents: -350 });
    const response = await conciliar(post("/conciliar", { accountId: ACCOUNT, entryIds: [id(1), id(2)], receiptIds: [id(3)], allowDifference: true }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, differenceCents: -350 });
    expect(mock.match).toHaveBeenCalledWith({ accountId: ACCOUNT, entryIds: [id(1), id(2)], receiptIds: [id(3)], allowDifference: true, actor: "operador-sintetico" });
  });
  it("passa as devoluções a descontar; lista inválida é recusada", async () => {
    mock.match.mockResolvedValue({ differenceCents: 0 });
    const body = { accountId: ACCOUNT, entryIds: [id(1)], receiptIds: [id(3)] };
    expect((await conciliar(post("/conciliar", { ...body, refundIds: [id(9)] }))).status).toBe(200);
    expect(mock.match).toHaveBeenCalledWith(expect.objectContaining({ refundIds: [id(9)] }));
    for (const refundIds of ["x", ["x"], [id(9), id(9)]]) expect((await conciliar(post("/conciliar", { ...body, refundIds }))).status).toBe(400);
    expect(mock.match).toHaveBeenCalledTimes(1);
  });
  it("lista as devoluções possíveis para as entradas marcadas", async () => {
    mock.refunds.mockResolvedValue([]);
    expect((await GET(get(`view=refunds&accountId=${ACCOUNT}&entryIds=${id(1)},${id(2)}`))).status).toBe(200);
    expect(mock.refunds).toHaveBeenCalledWith({ accountId: ACCOUNT, entryIds: [id(1), id(2)] });
    expect((await GET(get(`view=refunds&accountId=${ACCOUNT}`))).status).toBe(400);
  });
  it("sem allowDifference, exige soma exata", async () => {
    mock.match.mockResolvedValue({ differenceCents: 0 });
    await conciliar(post("/conciliar", { accountId: ACCOUNT, entryIds: [id(1)], receiptIds: [id(3), id(4)] }));
    expect(mock.match).toHaveBeenCalledWith(expect.objectContaining({ allowDifference: false }));
  });
  it("recusa vários créditos com várias entradas, repetidos, vazios, demais e tipos errados", async () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => id(index + 10));
    for (const body of [
      { accountId: ACCOUNT, entryIds: [id(1), id(2)], receiptIds: [id(3), id(4)] },
      { accountId: ACCOUNT, entryIds: [id(1), id(1)], receiptIds: [id(3)] },
      { accountId: ACCOUNT, entryIds: [id(1)], receiptIds: [id(3), id(3)] },
      { accountId: ACCOUNT, entryIds: [], receiptIds: [id(3)] },
      { accountId: ACCOUNT, entryIds: [id(1)], receiptIds: [] },
      { accountId: ACCOUNT, entryIds: many(21), receiptIds: [id(3)] },
      { accountId: ACCOUNT, entryIds: [id(1)], receiptIds: many(51) },
      { accountId: ACCOUNT, entryIds: [id(1)], receiptIds: [id(3)], allowDifference: "sim" },
      { accountId: "x", entryIds: [id(1)], receiptIds: [id(3)] },
      { accountId: ACCOUNT, entryIds: ["x"], receiptIds: [id(3)] },
      null,
    ]) expect((await conciliar(post("/conciliar", body))).status, JSON.stringify(body)?.slice(0, 80)).toBe(400);
    expect(mock.match).not.toHaveBeenCalled();
  });
  it("erro do banco vira 409 com mensagem e código", async () => {
    mock.match.mockRejectedValue(new Error("BANK_MATCH_AMOUNT_MISMATCH"));
    const response = await conciliar(post("/conciliar", { accountId: ACCOUNT, entryIds: [id(1)], receiptIds: [id(3)] }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "BANK_MATCH_AMOUNT_MISMATCH", error: expect.stringContaining("não fecham") });
    mock.match.mockRejectedValue(new Error("BANK_MIGRATION_REQUIRED"));
    expect((await conciliar(post("/conciliar", { accountId: ACCOUNT, entryIds: [id(1)], receiptIds: [id(3)] }))).status).toBe(503);
  });
});

describe("POST /extratos/classificar", () => {
  it("classifica vários, com observação e reserva aparadas", async () => {
    mock.categorize.mockResolvedValue({ total: 2, done: 2, doneIds: [id(1), id(2)], failed: [], interrupted: null });
    const response = await classificar(post("/classificar", { accountId: ACCOUNT, entryIds: [id(1), id(2)], categoryCode: "consumo_hospede", note: "  frigobar  ", reservationReference: " AB12C " }));
    expect(await response.json()).toEqual({ ok: true, done: 2, total: 2, doneIds: [id(1), id(2)], failed: [], interrupted: false });
    expect(mock.categorize).toHaveBeenCalledWith({ accountId: ACCOUNT, entryIds: [id(1), id(2)], categoryCode: "consumo_hospede", note: "frigobar", reservationReference: "AB12C", actor: "operador-sintetico" });
  });
  it("tira a classificação com categoryCode null", async () => {
    mock.categorize.mockResolvedValue({ total: 1, done: 1, doneIds: [id(1)], failed: [], interrupted: null });
    expect((await classificar(post("/classificar", { accountId: ACCOUNT, entryIds: [id(1)], categoryCode: null }))).status).toBe(200);
    expect(mock.categorize).toHaveBeenCalledWith(expect.objectContaining({ categoryCode: null, note: null, reservationReference: null }));
  });
  it("parte recusada: 200 com ok false e a lista; tudo recusado: 409", async () => {
    mock.categorize.mockResolvedValue({ total: 2, done: 1, doneIds: [id(1)], failed: [{ id: id(2), code: "BANK_ENTRY_UNAVAILABLE" }], interrupted: null });
    const partial = await classificar(post("/classificar", { accountId: ACCOUNT, entryIds: [id(1), id(2)], categoryCode: "energia" }));
    expect(partial.status).toBe(200);
    expect(await partial.json()).toMatchObject({ ok: false, done: 1, total: 2, failed: [{ id: id(2), code: "BANK_ENTRY_UNAVAILABLE" }] });
    mock.categorize.mockResolvedValue({ total: 1, done: 0, doneIds: [], failed: [{ id: id(1), code: "BANK_CATEGORY_INVALID" }], interrupted: null });
    const none = await classificar(post("/classificar", { accountId: ACCOUNT, entryIds: [id(1)], categoryCode: "energia" }));
    expect(none.status).toBe(409);
    expect(await none.json()).toMatchObject({ code: "BANK_CATEGORY_INVALID", done: 0 });
  });
  it("lote que parou no meio: 200 com o que já foi gravado, para a tela mostrar o estado real", async () => {
    mock.categorize.mockResolvedValue({ total: 3, done: 1, doneIds: [id(1)], failed: [], interrupted: "BANK_CATEGORY_FAILED" });
    const response = await classificar(post("/classificar", { accountId: ACCOUNT, entryIds: [id(1), id(2), id(3)], categoryCode: "energia" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: false, interrupted: true, done: 1, total: 3, doneIds: [id(1)], error: expect.stringContaining("parou no meio") });
  });
  it("valida categoria, observação e reserva antes de gravar", async () => {
    for (const body of [
      { accountId: ACCOUNT, entryIds: [id(1)] },
      { accountId: ACCOUNT, entryIds: [id(1)], categoryCode: "Energia" },
      { accountId: ACCOUNT, entryIds: [id(1)], categoryCode: "energia", note: "x".repeat(301) },
      { accountId: ACCOUNT, entryIds: [id(1)], categoryCode: "energia", note: 5 },
      { accountId: ACCOUNT, entryIds: [id(1)], categoryCode: "energia", reservationReference: "João" },
      { accountId: ACCOUNT, entryIds: [id(1)], categoryCode: "energia", reservationReference: "x".repeat(81) },
      { accountId: ACCOUNT, entryIds: [id(1)], categoryCode: null, note: "sobra" },
      { accountId: ACCOUNT, entryIds: [id(1), id(1)], categoryCode: "energia" },
      { accountId: ACCOUNT, entryIds: [], categoryCode: "energia" },
      { accountId: ACCOUNT, entryIds: Array.from({ length: 101 }, (_, index) => id(index + 10)), categoryCode: "energia" },
    ]) expect((await classificar(post("/classificar", body))).status, JSON.stringify(body).slice(0, 90)).toBe(400);
    expect(mock.categorize).not.toHaveBeenCalled();
  });
});

describe("POST /extratos/[id]/match", () => {
  it("desfaz pelo crédito informado", async () => {
    const response = await desfazer(post(`/${id(1)}/match`, { accountId: ACCOUNT, action: "unmatch" }), { params: Promise.resolve({ id: id(1) }) });
    expect(response.status).toBe(200);
    expect(mock.change).toHaveBeenCalledWith(ACCOUNT, id(1), null, "operador-sintetico");
  });
  it("entrada que mudou: 409 com a mensagem de atualizar", async () => {
    mock.change.mockRejectedValue(new Error("BANK_RECEIPT_CHANGED"));
    const response = await desfazer(post(`/${id(1)}/match`, { accountId: ACCOUNT, action: "unmatch" }), { params: Promise.resolve({ id: id(1) }) });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/Atualize antes de desfazer/);
  });
});

describe("GET /extratos/transacoes", () => {
  it("resumo por mês ou por datas", async () => {
    mock.transactions.mockResolvedValue({ ok: 1 });
    await transacoes(get("view=summary&month=2026-02", "/transacoes"));
    expect(mock.transactions).toHaveBeenCalledWith({ dateFrom: "2026-02-01", dateTo: "2026-02-28" });
    await transacoes(get("dateFrom=2026-01-10&dateTo=2026-03-09", "/transacoes"));
    expect(mock.transactions).toHaveBeenLastCalledWith({ dateFrom: "2026-01-10", dateTo: "2026-03-09" });
  });
  it("resumo sem período fechado, ou com mais de um ano, é recusado sem ler nada", async () => {
    for (const query of ["", "view=summary", "dateFrom=2026-01-10", "dateTo=2026-01-10", "dateFrom=2025-01-01&dateTo=2026-01-02"])
      expect((await transacoes(get(query, "/transacoes"))).status, query).toBe(400);
    expect(mock.transactions).not.toHaveBeenCalled();
    mock.transactions.mockResolvedValue({ ok: 1 });
    expect((await transacoes(get("dateFrom=2025-01-01&dateTo=2026-01-01", "/transacoes"))).status).toBe(200);
  });
  it("saídas e créditos só no extrato", async () => {
    mock.movements.mockResolvedValue({ movements: [], count: 0, page: 1, pageSize: 50 });
    await transacoes(get("view=movements&kind=out&situation=open&month=2026-08&search=luz", "/transacoes"));
    expect(mock.movements).toHaveBeenCalledWith({ dateFrom: "2026-08-01", dateTo: "2026-08-31", kind: "out", situation: "open", category: null, search: "luz", accountId: null, page: 1 });
    await transacoes(get("view=movements&kind=statement_only&category=resgate_aplicacao", "/transacoes"));
    expect(mock.movements).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "statement_only", category: "resgate_aplicacao", situation: "all" }));
  });
  it("detalhe das entradas por id", async () => {
    mock.overview.mockResolvedValue({});
    expect((await transacoes(get(`view=receipts&ids=${id(1)},${id(2)}`, "/transacoes"))).status).toBe(200);
    expect(mock.overview).toHaveBeenCalledWith([id(1), id(2)]);
  });
  it("recusa filtros inválidos", async () => {
    for (const query of ["month=2026-13", "month=2026-02&dateFrom=2026-02-01", "dateFrom=2026-02-30", "dateFrom=2026-03-01&dateTo=2026-02-01", "view=x",
      "view=movements&kind=x", "view=movements&situation=matched", "view=movements&kind=statement_only&situation=open",
      "view=movements&category=Energia", "view=movements&accountId=x", "view=movements&page=0", "view=receipts", "view=receipts&ids=x"])
      expect((await transacoes(get(query, "/transacoes"))).status, query).toBe(400);
  });
});
