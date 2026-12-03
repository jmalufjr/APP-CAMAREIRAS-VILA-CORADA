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
function guestFormProxy(): NextResponse {
  const response = gestaoEnabled() ? NextResponse.next() : new NextResponse("Not found", { status: 404 });
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
  return response;
}

export async function proxy(request: NextRequest) {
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
