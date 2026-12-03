import { NextRequest, NextResponse } from "next/server";
import {
  auditRealDataAccess,
  isRealDataEnvironmentAllowed,
  REAL_DATA_AUTHORIZED_HEADER,
} from "./lib/auth/real-data-access.server";
import { allPageKeys, canAccessPath, firstAccessiblePath, isSharedAssetPath } from "./lib/auth/app-access";
import { JOAO_SESSION_TTL_SECONDS, SESSION_COOKIE, createSessionToken, getBoundSessionIdentity, supabaseSessionBinding, type SessionIdentity } from "./lib/auth/session-auth.server";
import { GESTAO_BASE, gestaoPath, stripGestaoPath } from "./lib/base-path";
import { gestaoEnabled } from "./lib/flag";

// Caminhos INTERNOS (sem o prefixo /gestao) das rotas agendadas da area.
// /api/fiscal/coletar (NFS-e + NF-e + CT-e) e a rota agendada atual; /api/fiscal/sync (so NFS-e) continua liberada.
const CRON_PATHS = ["/api/fiscal/coletar", "/api/fiscal/sync", "/api/consumo/sincronizar", "/api/lotes/sincronizar"];

const PROTECTED_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
} as const;
const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * Controle de acesso da area /gestao. Chamado so pelo desvio de src/proxy.ts, para enderecos /gestao e /gestao/...
 * Nao tem efeito colateral ao ser importado e nao le segredo antes de conferir a chave GESTAO_ENABLED.
 * Qualquer erro interno responde 404, sem afetar enderecos fora de /gestao.
 *
 * A area NAO tem login proprio: entra quem esta logado no sistema principal como administrador ativo.
 * O cookie da area (vila_session) so e aceito quando traz a marca de "emitido pela sessao principal" E
 * esta preso (resumo assinado) aos cookies de sessao do sistema principal presentes no pedido. Se a pessoa
 * sair do sistema principal, ou outra pessoa entrar no mesmo navegador, o resumo deixa de bater e a sessao
 * principal e conferida de novo NA HORA. O cookie dura 15 min; ao vencer, a sessao principal tambem e
 * conferida de novo (pega o administrador desativado ou rebaixado). Cookies antigos do login proprio (8 h) sao ignorados.
 */
export async function gestaoProxy(request: NextRequest): Promise<NextResponse> {
  try {
    const path = stripGestaoPath(request.nextUrl.pathname);
    // stripGestaoPath desfaz %2F, mas o roteador do Next nao trata %2F como barra. As liberacoes SEM sessao
    // abaixo (voltar ao sistema, arquivos compartilhados, rotas agendadas) so valem para o endereco escrito
    // com barras de verdade; um endereco com barra codificada segue para a conferencia de sessao.
    const literalPath = !/%(2f|5c)/i.test(request.nextUrl.pathname);
    if (!gestaoEnabled()) {
      // Area desligada: as rotas agendadas respondem 204 (o agendador nao registra falha); todo o resto, 404.
      if (request.method === "GET" && CRON_PATHS.includes(path)) return new NextResponse(null, { status: 204 });
      return new NextResponse(null, { status: 404 });
    }
    // O login por usuario e senha da area deixou de existir.
    if (path === "/api/auth/login") return new NextResponse(null, { status: 404, headers: NO_STORE });
    // A antiga tela de login leva para a entrada da area (que confere a sessao principal logo abaixo).
    if (path === "/login" || path.startsWith("/login/")) {
      const response = NextResponse.redirect(new URL(gestaoPath("/"), request.url), 303);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
    // "Voltar ao sistema": so apaga o cookie da area e redireciona; nao precisa de sessao.
    if (literalPath && (path === "/api/auth/logout" || isSharedAssetPath(path))) {
      return NextResponse.next({ headers: PROTECTED_HEADERS });
    }
    // Scheduled readers have no browser session. Each exact route checks the
    // same token again before accessing the fiscal archive, the consumption source or the OTA ledger.
    if (literalPath && CRON_PATHS.includes(path) && request.method === "GET"
      && process.env.VERCEL_ENV === "production" && process.env.CRON_SECRET
      && request.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`) {
      return NextResponse.next({ headers: PROTECTED_HEADERS });
    }

    const isApi = path.startsWith("/api/");
    const secret = process.env.APP_SESSION_SECRET;
    let identity: SessionIdentity | null = getBoundSessionIdentity(request.cookies.getAll(), secret);
    // Cookies que precisam voltar ao navegador em QUALQUER resposta daqui para baixo:
    // os do sistema principal (token renovado) e o da area, quando acabou de ser emitido.
    let finish = (response: NextResponse) => response;

    if (!identity) {
      const { readJoaoSession } = await import("./lib/auth/joao-session.server");
      const joao = await readJoaoSession(request);
      const withJoaoCookies = (response: NextResponse) => {
        for (const { name, value, options } of joao.cookies) response.cookies.set(name, value, options);
        return response;
      };
      if (joao.status !== "admin") {
        auditRealDataAccess("denied", { environment: process.env.VERCEL_ENV });
        if (joao.status === "anonymous") {
          if (isApi) return withJoaoCookies(NextResponse.json({ error: "Não autenticado." }, { status: 401, headers: NO_STORE }));
          // tela de login do sistema principal
          return withJoaoCookies(NextResponse.redirect(new URL("/login", request.url), 307));
        }
        if (isApi) return withJoaoCookies(NextResponse.json({ error: "Acesso restrito a administradores." }, { status: 403, headers: NO_STORE }));
        // logado sem ser administrador ativo: volta para a entrada do sistema principal, que decide a tela do papel
        return withJoaoCookies(NextResponse.redirect(new URL("/", request.url), 303));
      }
      if (!secret) throw new Error("APP_SESSION_SECRET ausente");
      // Depois de readJoaoSession os cookies do pedido ja sao os renovados (se houve renovacao): o resumo
      // e calculado sobre o que o navegador tera a partir desta resposta.
      const binding = supabaseSessionBinding(request.cookies.getAll(), secret);
      if (!binding) throw new Error("sessao principal sem cookie");
      identity = { username: joao.username, pageAccess: allPageKeys, joao: true, binding };
      const token = createSessionToken(secret, identity, Date.now(), JOAO_SESSION_TTL_SECONDS);
      // Layout, paginas e rotas de API leem o cookie do PEDIDO: ele precisa seguir adiante ja neste pedido,
      // senao a primeira tela viria sem menu e a primeira chamada de API responderia 401.
      request.cookies.set(SESSION_COOKIE, token);
      finish = (response) => {
        withJoaoCookies(response);
        response.cookies.set(SESSION_COOKIE, token, {
          httpOnly: true, secure: true, sameSite: "strict", path: GESTAO_BASE, maxAge: JOAO_SESSION_TTL_SECONDS,
        });
        return response;
      };
    }

    // "/" e a pagina central da area (lista de telas, na moldura do sistema principal): basta ter sessao.
    if (path !== "/" && !canAccessPath(identity.pageAccess, path)) {
      if (isApi) {
        return finish(NextResponse.json({ error: "Acesso não autorizado para esta página." }, { status: 403, headers: NO_STORE }));
      }
      return finish(NextResponse.redirect(new URL(gestaoPath(firstAccessiblePath(identity.pageAccess)), request.url), 303));
    }
    // Busca e leitura de um cliente vão por POST só para o CPF não ficar no endereço: valem também para quem só consulta.
    const readOnlyPost = request.method === "POST" && (path === "/api/clientes/buscar" || path === "/api/clientes/escolher");
    if (identity.readOnly && !readOnlyPost && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      return finish(NextResponse.json({ error: "Acesso somente para consulta." }, { status: 403, headers: NO_STORE }));
    }

    const requestHeaders = new Headers(request.headers);
    if (isRealDataEnvironmentAllowed()) requestHeaders.set(REAL_DATA_AUTHORIZED_HEADER, "1");
    else requestHeaders.delete(REAL_DATA_AUTHORIZED_HEADER);
    auditRealDataAccess("authorized", { environment: process.env.VERCEL_ENV });
    return finish(NextResponse.next({
      request: { headers: requestHeaders },
      headers: PROTECTED_HEADERS,
    }));
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
