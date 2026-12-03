import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mock = vi.hoisted(() => ({ allowed: false, sync: vi.fn(), payments: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestHasDirectorSession: () => mock.allowed }));
vi.mock("@/gestao/lib/finance/auto-ota-batches.server", () => ({ syncAutomaticOtaBatches: mock.sync }));
vi.mock("@/gestao/lib/finance/stays-payment-sync.server", () => ({ syncStaysPayments: mock.payments }));
import { GET, POST } from "./route";

const url = "https://example.invalid/api/lotes/sincronizar";
const cron = (query = "") => new NextRequest(`${url}${query}`, { headers: { authorization: "Bearer synthetic-cron-secret" } });
const paymentsReady = { state: "ready", simulacao: false, resumo: "Sincronização gravada." };
describe("sincronização automática dos lotes", () => {
  beforeEach(() => {
    mock.allowed = false;
    mock.sync.mockReset().mockResolvedValue({ state: "ready", added: 2, batchesTouched: 1, reviewCount: 0 });
    mock.payments.mockReset().mockResolvedValue(paymentsReady);
    vi.stubEnv("CRON_SECRET", "synthetic-cron-secret");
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
  it("o agendamento agrupa os lotes e depois sincroniza os pagamentos de verdade, com prazo dentro dos 300 s", async () => {
    const before = Date.now();
    const response = await GET(cron());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ state: "ready", added: 2, batchesTouched: 1, reviewCount: 0, pagamentos: paymentsReady });
    expect(mock.sync.mock.invocationCallOrder[0]).toBeLessThan(mock.payments.mock.invocationCallOrder[0]!);
    const options = mock.payments.mock.calls[0]![0] as { dryRun: boolean; deadlineMs: number };
    expect(options.dryRun).toBe(false);
    expect(options.deadlineMs - before).toBeLessThanOrEqual(240_000 + 50);
  });
  it("simulação não roda os lotes nem grava: só devolve o plano dos pagamentos", async () => {
    mock.payments.mockResolvedValue({ ...paymentsReady, simulacao: true });
    const response = await GET(cron("?simulacao=1"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ simulacao: true, pagamentos: { ...paymentsReady, simulacao: true } });
    expect(mock.sync).not.toHaveBeenCalled();
    expect(mock.payments.mock.calls[0]![0]).toMatchObject({ dryRun: true });
    mock.allowed = true;
    await POST(new NextRequest(`${url}?simulacao=1`, { method: "POST", headers: { origin: "https://example.invalid" } }));
    expect(mock.sync).not.toHaveBeenCalled();
  });
  it("expõe falha de cobertura sem declarar sincronização completa", async () => {
    mock.allowed = true;
    mock.sync.mockResolvedValue({ state: "unavailable" });
    const response = await POST(new NextRequest(url, { method: "POST", headers: { origin: "https://example.invalid" } }));
    expect(response.status).toBe(503);
    // Os pagamentos rodam mesmo assim (independentes e idempotentes).
    expect(mock.payments).toHaveBeenCalledOnce();
  });
  it("falha nos pagamentos devolve 503 com motivo legível, sem esconder o resultado dos lotes", async () => {
    mock.payments.mockRejectedValue(new Error("detalhe interno"));
    const response = await GET(cron());
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toMatchObject({ state: "ready", added: 2, pagamentos: { state: "unavailable", motivo: expect.stringContaining("Nenhuma entrada foi criada") } });
    expect(JSON.stringify(body)).not.toContain("detalhe interno");
    mock.sync.mockRejectedValue(new Error("boom"));
    mock.payments.mockResolvedValue(paymentsReady);
    expect((await GET(cron())).status).toBe(503);
  });
});
