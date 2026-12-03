import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { syncAutomaticOtaBatches } from "@/gestao/lib/finance/auto-ota-batches.server";
import { syncStaysPayments, type PaymentSyncResult } from "@/gestao/lib/finance/stays-payment-sync.server";

export const runtime = "nodejs";
export const maxDuration = 300;

// Começa trabalho novo só até aqui (a função tem 300 s): o que sobrar entra na sincronização do dia seguinte.
const PAYMENTS_BUDGET_MS = 240_000;

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

const paymentsFailure = (dryRun: boolean): PaymentSyncResult => ({ state: "unavailable", simulacao: dryRun,
  motivo: "Não foi possível sincronizar os pagamentos da Stays. Nenhuma entrada foi criada nesta tentativa." });

/**
 * Todo dia (cron): agrupa as reservas OTA nos lotes e, em seguida, dá baixa nos lotes pagos e registra os pagamentos
 * diretos da Stays na Conta Principal. Com ?simulacao=1 só calcula o plano dos pagamentos e não grava nada (nem os lotes).
 */
async function run(dryRun: boolean) {
  const started = Date.now();
  if (dryRun) {
    const payments = await syncStaysPayments({ dryRun: true, deadlineMs: started + PAYMENTS_BUDGET_MS }).catch(() => paymentsFailure(true));
    return reply({ simulacao: true, pagamentos: payments }, payments.state === "ready" ? 200 : 503);
  }
  let batches: Awaited<ReturnType<typeof syncAutomaticOtaBatches>> | { state: "unavailable"; error: string };
  try { batches = await syncAutomaticOtaBatches(); }
  catch { batches = { state: "unavailable", error: "Não foi possível atualizar os lotes automáticos. Nenhuma baixa financeira foi criada." }; }
  // Os pagamentos rodam mesmo se os lotes falharem: são independentes e idempotentes.
  const payments = await syncStaysPayments({ dryRun: false, deadlineMs: started + PAYMENTS_BUDGET_MS }).catch(() => paymentsFailure(false));
  return reply({ ...batches, pagamentos: payments }, batches.state === "ready" && payments.state === "ready" ? 200 : 503);
}

const simulation = (request: NextRequest) => ["1", "true", "sim"].includes(request.nextUrl.searchParams.get("simulacao") ?? "");

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return reply({ error: "Não autorizado." }, 401);
  return run(simulation(request));
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin || !requestHasDirectorSession(request)) return reply({ error: "Não autorizado." }, 403);
  return run(simulation(request));
}
