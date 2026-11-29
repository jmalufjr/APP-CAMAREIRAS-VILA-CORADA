import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({
  identity: vi.fn(), admin: vi.fn(), collection: vi.fn(), adnDirect: vi.fn(),
}));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: mock.identity }));
vi.mock("@/gestao/lib/integrations/fiscal/fiscal-auth.server", () => ({ canStartFiscalSync: mock.admin }));
vi.mock("@/gestao/lib/integrations/fiscal/dfe/fiscal-collection.server", () => ({ runFiscalCollection: mock.collection }));
// A leitura direta do portal não pode mais ser chamada por esta rota: ela não tem trava nem tempo de espera.
vi.mock("@/gestao/lib/integrations/fiscal/adn-sync.server", () => ({ collectConfiguredAdnBatches: mock.adnDirect }));
import { GET, POST } from "./route";

const request = (origin: string) => new NextRequest("https://vila-corada.example/api/fiscal/sync", {
  method: "POST", headers: { origin, host: "vila-corada.example" },
});
const cron = () => new NextRequest("https://vila-corada.example/api/fiscal/sync", { headers: { authorization: "Bearer synthetic-long-secret" } });
/** Resultado da fonte NFS-e como a coleta única devolve. */
const nfse = (status: string, values: Record<string, unknown> = {}) => ({
  startedAt: "", finishedAt: "", message: "",
  sources: [{ source: "nfse", label: "NFS-e", status, statusCode: null, message: "", documents: 0, batches: 0, hasMore: false, blockedUntil: null,
    acknowledged: 0, completed: 0, ...values }],
});

beforeEach(() => {
  mock.identity.mockReturnValue({ username: "joao:admin" });
  mock.admin.mockResolvedValue(true);
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

describe("manual fiscal synchronization gate", () => {
  it("rejects cross-origin requests before checking identity", async () => {
    expect((await POST(request("https://foreign.example"))).status).toBe(403);
    expect(mock.identity).not.toHaveBeenCalled();
    expect(mock.collection).not.toHaveBeenCalled();
  });

  it("accepts the public host when the internal request URL uses a deployment host", async () => {
    mock.collection.mockResolvedValue(nfse("empty", { batches: 1 }));
    const proxied = new NextRequest("https://internal-deployment.vercel.app/api/fiscal/sync", {
      method: "POST", headers: { origin: "https://vila-corada.example", host: "vila-corada.example" },
    });
    const result = await POST(proxied);
    expect(result.status).toBe(303);
    expect(result.headers.get("location")).toBe("https://vila-corada.example/gestao/fiscal/situacao?resultado=sem-novos");
  });

  it("rejects a non-administrator or a request without session, without collecting", async () => {
    mock.admin.mockResolvedValue(false);
    expect((await POST(request("https://vila-corada.example"))).status).toBe(403);
    mock.admin.mockResolvedValue(true);
    mock.identity.mockReturnValue(null);
    expect((await POST(request("https://vila-corada.example"))).status).toBe(403);
    expect(mock.collection).not.toHaveBeenCalled();
  });

  it("redirects after one collection and never returns fiscal payload", async () => {
    mock.collection.mockResolvedValue(nfse("ok", { documents: 2, batches: 1 }));
    const result = await POST(request("https://vila-corada.example"));
    expect(result.status).toBe(303);
    expect(result.headers.get("location")).toBe("https://vila-corada.example/gestao/fiscal/situacao?resultado=importado");
    expect(mock.collection).toHaveBeenCalledTimes(1);
  });

  it("redacts upstream errors", async () => {
    mock.collection.mockRejectedValue(new Error("sensitive certificate detail"));
    const result = await POST(request("https://vila-corada.example"));
    expect(result.status).toBe(303);
    expect(result.headers.get("location")).toBe("https://vila-corada.example/gestao/fiscal/situacao?resultado=falha");
  });

  it("requires the cron secret for scheduled collection", async () => {
    vi.stubEnv("CRON_SECRET", "synthetic-long-secret");
    const url = "https://vila-corada.example/api/fiscal/sync";
    expect((await GET(new NextRequest(url))).status).toBe(401);
    expect((await GET(new NextRequest(url, { headers: { authorization: "Bearer synthetic-long-secreT" } }))).status).toBe(401);
    expect(mock.collection).not.toHaveBeenCalled();
    mock.collection.mockResolvedValue(nfse("ok", { documents: 3, batches: 2 }));
    const result = await GET(cron());
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ state: "imported", count: 3, batches: 2, caughtUp: true });
    expect(mock.collection).toHaveBeenCalledTimes(1);
  });
});

describe("a rota antiga passa pela mesma trava e pelo mesmo tempo de espera da coleta única", () => {
  it("POST e GET pedem só a NFS-e à coleta única e nunca leem o portal direto", async () => {
    vi.stubEnv("CRON_SECRET", "synthetic-long-secret");
    mock.collection.mockResolvedValue(nfse("empty", { batches: 1 }));
    await POST(request("https://vila-corada.example"));
    await GET(cron());
    expect(mock.collection.mock.calls.map(call => call[0])).toEqual([
      { trigger: "manual", actor: "joao:admin", sources: ["nfse"] },
      { trigger: "cron", actor: "cron", sources: ["nfse"] },
    ]);
    expect(mock.adnDirect).not.toHaveBeenCalled();
  });

  it("fonte em tempo de espera ou com outra execução em andamento: nada é consultado e a resposta não é de falha", async () => {
    vi.stubEnv("CRON_SECRET", "synthetic-long-secret");
    for (const status of ["blocked", "running"]) {
      mock.collection.mockResolvedValue(nfse(status, { statusCode: status === "blocked" ? "WAITING" : "RUNNING", blockedUntil: "2026-11-29T13:40:00Z" }));
      const manual = await POST(request("https://vila-corada.example"));
      expect(manual.headers.get("location")).toBe("https://vila-corada.example/gestao/fiscal/situacao?resultado=sem-novos");
      const scheduled = await GET(cron());
      expect(scheduled.status).toBe(200);
      expect(await scheduled.json()).toEqual({ state: "skipped", count: 0, batches: 0, caughtUp: false });
    }
    expect(mock.adnDirect).not.toHaveBeenCalled();
  });

  it("leitura que parou no meio continua 'parcial', com o código curto quando parou por limite do serviço", async () => {
    vi.stubEnv("CRON_SECRET", "synthetic-long-secret");
    mock.collection.mockResolvedValue(nfse("partial", { documents: 200, batches: 4, hasMore: true }));
    expect((await POST(request("https://vila-corada.example"))).headers.get("location")).toContain("resultado=parcial");
    expect(await (await GET(cron())).json()).toEqual({ state: "partial", count: 200, batches: 4, caughtUp: false });
    mock.collection.mockResolvedValue(nfse("blocked", { documents: 50, batches: 1, hasMore: true, statusCode: "ADN_HTTP_429" }));
    expect((await POST(request("https://vila-corada.example"))).headers.get("location")).toContain("resultado=parcial");
    expect(await (await GET(cron())).json()).toEqual({ state: "partial", count: 50, batches: 1, caughtUp: false, errorCode: "ADN_HTTP_429" });
  });

  it("falha, coleta desligada ou resposta sem a fonte: 503 com código curto no agendador e 'falha' na tela", async () => {
    vi.stubEnv("CRON_SECRET", "synthetic-long-secret");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const expected: [unknown, string][] = [
      [nfse("failed", { statusCode: "ADN_HTTP_503" }), "ADN_HTTP_503"],
      [nfse("disabled"), "FISCAL_COLLECTION_DISABLED"],
      [{ startedAt: "", finishedAt: "", message: "", sources: [] }, "FISCAL_COLLECTION_FAILED"],
    ];
    for (const [collected, code] of expected) {
      mock.collection.mockResolvedValue(collected);
      const scheduled = await GET(cron());
      expect(scheduled.status).toBe(503);
      expect(await scheduled.json()).toEqual({ error: "Consulta fiscal indisponível.", code });
      expect((await POST(request("https://vila-corada.example"))).headers.get("location")).toContain("resultado=falha");
    }
    vi.restoreAllMocks();
  });
});
