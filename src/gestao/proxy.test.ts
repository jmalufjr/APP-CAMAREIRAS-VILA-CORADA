import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));

import { createSessionToken, SESSION_COOKIE } from "./lib/auth/session-auth.server";
import * as appAccess from "./lib/auth/app-access";
import { gestaoProxy } from "./proxy";

const ORIGIN = "https://production.example.test";

/** `path` é o caminho INTERNO da área; o pedido sai com o prefixo real /gestao */
function request(path: string, token?: string, method = "GET") {
  return new NextRequest(`${ORIGIN}/gestao${path === "/" ? "" : path}`, {
    headers: token ? { cookie: `${SESSION_COOKIE}=${token}` } : {}, method,
  });
}

describe("proxy de sessão da área /gestao", () => {
  beforeEach(() => {
    vi.stubEnv("GESTAO_ENABLED", "true");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("protege Lotes e não reabre a receita removida para administradores", () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    const token = createSessionToken(process.env.APP_SESSION_SECRET, Date.now(), 60);
    expect(gestaoProxy(request("/lotes", token)).status).toBe(200);
    expect(gestaoProxy(request("/lotes")).status).toBe(307);
    expect(gestaoProxy(request("/hospedagem/receita", token)).status).toBe(303);
    expect(gestaoProxy(request("/api/hospedagem/receita/sync", token)).status).toBe(403);
  });
  it("permite as rotas de sessão e assets necessários sem sessão", () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    const login = gestaoProxy(request("/login"));
    expect(login.status).toBe(200);
    expect(login.headers.get("cache-control")).toBe("private, no-store");
    expect(login.headers.get("referrer-policy")).toBe("no-referrer");
    expect(login.headers.get("x-robots-tag")).toContain("noindex");
    expect(gestaoProxy(request("/api/auth/login")).status).toBe(200);
    expect(gestaoProxy(request("/api/auth/logout")).status).toBe(200);
    expect(gestaoProxy(request("/icon.svg")).status).toBe(200);
    expect(gestaoProxy(request("/banks/banco-do-brasil-logo.svg")).status).toBe(200);
    expect(gestaoProxy(request("/banks/banco-do-brasil-symbol.svg")).status).toBe(200);
    expect(gestaoProxy(request("/ota/airbnb.ico")).status).toBe(200);
    expect(gestaoProxy(request("/ota/decolar.svg")).status).toBe(200);
    expect(gestaoProxy(request("/ota/expedia.svg")).status).toBe(200);
    expect(gestaoProxy(request("/ota/private.json")).status).toBe(307);
    expect(gestaoProxy(request("/reservas")).status).toBe(307);
    expect(gestaoProxy(request("/nao-existe")).status).toBe(307);
  });

  it("não tem mais o atalho de /_next: sob /gestao ele exige sessão como qualquer caminho", () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    expect(gestaoProxy(request("/_next/static/app.js")).status).toBe(307);
    expect(gestaoProxy(request("/_next/image/x")).status).toBe(307);
  });

  it("redireciona para o login da área, com o prefixo, inclusive em endereço terminado em imagem", () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    for (const path of ["/", "/reservas", "/reservas/x.png", "/qualquer/coisa.svg"]) {
      const response = gestaoProxy(request(path));
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(`${ORIGIN}/gestao/login`);
    }
  });

  it("endereço codificado com %XX passa pelo mesmo controle: sem sessão não abre página nem API", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    const encoded = (path: string, token?: string) => new NextRequest(`${ORIGIN}${path}`, {
      headers: token ? { cookie: `${SESSION_COOKIE}=${token}`, "x-vila-real-data-authorized": "1" } : { "x-vila-real-data-authorized": "1" },
    });
    for (const path of ["/%67estao/reservas", "/gestao%2Freservas", "/gest%61o/fiscal/notas", "/gestao/%72eservas"]) {
      const page = gestaoProxy(encoded(path));
      expect(page.status).toBe(307);
      expect(page.headers.get("location")).toBe(`${ORIGIN}/gestao/login`);
    }
    for (const path of ["/%67estao/api/lotes", "/gestao%2Fapi%2Flotes", "/gestao/%61pi/users"]) {
      const api = gestaoProxy(encoded(path));
      expect(api.status).toBe(401);
      await expect(api.json()).resolves.toEqual({ error: "Não autenticado." });
    }
    // a permissão por página vale para o caminho decodificado: quem não tem "usuários" não entra por /%75suarios
    const limited = createSessionToken(process.env.APP_SESSION_SECRET, { username: "operador", pageAccess: ["reservations"] });
    expect(gestaoProxy(encoded("/gestao/%75suarios", limited)).status).toBe(303);
    expect(gestaoProxy(encoded("/%67estao/api/users", limited)).status).toBe(403);
    vi.stubEnv("GESTAO_ENABLED", "false");
    expect(gestaoProxy(encoded("/%67estao/reservas")).status).toBe(404);
  });

  it("autoriza páginas, assets protegidos e 404 somente com sessão válida", () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    const token = createSessionToken(process.env.APP_SESSION_SECRET, Date.now(), 60);
    expect(gestaoProxy(request("/", token)).status).toBe(303);
    expect(gestaoProxy(request("/reservas", token)).status).toBe(200);
    expect(gestaoProxy(request("/icon.svg", token)).status).toBe(200);
  });

  it("envia um usuário para a primeira página permitida, sem ciclo na raiz", () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    const token = createSessionToken(process.env.APP_SESSION_SECRET, { username: "operador", pageAccess: ["reservations"] });
    const response = gestaoProxy(request("/", token));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/gestao/reservas`);
    expect(gestaoProxy(request("/reservas", token)).status).toBe(200);
  });

  it("nega página e API não liberadas sem devolver HTML para o cliente", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    const token = createSessionToken(process.env.APP_SESSION_SECRET, { username: "operador", pageAccess: ["reservations"] });

    const page = gestaoProxy(request("/hospedagem/receita", token));
    expect(page.status).toBe(303);
    expect(page.headers.get("location")).toBe(`${ORIGIN}/gestao/reservas`);

    const api = gestaoProxy(request("/api/financeiro/recebimentos", token));
    expect(api.status).toBe(403);
    await expect(api.json()).resolves.toEqual({ error: "Acesso não autorizado para esta página." });
  });

  it("responde 401 em APIs sem sessão em vez de redirecionar para HTML", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    const response = gestaoProxy(request("/api/financeiro/recebimentos"));
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Não autenticado." });
    const lotes = gestaoProxy(request("/api/lotes"));
    expect(lotes.status).toBe(401);
    expect(lotes.headers.get("content-type")).toContain("application/json");
  });

  it("libera somente as rotas GET agendadas com segredo em produção, inclusive a de consumo", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("CRON_SECRET", "synthetic-cron-secret");
    for (const route of ["/api/fiscal/sync", "/api/consumo/sincronizar", "/api/lotes/sincronizar"]) {
      const path = `${ORIGIN}/gestao${route}`;
      const authorized = new NextRequest(path, { headers: { authorization: "Bearer synthetic-cron-secret" } });
      expect(gestaoProxy(authorized).status).toBe(200);
      expect(gestaoProxy(new NextRequest(path)).status).toBe(401);
      expect(gestaoProxy(new NextRequest(path, { headers: { authorization: "Bearer incorrect-secret" } })).status).toBe(401);
      expect(gestaoProxy(new NextRequest(path, { method: "POST", headers: { authorization: "Bearer synthetic-cron-secret" } })).status).toBe(401);
      vi.stubEnv("VERCEL_ENV", "preview");
      expect(gestaoProxy(authorized).status).toBe(401);
      vi.stubEnv("VERCEL_ENV", "production");
    }
    // o segredo só vale nas três rotas exatas
    const outra = new NextRequest(`${ORIGIN}/gestao/api/consumo/importar`, { headers: { authorization: "Bearer synthetic-cron-secret" } });
    expect(gestaoProxy(outra).status).toBe(401);
    // sem CRON_SECRET configurado, nenhum cabeçalho libera
    vi.stubEnv("CRON_SECRET", undefined);
    const semSegredo = new NextRequest(`${ORIGIN}/gestao/api/consumo/sincronizar`, { headers: { authorization: "Bearer undefined" } });
    expect(gestaoProxy(semSegredo).status).toBe(401);
  });

  it("permite APIs internas da reserva e rejeita a permissão de receita retirada", () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    const reservationToken = createSessionToken(process.env.APP_SESSION_SECRET, { username: "reservas", pageAccess: ["reservations"] });
    const revenueToken = createSessionToken(process.env.APP_SESSION_SECRET, { username: "receita", pageAccess: ["lodging_revenue"] });
    const path = "/api/reservations/ABC/receivables/receivable-id";

    expect(gestaoProxy(request(path, reservationToken)).status).toBe(200);
    expect(gestaoProxy(request(path, revenueToken)).status).toBe(401);
  });

  it("viewer consulta todas as páginas, mas não altera APIs nem server actions", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    const token = createSessionToken(process.env.APP_SESSION_SECRET, {
      username: "synthetic-viewer", pageAccess: ["reservations", "consumption", "batches", "financial_accounts", "financial_receipts"], readOnly: true,
    });
    for (const path of ["/reservas", "/consumo", "/lotes", "/financeiro/contas", "/financeiro/contas-a-receber"]) {
      expect(gestaoProxy(request(path, token)).status).toBe(200);
      expect(gestaoProxy(request(path, token, "POST")).status).toBe(403);
    }
    const mutation = gestaoProxy(request("/api/consumo/importar", token, "POST"));
    expect(mutation.status).toBe(403);
    await expect(mutation.json()).resolves.toEqual({ error: "Acesso somente para consulta." });
    expect(gestaoProxy(request("/api/auth/logout", token, "POST")).status).toBe(200);
  });

  it("impede reabrir dashboards mesmo com permissões antigas no cookie", () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    const token = createSessionToken(process.env.APP_SESSION_SECRET, { username: "hospedagem", pageAccess: ["reservations", "dashboard_lodging"] });

    expect(gestaoProxy(request("/dashboard/hospedagem", token)).status).toBe(303);
    expect(gestaoProxy(request("/dashboard/bar", token)).status).toBe(303);
    expect(gestaoProxy(request("/dashboard/consolidado", token)).status).toBe(303);
  });

  it("com a chave desligada responde 404 em tudo e 204 só no GET das três rotas agendadas", () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    const token = createSessionToken(process.env.APP_SESSION_SECRET, Date.now(), 60);
    for (const valor of [undefined, "false", "TRUE", "1"]) {
      vi.stubEnv("GESTAO_ENABLED", valor);
      for (const path of ["/", "/login", "/reservas", "/api/auth/login", "/api/lotes", "/icon.svg", "/ota/decolar.svg"]) {
        const semSessao = gestaoProxy(request(path));
        expect(semSessao.status).toBe(404);
        expect(semSessao.headers.get("location")).toBeNull();
        expect(gestaoProxy(request(path, token)).status).toBe(404);
        expect(gestaoProxy(request(path, token, "POST")).status).toBe(404);
      }
      for (const route of ["/api/fiscal/sync", "/api/consumo/sincronizar", "/api/lotes/sincronizar"]) {
        const cron = gestaoProxy(request(route));
        expect(cron.status).toBe(204);
        expect(cron.body).toBeNull();
        expect(gestaoProxy(request(route, undefined, "POST")).status).toBe(404);
        expect(gestaoProxy(request(`${route}/outra`)).status).toBe(404);
      }
    }
  });

  it("com a chave desligada não lê o segredo de sessão nem o do agendador", () => {
    vi.stubEnv("GESTAO_ENABLED", "false");
    const lidas: string[] = [];
    const original = process.env;
    process.env = new Proxy(original, {
      get(alvo, nome, receptor) {
        if (typeof nome === "string") lidas.push(nome);
        return Reflect.get(alvo, nome, receptor);
      },
    });
    try {
      expect(gestaoProxy(request("/reservas")).status).toBe(404);
      expect(gestaoProxy(request("/api/fiscal/sync")).status).toBe(204);
    } finally {
      process.env = original;
    }
    expect(lidas).toContain("GESTAO_ENABLED");
    expect(lidas).not.toContain("APP_SESSION_SECRET");
    expect(lidas).not.toContain("CRON_SECRET");
  });

  it("uma exceção interna devolve 404, sem propagar o erro", () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_SESSION_SECRET = "synthetic-session-secret";
    const token = createSessionToken(process.env.APP_SESSION_SECRET, Date.now(), 60);
    vi.spyOn(appAccess, "canAccessPath").mockImplementation(() => { throw new Error("falha sintética"); });
    const response = gestaoProxy(request("/reservas", token));
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
  });
});
