import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({
  identity: vi.fn(), admin: vi.fn(), collect: vi.fn(),
}));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: mock.identity }));
vi.mock("@/gestao/lib/integrations/fiscal/fiscal-auth.server", () => ({ canStartFiscalSync: mock.admin }));
vi.mock("@/gestao/lib/integrations/fiscal/adn-sync.server", () => ({ collectConfiguredAdnBatches: mock.collect }));
import { GET, POST } from "./route";

const request = (origin: string) => new NextRequest("https://vila-corada.example/api/fiscal/sync", {
  method: "POST", headers: { origin, host: "vila-corada.example" },
});

afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

describe("manual fiscal synchronization gate", () => {
  it("rejects cross-origin requests before checking identity", async () => {
    expect((await POST(request("https://foreign.example"))).status).toBe(403);
    expect(mock.identity).not.toHaveBeenCalled();
    expect(mock.collect).not.toHaveBeenCalled();
  });

  it("accepts the public host when the internal request URL uses a deployment host", async () => {
    mock.admin.mockResolvedValue(true);
    mock.collect.mockResolvedValue({ state: "empty", count: 0, batches: 1 });
    const proxied = new NextRequest("https://internal-deployment.vercel.app/api/fiscal/sync", {
      method: "POST", headers: { origin: "https://vila-corada.example", host: "vila-corada.example" },
    });
    const result = await POST(proxied);
    expect(result.status).toBe(303);
    expect(result.headers.get("location")).toBe("https://vila-corada.example/gestao/fiscal/notas?fonte=adn&resultado=sem-novos");
  });

  it("rejects a non-administrator without calling the API", async () => {
    mock.admin.mockResolvedValue(false);
    expect((await POST(request("https://vila-corada.example"))).status).toBe(403);
    expect(mock.collect).not.toHaveBeenCalled();
  });

  it("redirects after exactly one batch and never returns fiscal payload", async () => {
    mock.admin.mockResolvedValue(true);
    mock.collect.mockResolvedValue({ state: "imported", count: 2, batches: 1 });
    const result = await POST(request("https://vila-corada.example"));
    expect(result.status).toBe(303);
    expect(result.headers.get("location")).toBe("https://vila-corada.example/gestao/fiscal/notas?fonte=adn&resultado=importado");
    expect(mock.collect).toHaveBeenCalledTimes(1);
  });

  it("redacts upstream errors", async () => {
    mock.admin.mockResolvedValue(true);
    mock.collect.mockRejectedValue(new Error("sensitive certificate detail"));
    const result = await POST(request("https://vila-corada.example"));
    expect(result.status).toBe(303);
    expect(result.headers.get("location")).toBe("https://vila-corada.example/gestao/fiscal/notas?fonte=adn&resultado=falha");
  });

  it("requires the cron secret for scheduled collection", async () => {
    vi.stubEnv("CRON_SECRET", "synthetic-long-secret");
    const url = "https://vila-corada.example/api/fiscal/sync";
    expect((await GET(new NextRequest(url))).status).toBe(401);
    expect(mock.collect).not.toHaveBeenCalled();
    mock.collect.mockResolvedValue({ state: "imported", count: 3, batches: 2, caughtUp: true });
    const result = await GET(new NextRequest(url, { headers: { authorization: "Bearer synthetic-long-secret" } }));
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ state: "imported", count: 3, batches: 2, caughtUp: true });
    expect(mock.collect).toHaveBeenCalledTimes(1);
  });
});
