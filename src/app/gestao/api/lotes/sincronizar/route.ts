import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { syncAutomaticOtaBatches } from "@/gestao/lib/finance/auto-ota-batches.server";

export const runtime = "nodejs";
export const maxDuration = 300;

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

async function run() {
  try {
    const result = await syncAutomaticOtaBatches();
    return reply(result, result.state === "ready" ? 200 : 503);
  } catch {
    return reply({ error: "Não foi possível atualizar os lotes automáticos. Nenhuma baixa financeira foi criada." }, 503);
  }
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return reply({ error: "Não autorizado." }, 401);
  return run();
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin || !requestHasDirectorSession(request)) return reply({ error: "Não autorizado." }, 403);
  return run();
}
