import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { syncAutomaticOtaBatches } from "@/gestao/lib/finance/auto-ota-batches.server";
import { errorCode, syncStaysPayments, type PaymentSyncResult } from "@/gestao/lib/finance/stays-payment-sync.server";

export const runtime = "nodejs";
export const maxDuration = 300;

// Começa trabalho novo só até aqui (a função tem 300 s): o que sobrar entra na sincronização do dia seguinte.
const PAYMENTS_BUDGET_MS = 240_000;
// Trava de gravação: sem esta variável igual a "true", os pagamentos só são simulados (nem o cron grava).
const WRITE_SWITCH = "FINANCE_STAYS_SYNC_ENABLED";
const LOG_CHUNK = 40;

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

const paymentsFailure = (dryRun: boolean): PaymentSyncResult => ({ state: "unavailable", simulacao: dryRun,
  motivo: "Não foi possível sincronizar os pagamentos da Stays. Nenhuma entrada foi criada nesta tentativa." });

type BatchesResult = Awaited<ReturnType<typeof syncAutomaticOtaBatches>> | { state: "unavailable"; error: string };

async function batches(): Promise<BatchesResult> {
  try { return await syncAutomaticOtaBatches(); }
  catch (error) {
    console.error("OTA_BATCH_SYNC_FAILED", errorCode(error));
    return { state: "unavailable", error: "Não foi possível atualizar os lotes automáticos. Nenhuma baixa financeira foi criada." };
  }
}

/**
 * Pagamentos da Stays (baixa dos lotes pagos e entradas diretas na Conta Principal). Grava só quando a chamada não
 * pede simulação E a trava está ligada; senão simula e diz na resposta por quê. O resumo e a lista de conferência
 * vão para o log (o cron descarta o corpo da resposta): só códigos de reserva, títulos de lote, valores e motivos.
 */
async function payments(simulationRequested: boolean, started: number) {
  const writesEnabled = process.env[WRITE_SWITCH] === "true";
  const dryRun = simulationRequested || !writesEnabled;
  const result = await syncStaysPayments({ dryRun, deadlineMs: started + PAYMENTS_BUDGET_MS }).catch(error => {
    console.error("STAYS_PAYMENT_SYNC_FAILED", "route", errorCode(error));
    return paymentsFailure(dryRun);
  });
  const travado = !simulationRequested && !writesEnabled;
  const aviso = travado ? `Gravação desligada: a variável ${WRITE_SWITCH} não está como "true". Foi só simulação; nada foi gravado.` : null;
  try { logPayments(result, travado); } catch { /* o log nunca derruba a resposta */ }
  // gravacaoLigada diz se o cron diário grava de verdade (a simulação pedida pelo botão nunca grava).
  return { ...result, travado, gravacaoLigada: writesEnabled, aviso };
}

function logPayments(result: PaymentSyncResult, travado: boolean) {
  if (result.state !== "ready") {
    console.info(JSON.stringify({ evento: "stays-payment-sync", state: result.state, simulacao: result.simulacao, travado, motivo: result.motivo }));
    return;
  }
  console.info(JSON.stringify({ evento: "stays-payment-sync", state: result.state, simulacao: result.simulacao, travado, incompleto: result.incompleto,
    abertura: result.abertura, lotes: result.lotes, pagamentos: result.pagamentos, conferencia: result.conferencia.length, resumo: result.resumo }));
  for (let start = 0; start < result.conferencia.length; start += LOG_CHUNK)
    console.info(JSON.stringify({ evento: "stays-payment-sync-conferencia", parte: start / LOG_CHUNK + 1, itens: result.conferencia.slice(start, start + LOG_CHUNK) }));
}

const writeNow = (request: NextRequest) => ["1", "true", "sim"].includes(request.nextUrl.searchParams.get("gravar") ?? "");
const simulation = (request: NextRequest) => ["1", "true", "sim"].includes(request.nextUrl.searchParams.get("simulacao") ?? "");

/**
 * Cron diário: agrupa as reservas OTA nos lotes e depois roda os pagamentos (gravando só com a trava ligada).
 * Com ?simulacao=1 só calcula o plano dos pagamentos e não grava nada (nem os lotes).
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return reply({ error: "Não autorizado." }, 401);
  const started = Date.now();
  if (simulation(request)) {
    const pagamentos = await payments(true, started);
    return reply({ simulacao: true, pagamentos }, pagamentos.state === "ready" ? 200 : 503);
  }
  const lotes = await batches();
  // Os pagamentos rodam mesmo se os lotes falharem: são independentes e idempotentes.
  const pagamentos = await payments(false, started);
  return reply({ ...lotes, pagamentos }, lotes.state === "ready" && pagamentos.state === "ready" ? 200 : 503);
}

/**
 * Página Lotes. Sem parâmetro (chamada automática ao abrir a página e botão "Conferir novos lotes"): só agrupa as
 * reservas nos lotes, como antes; nunca mexe em dinheiro e o status depende só dos lotes. Com ?simulacao=1 (botão
 * "Conferir pagamentos da Stays"): só a simulação dos pagamentos, que nunca grava.
 */
export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin || !requestHasDirectorSession(request)) return reply({ error: "Não autorizado." }, 403);
  if (simulation(request)) {
    const pagamentos = await payments(true, Date.now());
    return reply({ simulacao: true, pagamentos }, pagamentos.state === "ready" ? 200 : 503);
  }
  // ?gravar=1: grava agora, o mesmo que o cron faz (só com a trava ligada e com acesso a Contas a receber), para não
  // esperar o horário da madrugada. Nunca é chamado ao abrir a página.
  if (writeNow(request)) {
    const identity = requestSessionIdentity(request);
    if (!identity || identity.readOnly || !identity.pageAccess.includes("financial_receipts")) return reply({ error: "A gravação dos pagamentos exige acesso a Contas a receber." }, 403);
    if (process.env[WRITE_SWITCH] !== "true") return reply({ error: `Gravação desligada: a variável ${WRITE_SWITCH} não está como "true".` }, 409);
    const pagamentos = await payments(false, Date.now());
    return reply({ simulacao: false, pagamentos }, pagamentos.state === "ready" ? 200 : 503);
  }
  const lotes = await batches();
  return reply(lotes, lotes.state === "ready" ? 200 : 503);
}
