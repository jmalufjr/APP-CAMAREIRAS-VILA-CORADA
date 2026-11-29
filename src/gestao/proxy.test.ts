import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));

// Sessão do sistema principal SIMULADA: nenhum teste fala com o Supabase de verdade.
const joao = vi.hoisted(() => ({
  user: null as null | { id: string; email?: string | null },
  profile: null as null | { role: string; active: boolean },
  /** cookies que o Supabase "renovaria" durante getUser() */
  refreshed: [] as { name: string; value: string; options?: Record<string, unknown> }[],
  clients: 0,
  getUserCalls: 0,
  fail: false,
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: { cookies: { setAll: (c: typeof joao.refreshed) => void } }) => {
    joao.clients += 1;
    return {
      auth: {
        getUser: async () => {
          joao.getUserCalls += 1;
          if (joao.fail) throw new Error("falha sintética do Supabase");
          if (joao.refreshed.length) options.cookies.setAll(joao.refreshed);
          return { data: { user: joao.user } };
        },
      },
      from: () => {
        const query = { select: () => query, eq: () => query, single: async () => ({ data: joao.profile }) };
        return query;
      },
    };
  },
}));

import { createSessionToken, getSessionIdentity, JOAO_SESSION_TTL_SECONDS, SESSION_COOKIE, supabaseSessionBinding, type SessionIdentity } from "./lib/auth/session-auth.server";
import * as appAccess from "./lib/auth/app-access";
import { gestaoProxy } from "./proxy";

const ORIGIN = "https://production.example.test";
const SECRET = "synthetic-session-secret";

/** cookie de sessão do sistema principal (Supabase) SINTÉTICO que acompanha os pedidos dos testes */
const SB_COOKIE = "sb-synthetic-auth-token";
const SB_ADMIN = "sessao-sintetica-do-admin";
const bindingOf = (sb: string) => supabaseSessionBinding(sb.split("; ").map((part) => {
  const at = part.indexOf("=");
  return { name: part.slice(0, at), value: part.slice(at + 1) };
}), SECRET)!;
const cookieHeader = (token?: string, sb: string | null = `${SB_COOKIE}=${SB_ADMIN}`) =>
  [sb, token ? `${SESSION_COOKIE}=${token}` : null].filter(Boolean).join("; ");

/**
 * `path` é o caminho INTERNO da área; o pedido sai com o prefixo real /gestao.
 * `sb`: cookies do sistema principal no pedido ("nome=valor; ..."); null = navegador sem sessão principal.
 */
function request(path: string, token?: string, method = "GET", sb: string | null = `${SB_COOKIE}=${SB_ADMIN}`) {
  const cookie = cookieHeader(token, sb);
  return new NextRequest(`${ORIGIN}/gestao${path === "/" ? "" : path}`, { headers: cookie ? { cookie } : {}, method });
}
/** cookie da área com a marca "emitido pela sessão principal" (o único tipo que o proxy aceita) */
function areaToken(identity: Partial<SessionIdentity> = {}, nowMs = Date.now(), ttl = JOAO_SESSION_TTL_SECONDS) {
  return createSessionToken(SECRET, {
    username: "joao:admin@example.test", pageAccess: appAccess.allPageKeys, joao: true, binding: bindingOf(`${SB_COOKIE}=${SB_ADMIN}`), ...identity,
  }, nowMs, ttl);
}
function loginAs(kind: "admin" | "camareira" | "inativo" | "sem-perfil" | "ninguem") {
  joao.user = kind === "ninguem" ? null : { id: "00000000-0000-4000-8000-000000000001", email: "Admin@Example.test" };
  joao.profile = kind === "admin" ? { role: "admin", active: true }
    : kind === "camareira" ? { role: "camareira", active: true }
    : kind === "inativo" ? { role: "admin", active: false }
    : null;
}
/** o cookie da área que o proxy injetou no PEDIDO que segue para a página/rota */
function forwardedAreaCookie(response: Response) {
  const header = response.headers.get("x-middleware-request-cookie") ?? "";
  return header.split("; ").find((part) => part.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
}

describe("proxy da área /gestao: entrada pela sessão do sistema principal", () => {
  beforeEach(() => {
    vi.stubEnv("GESTAO_ENABLED", "true");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("APP_SESSION_SECRET", SECRET);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.supabase.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-anon-key");
    loginAs("ninguem");
    joao.refreshed = [];
    joao.clients = 0;
    joao.getUserCalls = 0;
    joao.fail = false;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("administrador ativo entra direto e recebe o cookie da área de 15 minutos, no pedido e na resposta", async () => {
    loginAs("admin");
    for (const path of ["/", "/reservas", "/lotes", "/fiscal/emissao", "/api/lotes"]) {
      const response = await gestaoProxy(request(path));
      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
      const cookie = response.cookies.get(SESSION_COOKIE);
      expect(cookie?.maxAge).toBe(900);
      expect(cookie?.httpOnly).toBe(true);
      expect(cookie?.secure).toBe(true);
      expect(cookie?.sameSite).toBe("strict");
      expect(cookie?.path).toBe("/gestao");
      const identity = getSessionIdentity(cookie?.value, SECRET);
      expect(identity).toEqual({
        username: "joao:admin@example.test", pageAccess: appAccess.allPageKeys, joao: true, binding: bindingOf(`${SB_COOKIE}=${SB_ADMIN}`),
      });
      // vence em 15 min: um segundo depois disso já não vale
      expect(getSessionIdentity(cookie?.value, SECRET, process.env, Date.now() + 14 * 60 * 1000)).not.toBeNull();
      expect(getSessionIdentity(cookie?.value, SECRET, process.env, Date.now() + 15 * 60 * 1000 + 1000)).toBeNull();
      // layout, páginas e rotas leem o cookie do PEDIDO: ele segue adiante já neste pedido
      expect(forwardedAreaCookie(response)).toBe(cookie?.value);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("com cookie da área válido não consulta o sistema principal nem emite cookie novo", async () => {
    loginAs("ninguem");
    const response = await gestaoProxy(request("/reservas", areaToken()));
    expect(response.status).toBe(200);
    expect(response.cookies.get(SESSION_COOKIE)).toBeUndefined();
    expect(joao.clients).toBe(0);
  });

  it("cookie vencido é re-emitido pela sessão principal, em página, API e POST", async () => {
    loginAs("admin");
    const vencido = areaToken({}, Date.now() - 16 * 60 * 1000);
    expect(getSessionIdentity(vencido, SECRET)).toBeNull();
    for (const [path, method] of [["/reservas", "GET"], ["/api/lotes", "POST"], ["/reservas", "POST"]] as const) {
      const response = await gestaoProxy(request(path, vencido, method));
      expect(response.status).toBe(200);
      const novo = response.cookies.get(SESSION_COOKIE)?.value;
      expect(novo).toBeTruthy();
      expect(novo).not.toBe(vencido);
      expect(getSessionIdentity(novo, SECRET)?.joao).toBe(true);
      expect(forwardedAreaCookie(response)).toBe(novo);
    }
    expect(joao.getUserCalls).toBe(3);
  });

  it("cookie vencido e sessão principal encerrada: a área fecha", async () => {
    loginAs("ninguem");
    const vencido = areaToken({}, Date.now() - 16 * 60 * 1000);
    const page = await gestaoProxy(request("/reservas", vencido));
    expect(page.status).toBe(307);
    expect(page.headers.get("location")).toBe(`${ORIGIN}/login`);
    expect((await gestaoProxy(request("/api/lotes", vencido))).status).toBe(401);
  });

  it("cookies antigos do login próprio (8 h, sem a marca) não valem: decide a sessão principal", async () => {
    const semMarca = createSessionToken(SECRET, { username: "operador", pageAccess: ["reservations"] });
    const legado = createSessionToken(SECRET, Date.now(), 60);
    expect(getSessionIdentity(semMarca, SECRET)).not.toBeNull();
    loginAs("ninguem");
    for (const token of [semMarca, legado]) {
      const page = await gestaoProxy(request("/reservas", token));
      expect(page.status).toBe(307);
      expect(page.headers.get("location")).toBe(`${ORIGIN}/login`);
      expect((await gestaoProxy(request("/api/reservas", token))).status).toBe(401);
    }
    // com administrador logado, o cookie antigo é substituído pelo novo (todas as páginas, 15 min)
    loginAs("admin");
    const response = await gestaoProxy(request("/lotes", semMarca));
    expect(response.status).toBe(200);
    expect(getSessionIdentity(response.cookies.get(SESSION_COOKIE)?.value, SECRET)?.username).toBe("joao:admin@example.test");
    expect(forwardedAreaCookie(response)).toBe(response.cookies.get(SESSION_COOKIE)?.value);
  });

  it("quem não está logado vai para o /login do sistema principal; API responde 401", async () => {
    loginAs("ninguem");
    for (const path of ["/", "/reservas", "/reservas/x.png", "/qualquer/coisa.svg", "/_next/static/app.js", "/ota/private.json", "/nao-existe"]) {
      const response = await gestaoProxy(request(path));
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(`${ORIGIN}/login`);
      expect(response.cookies.get(SESSION_COOKIE)).toBeUndefined();
    }
    const api = await gestaoProxy(request("/api/financeiro/recebimentos"));
    expect(api.status).toBe(401);
    await expect(api.json()).resolves.toEqual({ error: "Não autenticado." });
    const lotes = await gestaoProxy(request("/api/lotes"));
    expect(lotes.status).toBe(401);
    expect(lotes.headers.get("content-type")).toContain("application/json");
  });

  it("logado sem ser administrador ativo é barrado: página volta ao sistema principal, API responde 403", async () => {
    for (const kind of ["camareira", "inativo", "sem-perfil"] as const) {
      loginAs(kind);
      for (const path of ["/", "/reservas", "/fiscal/emissao"]) {
        const page = await gestaoProxy(request(path));
        expect(page.status).toBe(303);
        expect(page.headers.get("location")).toBe(`${ORIGIN}/`);
        expect(page.cookies.get(SESSION_COOKIE)).toBeUndefined();
      }
      const api = await gestaoProxy(request("/api/lotes", undefined, "POST"));
      expect(api.status).toBe(403);
      await expect(api.json()).resolves.toEqual({ error: "Acesso restrito a administradores." });
      expect(api.cookies.get(SESSION_COOKIE)).toBeUndefined();
    }
  });

  it("devolve ao navegador os cookies renovados do sistema principal em toda resposta", async () => {
    joao.refreshed = [{ name: "sb-synthetic-auth-token", value: "renovado", options: { path: "/", maxAge: 3600 } }];
    const expectRefreshed = (response: Awaited<ReturnType<typeof gestaoProxy>>) => {
      expect(response.cookies.get("sb-synthetic-auth-token")?.value).toBe("renovado");
      expect(response.cookies.get("sb-synthetic-auth-token")?.path).toBe("/");
    };
    loginAs("admin");
    const ok = await gestaoProxy(request("/reservas"));
    expect(ok.status).toBe(200);
    expectRefreshed(ok);
    // o token renovado também segue no pedido, para a página central ler a sessão já atualizada
    expect(ok.headers.get("x-middleware-request-cookie")).toContain("sb-synthetic-auth-token=renovado");
    // o cookie da área fica preso ao token JÁ renovado (o que o navegador terá depois desta resposta)
    const emitido = ok.cookies.get(SESSION_COOKIE)!.value;
    expect(getSessionIdentity(emitido, SECRET)?.binding).toBe(bindingOf("sb-synthetic-auth-token=renovado"));
    joao.refreshed = [];
    const antes = joao.getUserCalls;
    expect((await gestaoProxy(request("/reservas", emitido, "GET", "sb-synthetic-auth-token=renovado"))).status).toBe(200);
    expect(joao.getUserCalls).toBe(antes);
    joao.refreshed = [{ name: "sb-synthetic-auth-token", value: "renovado", options: { path: "/", maxAge: 3600 } }];
    const semPermissao = await gestaoProxy(request("/hospedagem/receita"));
    expect(semPermissao.status).toBe(303);
    expectRefreshed(semPermissao);
    loginAs("camareira");
    expectRefreshed(await gestaoProxy(request("/reservas")));
    expectRefreshed(await gestaoProxy(request("/api/lotes")));
    loginAs("ninguem");
    expectRefreshed(await gestaoProxy(request("/reservas")));
    expectRefreshed(await gestaoProxy(request("/api/lotes")));
  });

  it("a antiga tela de login redireciona para a entrada da área e o login por senha não existe mais", async () => {
    for (const kind of ["ninguem", "admin"] as const) {
      loginAs(kind);
      const login = await gestaoProxy(request("/login"));
      expect(login.status).toBe(303);
      expect(login.headers.get("location")).toBe(`${ORIGIN}/gestao`);
      expect(login.cookies.get(SESSION_COOKIE)).toBeUndefined();
      for (const method of ["GET", "POST"]) {
        const post = await gestaoProxy(request("/api/auth/login", undefined, method));
        expect(post.status).toBe(404);
        expect(post.headers.get("location")).toBeNull();
        expect(post.cookies.get(SESSION_COOKIE)).toBeUndefined();
      }
    }
    expect(joao.clients).toBe(0);
  });

  it("permite o botão de voltar ao sistema e os assets compartilhados sem sessão", async () => {
    const logout = await gestaoProxy(request("/api/auth/logout", undefined, "POST"));
    expect(logout.status).toBe(200);
    expect(logout.headers.get("cache-control")).toBe("private, no-store");
    expect(logout.headers.get("referrer-policy")).toBe("no-referrer");
    expect(logout.headers.get("x-robots-tag")).toContain("noindex");
    for (const path of ["/icon.svg", "/banks/banco-do-brasil-logo.svg", "/banks/banco-do-brasil-symbol.svg", "/ota/airbnb.ico", "/ota/decolar.svg", "/ota/expedia.svg"]) {
      expect((await gestaoProxy(request(path))).status).toBe(200);
    }
    expect(joao.clients).toBe(0);
  });

  it("protege Lotes e não reabre a receita removida para administradores", async () => {
    loginAs("admin");
    expect((await gestaoProxy(request("/lotes"))).status).toBe(200);
    const receita = await gestaoProxy(request("/hospedagem/receita"));
    expect(receita.status).toBe(303);
    expect(receita.headers.get("location")).toBe(`${ORIGIN}/gestao/reservas`);
    expect((await gestaoProxy(request("/api/hospedagem/receita/sync"))).status).toBe(403);
    expect((await gestaoProxy(request("/usuarios"))).status).toBe(303);
    expect((await gestaoProxy(request("/api/users"))).status).toBe(403);
  });

  it("endereço codificado com %XX passa pelo mesmo controle: sem sessão não abre página nem API", async () => {
    const encoded = (path: string, token?: string) => new NextRequest(`${ORIGIN}${path}`, {
      headers: { cookie: cookieHeader(token), "x-vila-real-data-authorized": "1" },
    });
    for (const path of ["/%67estao/reservas", "/gestao%2Freservas", "/gest%61o/fiscal/notas", "/gestao/%72eservas"]) {
      const page = await gestaoProxy(encoded(path));
      expect(page.status).toBe(307);
      expect(page.headers.get("location")).toBe(`${ORIGIN}/login`);
    }
    for (const path of ["/%67estao/api/lotes", "/gestao%2Fapi%2Flotes", "/gestao/%61pi/users"]) {
      const api = await gestaoProxy(encoded(path));
      expect(api.status).toBe(401);
      await expect(api.json()).resolves.toEqual({ error: "Não autenticado." });
    }
    // a permissão por página vale para o caminho decodificado
    const limited = areaToken({ username: "joao:limitado", pageAccess: ["reservations"] });
    expect((await gestaoProxy(encoded("/gestao/%75suarios", limited))).status).toBe(303);
    expect((await gestaoProxy(encoded("/%67estao/api/users", limited))).status).toBe(403);
    // o login antigo também não reabre por endereço codificado
    expect((await gestaoProxy(encoded("/gestao/%61pi/auth/login"))).status).toBe(404);
    vi.stubEnv("GESTAO_ENABLED", "false");
    expect((await gestaoProxy(encoded("/%67estao/reservas"))).status).toBe(404);
  });

  it("saiu do sistema principal: o cookie da área ainda dentro dos 15 min deixa de valer na hora", async () => {
    loginAs("ninguem");
    const token = areaToken();
    // o "Sair" do sistema principal apaga os cookies sb-*; o da área (path /gestao) continua no navegador
    for (const sb of [null, `${SB_COOKIE}=`, "sb-synthetic-auth-token-code-verifier=qualquer"]) {
      const page = await gestaoProxy(request("/financeiro/contas", token, "GET", sb));
      expect(page.status).toBe(307);
      expect(page.headers.get("location")).toBe(`${ORIGIN}/login`);
      expect(page.cookies.get(SESSION_COOKIE)).toBeUndefined();
      expect((await gestaoProxy(request("/api/financeiro/contas", token, "POST", sb))).status).toBe(401);
    }
    expect(joao.getUserCalls).toBe(6);
  });

  it("troca de usuário no mesmo navegador: camareira ou gerente NÃO herda a Gestão do administrador", async () => {
    const doAdmin = areaToken();
    for (const kind of ["camareira", "inativo", "sem-perfil"] as const) {
      loginAs(kind);
      const outraSessao = `${SB_COOKIE}=sessao-de-outra-pessoa`;
      const page = await gestaoProxy(request("/financeiro/contas", doAdmin, "GET", outraSessao));
      expect(page.status).toBe(303);
      expect(page.headers.get("location")).toBe(`${ORIGIN}/`);
      expect(page.cookies.get(SESSION_COOKIE)).toBeUndefined();
      const gravar = await gestaoProxy(request("/api/financeiro/contas", doAdmin, "POST", outraSessao));
      expect(gravar.status).toBe(403);
      expect(gravar.cookies.get(SESSION_COOKIE)).toBeUndefined();
    }
    expect(joao.getUserCalls).toBe(6);
  });

  it("troca de usuário para OUTRO administrador: o cookie é refeito com o nome de quem está logado agora", async () => {
    joao.user = { id: "00000000-0000-4000-8000-000000000002", email: "segundo@example.test" };
    joao.profile = { role: "admin", active: true };
    const outraSessao = `${SB_COOKIE}=sessao-do-segundo-admin`;
    const response = await gestaoProxy(request("/api/financeiro/contas", areaToken(), "POST", outraSessao));
    expect(response.status).toBe(200);
    const novo = getSessionIdentity(response.cookies.get(SESSION_COOKIE)?.value, SECRET);
    expect(novo?.username).toBe("joao:segundo@example.test");
    expect(novo?.binding).toBe(bindingOf(outraSessao));
    // a rota (auditoria) recebe o cookie novo, não o do administrador anterior
    expect(forwardedAreaCookie(response)).toBe(response.cookies.get(SESSION_COOKIE)?.value);
  });

  it("sessão principal em pedaços (.0, .1): qualquer pedaço diferente invalida; a ordem dos cookies não importa", async () => {
    loginAs("ninguem");
    const pedacos = `${SB_COOKIE}.0=parte-a; ${SB_COOKIE}.1=parte-b`;
    const token = areaToken({ binding: bindingOf(pedacos) });
    expect((await gestaoProxy(request("/reservas", token, "GET", pedacos))).status).toBe(200);
    expect((await gestaoProxy(request("/reservas", token, "GET", `${SB_COOKIE}.1=parte-b; ${SB_COOKIE}.0=parte-a`))).status).toBe(200);
    expect(joao.clients).toBe(0);
    expect((await gestaoProxy(request("/reservas", token, "GET", `${SB_COOKIE}.0=parte-a; ${SB_COOKIE}.1=outra`))).status).toBe(307);
    expect((await gestaoProxy(request("/reservas", token, "GET", `${SB_COOKIE}.0=parte-a`))).status).toBe(307);
  });

  it("cookie com a marca mas sem o vínculo (emitido pela versão anterior) não vale: confere a sessão principal", async () => {
    const semVinculo = createSessionToken(SECRET, { username: "joao:admin@example.test", pageAccess: appAccess.allPageKeys, joao: true }, Date.now(), JOAO_SESSION_TTL_SECONDS);
    loginAs("ninguem");
    expect((await gestaoProxy(request("/reservas", semVinculo))).status).toBe(307);
    loginAs("admin");
    const response = await gestaoProxy(request("/reservas", semVinculo));
    expect(response.status).toBe(200);
    expect(getSessionIdentity(response.cookies.get(SESSION_COOKIE)?.value, SECRET)?.binding).toBe(bindingOf(`${SB_COOKIE}=${SB_ADMIN}`));
  });

  it("vínculo calculado com outro segredo não serve", async () => {
    loginAs("ninguem");
    const forjado = areaToken({ binding: supabaseSessionBinding([{ name: SB_COOKIE, value: SB_ADMIN }], "outro-segredo")! });
    expect((await gestaoProxy(request("/reservas", forjado))).status).toBe(307);
  });

  it("administrador confirmado mas sem cookie de sessão principal no pedido: não emite cookie (404)", async () => {
    loginAs("admin");
    const response = await gestaoProxy(request("/reservas", undefined, "GET", null));
    expect(response.status).toBe(404);
    expect(response.cookies.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("endereço com barra codificada (%2F) não usa as liberações sem sessão", async () => {
    vi.stubEnv("CRON_SECRET", "synthetic-cron-secret");
    loginAs("ninguem");
    const raw = (path: string, init: ConstructorParameters<typeof NextRequest>[1] = {}) => new NextRequest(`${ORIGIN}${path}`, init);
    for (const method of ["GET", "POST"]) {
      expect((await gestaoProxy(raw("/gestao/api%2Fauth%2Flogout", { method }))).status).toBe(401);
      expect((await gestaoProxy(raw("/gestao/api/auth%2flogout", { method }))).status).toBe(401);
    }
    for (const path of ["/gestao/banks%2Fbanco-do-brasil-logo.svg", "/gestao%2Ficon.svg", "/gestao/ota%2fdecolar.svg", "/gestao/banks%5Cbanco-do-brasil-logo.svg"]) {
      expect((await gestaoProxy(raw(path))).status).toBe(307);
    }
    const cron = await gestaoProxy(raw("/gestao/api%2Ffiscal%2Fsync", { headers: { authorization: "Bearer synthetic-cron-secret" } }));
    expect(cron.status).toBe(401);
    expect(joao.getUserCalls).toBe(9);
    // escritos com barras de verdade continuam liberados, sem consultar o sistema principal
    expect((await gestaoProxy(raw("/gestao/api/auth/logout", { method: "POST" }))).status).toBe(200);
    expect((await gestaoProxy(raw("/gestao/icon.svg"))).status).toBe(200);
    expect((await gestaoProxy(raw("/gestao/api/fiscal/sync", { headers: { authorization: "Bearer synthetic-cron-secret" } }))).status).toBe(200);
    expect(joao.getUserCalls).toBe(9);
    // mesmo com sessão válida o endereço codificado não vira "voltar ao sistema": cai na regra geral de páginas (403)
    expect((await gestaoProxy(raw("/gestao/api%2Fauth%2Flogout", { method: "POST", headers: { cookie: cookieHeader(areaToken()) } }))).status).toBe(403);
  });

  it("a raiz é a página central: abre para quem tem sessão, sem ciclo de redirecionamento", async () => {
    const limited = areaToken({ username: "joao:limitado", pageAccess: ["reservations"] });
    expect((await gestaoProxy(request("/", limited))).status).toBe(200);
    expect((await gestaoProxy(request("/", areaToken()))).status).toBe(200);
    expect((await gestaoProxy(request("/reservas", limited))).status).toBe(200);
    expect((await gestaoProxy(request("/icon.svg", limited))).status).toBe(200);
  });

  it("nega página e API não liberadas sem devolver HTML para o cliente", async () => {
    const token = areaToken({ username: "joao:limitado", pageAccess: ["reservations"] });
    const page = await gestaoProxy(request("/hospedagem/receita", token));
    expect(page.status).toBe(303);
    expect(page.headers.get("location")).toBe(`${ORIGIN}/gestao/reservas`);
    const api = await gestaoProxy(request("/api/financeiro/recebimentos", token));
    expect(api.status).toBe(403);
    await expect(api.json()).resolves.toEqual({ error: "Acesso não autorizado para esta página." });
  });

  it("libera somente as rotas GET agendadas com segredo em produção, inclusive a de consumo", async () => {
    vi.stubEnv("CRON_SECRET", "synthetic-cron-secret");
    for (const route of ["/api/fiscal/coletar", "/api/fiscal/sync", "/api/consumo/sincronizar", "/api/lotes/sincronizar"]) {
      const path = `${ORIGIN}/gestao${route}`;
      const authorized = () => new NextRequest(path, { headers: { authorization: "Bearer synthetic-cron-secret" } });
      const ok = await gestaoProxy(authorized());
      expect(ok.status).toBe(200);
      expect(ok.cookies.get(SESSION_COOKIE)).toBeUndefined();
      expect(joao.clients).toBe(0);
      expect((await gestaoProxy(new NextRequest(path))).status).toBe(401);
      expect((await gestaoProxy(new NextRequest(path, { headers: { authorization: "Bearer incorrect-secret" } }))).status).toBe(401);
      expect((await gestaoProxy(new NextRequest(path, { method: "POST", headers: { authorization: "Bearer synthetic-cron-secret" } }))).status).toBe(401);
      vi.stubEnv("VERCEL_ENV", "preview");
      expect((await gestaoProxy(authorized())).status).toBe(401);
      vi.stubEnv("VERCEL_ENV", "production");
      joao.clients = 0;
    }
    // o segredo só vale nas três rotas exatas
    const outra = new NextRequest(`${ORIGIN}/gestao/api/consumo/importar`, { headers: { authorization: "Bearer synthetic-cron-secret" } });
    expect((await gestaoProxy(outra)).status).toBe(401);
    // sem CRON_SECRET configurado, nenhum cabeçalho libera
    vi.stubEnv("CRON_SECRET", undefined);
    const semSegredo = new NextRequest(`${ORIGIN}/gestao/api/consumo/sincronizar`, { headers: { authorization: "Bearer undefined" } });
    expect((await gestaoProxy(semSegredo)).status).toBe(401);
  });

  it("permite APIs internas da reserva e rejeita a permissão de receita retirada", async () => {
    const reservationToken = areaToken({ username: "joao:reservas", pageAccess: ["reservations"] });
    const revenueToken = areaToken({ username: "joao:receita", pageAccess: ["lodging_revenue" as never] });
    const path = "/api/reservations/ABC/receivables/receivable-id";
    expect((await gestaoProxy(request(path, reservationToken))).status).toBe(200);
    // sem nenhuma página válida o cookie não vale; sem sessão principal, 401
    expect((await gestaoProxy(request(path, revenueToken))).status).toBe(401);
  });

  it("identidade somente leitura consulta, mas não altera APIs nem server actions", async () => {
    const token = areaToken({
      username: "joao:consulta", pageAccess: ["reservations", "consumption", "batches", "financial_accounts", "financial_receipts"], readOnly: true,
    });
    for (const path of ["/reservas", "/consumo", "/lotes", "/financeiro/contas", "/financeiro/contas-a-receber"]) {
      expect((await gestaoProxy(request(path, token))).status).toBe(200);
      expect((await gestaoProxy(request(path, token, "POST"))).status).toBe(403);
    }
    const mutation = await gestaoProxy(request("/api/consumo/importar", token, "POST"));
    expect(mutation.status).toBe(403);
    await expect(mutation.json()).resolves.toEqual({ error: "Acesso somente para consulta." });
    expect((await gestaoProxy(request("/api/auth/logout", token, "POST"))).status).toBe(200);
  });

  it("impede reabrir dashboards mesmo com permissões antigas no cookie", async () => {
    const token = areaToken({ username: "joao:hospedagem", pageAccess: ["reservations", "dashboard_lodging" as never] });
    expect((await gestaoProxy(request("/dashboard/hospedagem", token))).status).toBe(303);
    expect((await gestaoProxy(request("/dashboard/bar", token))).status).toBe(303);
    expect((await gestaoProxy(request("/dashboard/consolidado", token))).status).toBe(303);
  });

  it("com a chave desligada responde 404 em tudo e 204 só no GET das três rotas agendadas, sem consultar o sistema principal", async () => {
    loginAs("admin");
    const token = areaToken();
    for (const valor of [undefined, "false", "TRUE", "1"]) {
      vi.stubEnv("GESTAO_ENABLED", valor);
      for (const path of ["/", "/login", "/reservas", "/api/auth/login", "/api/auth/logout", "/api/lotes", "/icon.svg", "/ota/decolar.svg"]) {
        const semSessao = await gestaoProxy(request(path));
        expect(semSessao.status).toBe(404);
        expect(semSessao.headers.get("location")).toBeNull();
        expect(semSessao.cookies.get(SESSION_COOKIE)).toBeUndefined();
        expect((await gestaoProxy(request(path, token))).status).toBe(404);
        expect((await gestaoProxy(request(path, token, "POST"))).status).toBe(404);
      }
      for (const route of ["/api/fiscal/coletar", "/api/fiscal/sync", "/api/consumo/sincronizar", "/api/lotes/sincronizar"]) {
        const cron = await gestaoProxy(request(route));
        expect(cron.status).toBe(204);
        expect(cron.body).toBeNull();
        expect((await gestaoProxy(request(route, undefined, "POST"))).status).toBe(404);
        expect((await gestaoProxy(request(`${route}/outra`))).status).toBe(404);
      }
    }
    expect(joao.clients).toBe(0);
    expect(joao.getUserCalls).toBe(0);
  });

  it("com a chave desligada não lê o segredo de sessão, o do agendador nem as variáveis do Supabase", async () => {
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
      expect((await gestaoProxy(request("/reservas"))).status).toBe(404);
      expect((await gestaoProxy(request("/api/fiscal/sync"))).status).toBe(204);
    } finally {
      process.env = original;
    }
    expect(lidas).toContain("GESTAO_ENABLED");
    expect(lidas).not.toContain("APP_SESSION_SECRET");
    expect(lidas).not.toContain("CRON_SECRET");
    expect(lidas).not.toContain("NEXT_PUBLIC_SUPABASE_URL");
    expect(lidas).not.toContain("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  });

  it("uma exceção interna devolve 404, sem propagar o erro", async () => {
    vi.spyOn(appAccess, "canAccessPath").mockImplementation(() => { throw new Error("falha sintética"); });
    const response = await gestaoProxy(request("/reservas", areaToken()));
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
  });

  it("falha ao consultar o sistema principal, ou segredo de sessão ausente, responde 404 sem emitir cookie", async () => {
    loginAs("admin");
    joao.fail = true;
    const falha = await gestaoProxy(request("/reservas"));
    expect(falha.status).toBe(404);
    expect(falha.cookies.get(SESSION_COOKIE)).toBeUndefined();
    joao.fail = false;
    vi.stubEnv("APP_SESSION_SECRET", undefined);
    const semSegredo = await gestaoProxy(request("/reservas"));
    expect(semSegredo.status).toBe(404);
    expect(semSegredo.cookies.get(SESSION_COOKIE)).toBeUndefined();
  });
});
