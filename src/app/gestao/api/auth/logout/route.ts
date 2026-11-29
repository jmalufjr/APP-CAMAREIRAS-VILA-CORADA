import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/gestao/lib/auth/session-auth.server";
import { GESTAO_BASE } from "@/gestao/lib/base-path";

// "Voltar ao sistema": apaga so o cookie da area e leva para a entrada do sistema principal.
// NAO encerra a sessao do sistema principal (isso continua sendo feito so pelo "Sair" de la).
export async function POST(request: NextRequest) {
  const response = NextResponse.redirect(new URL("/", request.url), 303);
  response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true, secure: true, sameSite: "strict", path: GESTAO_BASE, maxAge: 0,
  });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
