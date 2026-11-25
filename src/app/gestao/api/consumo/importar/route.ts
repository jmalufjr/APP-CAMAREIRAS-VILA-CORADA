import { NextResponse } from "next/server";

// Kept as a non-mutating compatibility endpoint: association and local billing
// now share one atomic operation in /api/consumo/revisao.
export async function POST() {
  return NextResponse.json({ error: "Esta ação foi substituída pela associação da conta à reserva. Atualize a página." },
    { status: 410, headers: { "Cache-Control": "private, no-store" } });
}
