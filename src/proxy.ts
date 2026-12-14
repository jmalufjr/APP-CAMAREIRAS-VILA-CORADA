import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { isGestaoPath } from "@/gestao/lib/base-path";
import { gestaoEnabled } from "@/gestao/lib/flag";

/**
 * Ficha do hóspede (link público enviado pela recepção): /ficha/<código> e /api/ficha/<código>/...
 * Sem sessão nenhuma (quem tem o código pode preencher); a própria rota confere o código no banco.
 * Fora do ar com a área desligada; nunca em cache, nunca indexada, nunca dentro de outro site, e sem mandar o
 * endereço (que leva o código) para outro site.
 */
const GUEST_FORM_PATH = /^\/(api\/)?ficha(\/|$)/;
function guestFormProxy(rewriteTo?: URL): NextResponse {
  const response = !gestaoEnabled() ? new NextResponse("Not found", { status: 404 })
    : rewriteTo ? NextResponse.rewrite(rewriteTo) : NextResponse.next();
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
  return response;
}

/**
 * Domínio curto da ficha (ficha.vilacorada.com.br): /<código> abre a ficha; a raiz leva ao site da pousada; o resto do
 * app (login, gestão, telas das camareiras) não existe neste domínio.
 */
const GUEST_FORM_HOST = /^ficha\./i;
const SHORT_TOKEN_PATH = /^\/([A-Za-z0-9]{10}|[A-Za-z0-9_-]{43})\/?$/;
function guestFormHostProxy(request: NextRequest): NextResponse {
  const path = request.nextUrl.pathname;
  const token = SHORT_TOKEN_PATH.exec(path)?.[1];
  if (token) {
    const url = request.nextUrl.clone();
    url.pathname = `/ficha/${token}`;
    return guestFormProxy(url);
  }
  if (path === "/") return NextResponse.redirect("https://vilacorada.com.br", 302);
  if (GUEST_FORM_PATH.test(path)) return guestFormProxy();
  if (path.startsWith("/_next/") || /\.[a-z0-9]+$/i.test(path)) return NextResponse.next();
  return new NextResponse("Not found", { status: 404, headers: { "X-Robots-Tag": "noindex, nofollow" } });
}

export async function proxy(request: NextRequest) {
  if (GUEST_FORM_HOST.test(request.headers.get("host") ?? "")) return guestFormHostProxy(request);
  if (isGestaoPath(request.nextUrl.pathname)) return (await import("@/gestao/proxy")).gestaoProxy(request);
  if (GUEST_FORM_PATH.test(request.nextUrl.pathname)) return guestFormProxy();
  return await updateSession(request);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
    "/gestao/:path*",
  ],
};
