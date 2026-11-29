import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ identity: vi.fn(), admin: vi.fn(), switches: vi.fn(), run: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: mock.identity }));
vi.mock("@/gestao/lib/integrations/fiscal/fiscal-auth.server", () => ({ canStartFiscalSync: mock.admin }));
vi.mock("@/gestao/lib/integrations/fiscal/dfe/fiscal-collection.server", () => ({
  fiscalCollectionSwitches: mock.switches, runFiscalCollection: mock.run,
}));
import { GET, POST, maxDuration } from "./route";

const URL = "https://vila-corada.example/gestao/api/fiscal/coletar";
const SECRET = "synthetic-cron-secret";
const cron = (authorization?: string) => new NextRequest(URL, { headers: authorization ? { authorization } : {} });
const post = (body?: string, origin = "https://vila-corada.example") => new NextRequest(URL, {
  method: "POST", headers: { origin, host: "vila-corada.example", ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body } : {}),
});
const source = (name: string, status: string, documents = 0) => ({ source: name, label: name, status, statusCode: null, message: "ok", documents,
  batches: 0, hasMore: false, blockedUntil: null, acknowledged: 0, completed: 0 });
const collected = (sources: ReturnType<typeof source>[], message = "Atualização concluída: nenhum documento novo.") =>
  ({ startedAt: "2026-11-29T13:00:00.000Z", finishedAt: "2026-11-29T13:00:05.000Z", message, sources });

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", SECRET);
  mock.switches.mockReturnValue({ nfse: true, dfe: true, acknowledgement: false });
  mock.identity.mockReturnValue({ username: "joao:admin", pageAccess: ["fiscal_documents"], joao: true });
  mock.admin.mockResolvedValue(true);
  mock.run.mockResolvedValue(collected([source("nfse", "empty"), source("nfe", "empty"), source("cte", "empty")]));
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

describe("coleta agendada (GET)", () => {
  it("sem Bearer, com segredo errado ou sem CRON_SECRET configurado: 401 e nada roda", async () => {
    for (const authorization of [undefined, "Bearer errado", SECRET, `bearer ${SECRET}`, `Bearer ${SECRET}x`, "Bearer"]) {
      const response = await GET(cron(authorization));
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ ok: false, code: "UNAUTHORIZED", message: "Acesso não autorizado." });
    }
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(cron("Bearer "))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", undefined);
    expect((await GET(cron("Bearer undefined"))).status).toBe(401);
    expect(mock.switches).not.toHaveBeenCalled();
    expect(mock.run).not.toHaveBeenCalled();
  });

  it("senha própria do agendador do banco (FISCAL_COLLECT_SECRET): aceita a certa, recusa a errada e a vazia", async () => {
    vi.stubEnv("FISCAL_COLLECT_SECRET", "senha-do-agendador-do-banco");
    expect((await GET(cron("Bearer senha-do-agendador-do-banco"))).status).toBe(200);
    expect((await GET(cron(`Bearer ${SECRET}`))).status).toBe(200);
    expect((await GET(cron("Bearer senha-do-agendador-do-bancox"))).status).toBe(401);
    vi.stubEnv("FISCAL_COLLECT_SECRET", "");
    expect((await GET(cron("Bearer "))).status).toBe(401);
    expect((await GET(cron("Bearer senha-do-agendador-do-banco"))).status).toBe(401);
  });

  it("chaves de coleta desligadas: 204 sem corpo e sem consultar nada", async () => {
    mock.switches.mockReturnValue({ nfse: false, dfe: false, acknowledgement: false });
    const response = await GET(cron(`Bearer ${SECRET}`));
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
    expect(mock.run).not.toHaveBeenCalled();
  });

  it("com o segredo certo roda as três fontes como 'cron' e devolve o resumo por fonte", async () => {
    const response = await GET(cron(`Bearer ${SECRET}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mock.run).toHaveBeenCalledWith({ trigger: "cron", actor: "cron" });
    const body = await response.json();
    expect(body).toMatchObject({ ok: true, message: "Atualização concluída: nenhum documento novo." });
    expect(body.sources.map((item: { source: string }) => item.source)).toEqual(["nfse", "nfe", "cte"]);
  });

  it("basta uma das coletas ligada para rodar; todas as fontes ligadas com falha respondem 503", async () => {
    mock.switches.mockReturnValue({ nfse: false, dfe: true, acknowledgement: false });
    mock.run.mockResolvedValue(collected([source("nfse", "disabled"), source("nfe", "failed"), source("cte", "failed")], "Não foi possível buscar as notas agora."));
    const response = await GET(cron(`Bearer ${SECRET}`));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, code: "COLLECTION_FAILED", message: "Não foi possível buscar as notas agora." });
  });

  it("erro inesperado não vaza texto", async () => {
    mock.run.mockRejectedValue(new Error("detalhe sensível do certificado"));
    const response = await GET(cron(`Bearer ${SECRET}`));
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("sensível");
  });

  it("a rota tem 60 s para trabalhar", () => {
    expect(maxDuration).toBe(60);
  });
});

describe("atualizar agora (POST)", () => {
  it("recusa outra origem antes de olhar a sessão", async () => {
    const response = await POST(post(undefined, "https://outro.example"));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ ok: false, code: "FORBIDDEN_ORIGIN" });
    expect(mock.identity).not.toHaveBeenCalled();
    expect(mock.run).not.toHaveBeenCalled();
  });

  it("sem sessão ou sem ser administrador: 403 e nada roda (o segredo do agendador não serve aqui)", async () => {
    mock.identity.mockReturnValue(null);
    expect((await POST(post())).status).toBe(403);
    mock.identity.mockReturnValue({ username: "joao:leitura", pageAccess: ["fiscal_documents"], readOnly: true });
    mock.admin.mockResolvedValue(false);
    const response = await POST(post());
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ ok: false, code: "FORBIDDEN", message: "Você não tem permissão para atualizar as notas." });
    const withSecret = new NextRequest(URL, { method: "POST", headers: { origin: "https://vila-corada.example", host: "vila-corada.example", authorization: `Bearer ${SECRET}` } });
    expect((await POST(withSecret)).status).toBe(403);
    expect(mock.run).not.toHaveBeenCalled();
  });

  it("coleta desligada responde erro claro, sem rodar", async () => {
    mock.switches.mockReturnValue({ nfse: false, dfe: false, acknowledgement: false });
    const response = await POST(post());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: "COLLECTION_DISABLED", message: "A busca automática de notas está desligada no servidor." });
    expect(mock.run).not.toHaveBeenCalled();
  });

  it("administrador roda a coleta manual com o próprio nome e recebe o resumo", async () => {
    mock.run.mockResolvedValue(collected([source("nfse", "empty"), source("nfe", "ok", 3), source("cte", "blocked")], "Atualização concluída: 3 documentos novos."));
    const response = await POST(post());
    expect(response.status).toBe(200);
    expect(mock.run).toHaveBeenCalledWith({ trigger: "manual", actor: "joao:admin" });
    expect(await response.json()).toMatchObject({ ok: true, message: "Atualização concluída: 3 documentos novos." });
  });

  it("aceita escolher as fontes e recusa corpo inválido", async () => {
    await POST(post(JSON.stringify({ sources: ["cte", "nfe", "cte"] })));
    expect(mock.run).toHaveBeenLastCalledWith({ trigger: "manual", actor: "joao:admin", sources: ["cte", "nfe"] });
    await POST(post("{}"));
    expect(mock.run).toHaveBeenLastCalledWith({ trigger: "manual", actor: "joao:admin" });
    mock.run.mockClear();
    for (const body of ["não é json", "[]", JSON.stringify({ sources: [] }), JSON.stringify({ sources: ["nfce"] }), JSON.stringify({ sources: "nfe" }), "x".repeat(600)]) {
      const response = await POST(post(body));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    }
    expect(mock.run).not.toHaveBeenCalled();
  });
});
