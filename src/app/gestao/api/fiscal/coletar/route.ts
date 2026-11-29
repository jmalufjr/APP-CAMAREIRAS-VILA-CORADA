import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { fiscalCollectionSwitches, runFiscalCollection, type FiscalCollectionResult } from "@/gestao/lib/integrations/fiscal/dfe/fiscal-collection.server";
import { FISCAL_COLLECTION_SOURCES, type DfeRunTrigger, type FiscalCollectionSource } from "@/gestao/lib/integrations/fiscal/notes-contract";

/**
 * Coleta de documentos fiscais recebidos: NFS-e (ADN), NF-e e CT-e (SEFAZ).
 *  GET  - agendador (Authorization: Bearer CRON_SECRET).
 *  POST - administrador logado, botão "Atualizar agora".
 * Cada fonte respeita a própria trava e o próprio tempo de espera; a resposta é um resumo por fonte,
 * em português simples, sem certificado, XML, chave de acesso ou erro cru.
 */

export const runtime = "nodejs";
// A coleta trabalha por até 45 s e precisa de folga para gravar antes do limite da função.
export const maxDuration = 60;

const headers = { "Cache-Control": "private, no-store" };
const failure = (status: number, code: string, message: string, extra: object = {}) =>
  NextResponse.json({ ok: false, code, message, ...extra }, { status, headers });

function sameSecret(received: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(received ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function browserOrigin(request: NextRequest): string | null {
  const value = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!value || !host) return null;
  try {
    const origin = new URL(value);
    if (origin.host.toLowerCase() !== host.toLowerCase()) return null;
    if (origin.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && origin.protocol === "http:")) return null;
    return origin.origin;
  } catch {
    return null;
  }
}

/** Corpo opcional {"sources": ["nfe", "cte", "nfse"]}. Vazio = todas. Devolve null quando o corpo é inválido. */
async function requestedSources(request: NextRequest): Promise<readonly FiscalCollectionSource[] | undefined | null> {
  const text = await request.text();
  if (!text.trim()) return undefined;
  if (text.length > 500) return null;
  try {
    const body = JSON.parse(text) as { sources?: unknown };
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    if (body.sources === undefined) return undefined;
    if (!Array.isArray(body.sources) || body.sources.length < 1 || body.sources.length > FISCAL_COLLECTION_SOURCES.length
      || body.sources.some(source => !FISCAL_COLLECTION_SOURCES.includes(source as FiscalCollectionSource))) return null;
    return [...new Set(body.sources as FiscalCollectionSource[])];
  } catch {
    return null;
  }
}

async function collect(trigger: DfeRunTrigger, actor: string, sources?: readonly FiscalCollectionSource[]) {
  let collected: FiscalCollectionResult;
  try {
    collected = await runFiscalCollection({ trigger, actor, ...(sources ? { sources } : {}) });
  } catch {
    return failure(503, "COLLECTION_FAILED", "Não foi possível buscar as notas agora. Nada foi perdido; tente de novo mais tarde.");
  }
  const ran = collected.sources.filter(source => source.status !== "disabled");
  if (ran.length > 0 && ran.every(source => source.status === "failed")) {
    return failure(503, "COLLECTION_FAILED", collected.message, { sources: collected.sources });
  }
  return NextResponse.json({ ok: true, ...collected }, { headers });
}

/**
 * A Vercel chama uma vez por dia (CRON_SECRET). O agendador do banco chama de hora em hora com uma senha
 * própria (FISCAL_COLLECT_SECRET), para o segredo do cron da Vercel não precisar ficar gravado no banco.
 */
export async function GET(request: NextRequest) {
  const received = request.headers.get("authorization");
  const secrets = [process.env.CRON_SECRET, process.env.FISCAL_COLLECT_SECRET].filter((value): value is string => Boolean(value));
  if (!secrets.some((secret) => sameSecret(received, secret))) {
    return failure(401, "UNAUTHORIZED", "Acesso não autorizado.");
  }
  const switches = fiscalCollectionSwitches();
  // Nenhuma coleta ligada: nada a fazer, e o agendador não registra falha.
  if (!switches.nfse && !switches.dfe) return new NextResponse(null, { status: 204, headers });
  return collect("cron", "cron");
}

/** Botão "Atualizar agora": só administrador, só da própria página. */
export async function POST(request: NextRequest) {
  if (!browserOrigin(request)) return failure(403, "FORBIDDEN_ORIGIN", "Origem não autorizada.");
  const identity = requestSessionIdentity(request);
  if (!identity || !await canStartFiscalSync(identity)) {
    return failure(403, "FORBIDDEN", "Você não tem permissão para atualizar as notas.");
  }
  const switches = fiscalCollectionSwitches();
  if (!switches.nfse && !switches.dfe) {
    return failure(409, "COLLECTION_DISABLED", "A busca automática de notas está desligada no servidor.");
  }
  const sources = await requestedSources(request);
  if (sources === null) return failure(400, "INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.");
  return collect("manual", identity.username, sources);
}
