import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mock = vi.hoisted(() => ({ allowed: false, sync: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestHasDirectorSession: () => mock.allowed }));
vi.mock("@/gestao/lib/finance/auto-ota-batches.server", () => ({ syncAutomaticOtaBatches: mock.sync }));
import { GET, POST } from "./route";

const url = "https://example.invalid/api/lotes/sincronizar";
describe("sincronização automática dos lotes", () => {
  beforeEach(() => { mock.allowed = false; mock.sync.mockReset().mockResolvedValue({ state: "ready", added: 2, batchesTouched: 1, reviewCount: 0 }); vi.stubEnv("CRON_SECRET", "synthetic-cron-secret"); });
  it("não expõe a rotina sem segredo no agendamento", async () => {
    expect((await GET(new NextRequest(url))).status).toBe(401);
    expect(mock.sync).not.toHaveBeenCalled();
  });
  it("bloqueia POST sem sessão de diretor e sem mesma origem", async () => {
    expect((await POST(new NextRequest(url, { method: "POST", headers: { origin: "https://example.invalid" } }))).status).toBe(403);
    mock.allowed = true;
    expect((await POST(new NextRequest(url, { method: "POST", headers: { origin: "https://other.invalid" } }))).status).toBe(403);
    expect(mock.sync).not.toHaveBeenCalled();
  });
  it("permite agendamento autenticado e não retorna reservas ou dados pessoais", async () => {
    const response = await GET(new NextRequest(url, { headers: { authorization: "Bearer synthetic-cron-secret" } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ state: "ready", added: 2, batchesTouched: 1, reviewCount: 0 });
  });
  it("expõe falha de cobertura sem declarar sincronização completa", async () => {
    mock.allowed = true;
    mock.sync.mockResolvedValue({ state: "unavailable" });
    const response = await POST(new NextRequest(url, { method: "POST", headers: { origin: "https://example.invalid" } }));
    expect(response.status).toBe(503);
  });
});
