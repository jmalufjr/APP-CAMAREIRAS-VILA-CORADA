import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ identity: vi.fn(), sync: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: mock.identity }));
vi.mock("@/gestao/lib/integrations/consumos/consumption-auto-association.server", () => ({ syncConsumptionAssociations: mock.sync }));
import { GET, POST } from "./route";

const url = "https://vila-corada.example/api/consumo/sincronizar";
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

describe("sincronização automática de consumo", () => {
  it("bloqueia origem externa e sessão sem edição", async () => {
    expect((await POST(new NextRequest(url, { method: "POST", headers: { origin: "https://other.example" } }))).status).toBe(403);
    mock.identity.mockReturnValue({ readOnly: true, pageAccess: ["consumption"] });
    expect((await POST(new NextRequest(url, { method: "POST", headers: { origin: "https://vila-corada.example" } }))).status).toBe(403);
    expect(mock.sync).not.toHaveBeenCalled();
  });

  it("executa uma rodada com sessão operacional", async () => {
    mock.identity.mockReturnValue({ readOnly: false, pageAccess: ["consumption"] });
    mock.sync.mockResolvedValue({ state: "ready", associated: 1, remaining: 0 });
    const response = await POST(new NextRequest(url, { method: "POST", headers: { origin: "https://vila-corada.example" } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ state: "ready", associated: 1, remaining: 0 });
    expect(mock.sync).toHaveBeenCalledOnce();
  });

  it("exige segredo para execução agendada e não vaza erros", async () => {
    vi.stubEnv("CRON_SECRET", "synthetic-secret");
    expect((await GET(new NextRequest(url))).status).toBe(401);
    mock.sync.mockRejectedValue(new Error("private detail"));
    const response = await GET(new NextRequest(url, { headers: { authorization: "Bearer synthetic-secret" } }));
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("private detail");
  });
});
