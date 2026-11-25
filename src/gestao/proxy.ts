import { NextRequest, NextResponse } from "next/server";
import {
  auditRealDataAccess,
  isRealDataEnvironmentAllowed,
  REAL_DATA_AUTHORIZED_HEADER,
} from "./lib/auth/real-data-access.server";
import { canAccessPath, firstAccessiblePath, isSharedAssetPath } from "./lib/auth/app-access";
import { SESSION_COOKIE, getSessionIdentity } from "./lib/auth/session-auth.server";
import { gestaoPath, stripGestaoPath } from "./lib/base-path";
import { gestaoEnabled } from "./lib/flag";

// Caminhos INTERNOS (sem o prefixo /gestao) das tres rotas agendadas da area.
const CRON_PATHS = ["/api/fiscal/sync", "/api/consumo/sincronizar", "/api/lotes/sincronizar"];

/**
 * Controle de acesso da area /gestao. Chamado so pelo desvio de src/proxy.ts, para enderecos /gestao e /gestao/...
 * Nao tem efeito colateral ao ser importado e nao le segredo antes de conferir a chave GESTAO_ENABLED.
 * Qualquer erro interno responde 404, sem afetar enderecos fora de /gestao.
 */
export function gestaoProxy(request: NextRequest): NextResponse {
  try {
    const path = stripGestaoPath(request.nextUrl.pathname);
    if (!gestaoEnabled()) {
      // Area desligada: as rotas agendadas respondem 204 (o agendador nao registra falha); todo o resto, 404.
      if (request.method === "GET" && CRON_PATHS.includes(path)) return new NextResponse(null, { status: 204 });
      return new NextResponse(null, { status: 404 });
    }
    const publicPath =
      path === "/login" ||
      path === "/api/auth/login" ||
      path === "/api/auth/logout";
    if (publicPath || isSharedAssetPath(path)) {
      return NextResponse.next({
        headers: {
          "Cache-Control": "private, no-store",
          "Referrer-Policy": "no-referrer",
          "X-Robots-Tag": "noindex, nofollow, noarchive",
        },
      });
    }
    // Scheduled readers have no browser session. Each exact route checks the
    // same token again before accessing the fiscal archive, the consumption source or the OTA ledger.
    if (CRON_PATHS.includes(path) && request.method === "GET"
      && process.env.VERCEL_ENV === "production" && process.env.CRON_SECRET
      && request.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`) {
      return NextResponse.next({ headers: {
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex, nofollow, noarchive",
      } });
    }
    const identity = getSessionIdentity(request.cookies.get(SESSION_COOKIE)?.value, process.env.APP_SESSION_SECRET);
    if (!identity) {
      auditRealDataAccess("denied", { environment: process.env.VERCEL_ENV });
      if (path.startsWith("/api/")) {
        return NextResponse.json({ error: "Não autenticado." }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
      }
      return NextResponse.redirect(new URL(gestaoPath("/login"), request.url), 307);
    }
    if (!canAccessPath(identity.pageAccess, path)) {
      if (path.startsWith("/api/")) {
        return NextResponse.json({ error: "Acesso não autorizado para esta página." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
      }
      return NextResponse.redirect(new URL(gestaoPath(firstAccessiblePath(identity.pageAccess)), request.url), 303);
    }
    if (identity.readOnly && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      return NextResponse.json({ error: "Acesso somente para consulta." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
    }

    const requestHeaders = new Headers(request.headers);
    if (isRealDataEnvironmentAllowed()) requestHeaders.set(REAL_DATA_AUTHORIZED_HEADER, "1");
    else requestHeaders.delete(REAL_DATA_AUTHORIZED_HEADER);
    auditRealDataAccess("authorized", { environment: process.env.VERCEL_ENV });
    return NextResponse.next({
      request: { headers: requestHeaders },
      headers: {
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex, nofollow, noarchive",
      },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
