import { NextResponse } from "next/server";

// O login por usuario e senha da area foi desativado: a entrada e pela sessao do sistema principal
// (ver src/gestao/proxy.ts). O proxy ja responde 404 antes de chegar aqui; esta rota e a segunda trava.
function gone() {
  return new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
}

export const GET = gone;
export const POST = gone;
