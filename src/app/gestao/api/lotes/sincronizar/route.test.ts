import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mock = vi.hoisted(() => ({ allowed: false, pages: ["financial_receipts"] as string[], sync: vi.fn(), payments: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestHasDirectorSession: () => mock.allowed,
  requestSessionIdentity: () => (mock.allowed ? { pageAccess: mock.pages } : null) }));
vi.mock("@/gestao/lib/finance/auto-ota-batches.server", () => ({ syncAutomaticOtaBatches: mock.sync }));
vi.mock("@/gestao/lib/finance/stays-payment-sync.server", () => ({ syncStaysPayments: mock.payments,
  errorCode: (error: unknown) => error instanceof Error && /^[A-Z][A-Z0-9_]{2,63}$/.test(error.message) ? error.message : "UNEXPECTED_ERROR" }));
import { GET, POST } from "./route";

const url = "https://example.invalid/api/lotes/sincronizar";
const cron = (query = "") => new NextRequest(`${url}${query}`, { headers: { authorization: "Bearer synthetic-cron-secret" } });
const paymentsReady = { state: "ready", simulacao: false, incompleto: false, conta: "Conta Principal", abertura: null,
  lotes: { abertos: 1, baixados: 1, valorCents: 100, aguardandoRepasse: 0, paraConferir: 0, vazios: 0 },
  pagamentos: { reservasLidas: 1, registrados: 2, valorCents: 200, jaRegistrados: 0, aguardandoData: 0, paraConferir: 0 },
  plano: { lotes: [], pagamentos: [] }, conferencia: [] as { referencia: string; motivo: string }[], resumo: "Sincronização gravada." };
describe("sincronização automática dos lotes", () => {
  beforeEach(() => {
    mock.allowed = false;
    mock.pages = ["financial_receipts"];
    mock.sync.mockReset().mockResolvedValue({ state: "ready", added: 2, batchesTouched: 1, reviewCount: 0 });
    mock.payments.mockReset().mockResolvedValue(paymentsReady);
    vi.stubEnv("CRON_SECRET", "synthetic-cron-secret");
    vi.stubEnv("FINANCE_STAYS_SYNC_ENABLED", "");
  });
  it("não expõe a rotina sem segredo no agendamento", async () => {
    expect((await GET(new NextRequest(url))).status).toBe(401);
    expect((await GET(new NextRequest(url, { headers: { authorization: "Bearer errado" } }))).status).toBe(401);
    expect(mock.sync).not.toHaveBeenCalled();
    expect(mock.payments).not.toHaveBeenCalled();
  });
  it("bloqueia POST sem sessão de diretor e sem mesma origem", async () => {
    expect((await POST(new NextRequest(url, { method: "POST", headers: { origin: "https://example.invalid" } }))).status).toBe(403);
    mock.allowed = true;
    expect((await POST(new NextRequest(url, { method: "POST", headers: { origin: "https://other.invalid" } }))).status).toBe(403);
    expect(mock.sync).not.toHaveBeenCalled();
    expect(mock.payments).not.toHaveBeenCalled();
  });
  it("sem FINANCE_STAYS_SYNC_ENABLED o cron agrupa os lotes e só SIMULA os pagamentos, dizendo isso na resposta", async () => {
    mock.payments.mockResolvedValue({ ...paymentsReady, simulacao: true });
    const before = Date.now();
    const response = await GET(cron());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ state: "ready", added: 2, pagamentos: { simulacao: true, travado: true, gravacaoLigada: false,
      aviso: expect.stringContaining("FINANCE_STAYS_SYNC_ENABLED") } });
    expect(mock.sync.mock.invocationCallOrder[0]).toBeLessThan(mock.payments.mock.invocationCallOrder[0]!);
    const options = mock.payments.mock.calls[0]![0] as { dryRun: boolean; deadlineMs: number };
    expect(options.dryRun).toBe(true);
    expect(options.deadlineMs - before).toBeLessThanOrEqual(240_000 + 50);
    // Qualquer valor que não seja exatamente "true" mantém a trava.
    for (const value of ["1", "TRUE", "sim", ""]) {
      vi.stubEnv("FINANCE_STAYS_SYNC_ENABLED", value);
      mock.payments.mockClear();
      await GET(cron());
      expect(mock.payments.mock.calls[0]![0]).toMatchObject({ dryRun: true });
    }
  });
  it("com FINANCE_STAYS_SYNC_ENABLED=true o cron grava de verdade", async () => {
    vi.stubEnv("FINANCE_STAYS_SYNC_ENABLED", "true");
    const response = await GET(cron());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ state: "ready", added: 2, batchesTouched: 1, reviewCount: 0,
      pagamentos: { ...paymentsReady, travado: false, gravacaoLigada: true, aviso: null } });
    expect(mock.payments.mock.calls[0]![0]).toMatchObject({ dryRun: false });
  });
  it("simulação não roda os lotes nem grava, mesmo com a trava ligada", async () => {
    vi.stubEnv("FINANCE_STAYS_SYNC_ENABLED", "true");
    mock.payments.mockResolvedValue({ ...paymentsReady, simulacao: true });
    const response = await GET(cron("?simulacao=1"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ simulacao: true, pagamentos: { ...paymentsReady, simulacao: true, travado: false, gravacaoLigada: true, aviso: null } });
    expect(mock.sync).not.toHaveBeenCalled();
    expect(mock.payments.mock.calls[0]![0]).toMatchObject({ dryRun: true });
    mock.allowed = true;
    mock.payments.mockClear();
    const posted = await POST(new NextRequest(`${url}?simulacao=1`, { method: "POST", headers: { origin: "https://example.invalid" } }));
    expect(posted.status).toBe(200);
    expect(mock.sync).not.toHaveBeenCalled();
    expect(mock.payments.mock.calls[0]![0]).toMatchObject({ dryRun: true });
  });
  it("o POST da página (ao abrir Lotes) só agrupa os lotes: nunca mexe em dinheiro e o status depende só dos lotes", async () => {
    vi.stubEnv("FINANCE_STAYS_SYNC_ENABLED", "true");
    mock.allowed = true;
    const response = await POST(new NextRequest(url, { method: "POST", headers: { origin: "https://example.invalid" } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ state: "ready", added: 2, batchesTouched: 1, reviewCount: 0 });
    expect(mock.payments).not.toHaveBeenCalled();
    mock.sync.mockResolvedValue({ state: "unavailable" });
    expect((await POST(new NextRequest(url, { method: "POST", headers: { origin: "https://example.invalid" } }))).status).toBe(503);
    expect(mock.payments).not.toHaveBeenCalled();
  });
  it("?gravar=1 grava na hora só com sessão, acesso a Contas a receber e a trava ligada", async () => {
    const post = () => POST(new NextRequest(`${url}?gravar=1`, { method: "POST", headers: { origin: "https://example.invalid" } }));
    expect((await post()).status).toBe(403);
    mock.allowed = true;
    expect((await post()).status).toBe(409);
    vi.stubEnv("FINANCE_STAYS_SYNC_ENABLED", "true");
    mock.pages = [];
    expect((await post()).status).toBe(403);
    expect(mock.payments).not.toHaveBeenCalled();
    mock.pages = ["financial_receipts"];
    const response = await post();
    expect(response.status).toBe(200);
    expect(mock.payments).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false }));
    expect(mock.sync).not.toHaveBeenCalled();
  });
  it("falha nos pagamentos no cron devolve 503 com motivo legível, sem esconder o resultado dos lotes; lotes falhos não impedem os pagamentos", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    mock.payments.mockRejectedValue(new Error("detalhe interno com dado"));
    const response = await GET(cron());
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toMatchObject({ state: "ready", added: 2, pagamentos: { state: "unavailable", motivo: expect.stringContaining("Nenhuma entrada foi criada") } });
    expect(JSON.stringify(body)).not.toContain("detalhe interno");
    // O log leva só um código, nunca a mensagem livre.
    expect(JSON.stringify(errors.mock.calls)).not.toContain("detalhe interno");
    expect(errors).toHaveBeenCalledWith("STAYS_PAYMENT_SYNC_FAILED", "route", "UNEXPECTED_ERROR");
    mock.sync.mockRejectedValue(new Error("boom"));
    mock.payments.mockResolvedValue(paymentsReady);
    expect((await GET(cron())).status).toBe(503);
    expect(mock.payments).toHaveBeenCalledTimes(2);
    errors.mockRestore();
  });
  it("registra no log o resumo e a lista de conferência (o cron descarta o corpo da resposta)", async () => {
    const infos = vi.spyOn(console, "info").mockImplementation(() => {});
    const conferencia = Array.from({ length: 45 }, (_, index) => ({ referencia: `QZ${index}`, motivo: "Repasse diferente." }));
    mock.payments.mockResolvedValue({ ...paymentsReady, simulacao: true, conferencia });
    await GET(cron());
    const logged = infos.mock.calls.map(call => JSON.parse(String(call[0])));
    expect(logged[0]).toMatchObject({ evento: "stays-payment-sync", simulacao: true, travado: true, conferencia: 45, resumo: "Sincronização gravada." });
    expect(logged.slice(1).map(entry => entry.itens.length)).toEqual([40, 5]);
    infos.mockRestore();
  });
});
