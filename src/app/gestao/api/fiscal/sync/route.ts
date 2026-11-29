import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { runFiscalCollection } from "@/gestao/lib/integrations/fiscal/dfe/fiscal-collection.server";
import type { DfeSourceRunResult } from "@/gestao/lib/integrations/fiscal/dfe/dfe-sync.server";
import type { DfeRunTrigger } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { gestaoPath } from "@/gestao/lib/base-path";

/**
 * Rota ANTIGA da busca de NFS-e no portal nacional. A rota atual é /gestao/api/fiscal/coletar.
 * Continua respondendo no formato de sempre (redirecionamento no POST, resumo curto no GET), mas a leitura passa
 * pela mesma coleta da rota nova, só com a fonte NFS-e: uma execução por vez e respeito ao tempo de espera gravado.
 * Assim este caminho não consulta o portal em paralelo com a outra rota nem durante um bloqueio.
 */

export const runtime = "nodejs";
export const maxDuration = 60;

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

function sameSecret(received: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(received ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function returnToPage(origin: string, outcome: string) {
  const response = NextResponse.redirect(new URL(gestaoPath(`/fiscal/situacao?resultado=${outcome}`), origin), 303);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

/** Só a NFS-e, pela coleta única. Nunca lança; sem resultado da fonte devolve null. */
async function collectNfse(trigger: DfeRunTrigger, actor: string): Promise<DfeSourceRunResult | null> {
  try {
    const collected = await runFiscalCollection({ trigger, actor, sources: ["nfse"] });
    return collected.sources.find(source => source.source === "nfse") ?? null;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const origin = browserOrigin(request);
  if (!origin) {
    return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 });
  }
  const identity = requestSessionIdentity(request);
  if (!identity || !await canStartFiscalSync(identity)) {
    return NextResponse.json({ error: "Acesso não autorizado." }, { status: 403 });
  }
  // Never expose certificate, endpoint, XML, fiscal identifiers or raw API errors.
  const result = await collectNfse("manual", identity.username);
  // Em execução ou em tempo de espera: nada novo foi buscado agora, e isso não é uma falha.
  const outcome = !result || result.status === "failed" || result.status === "disabled" ? "falha"
    : result.status === "ok" ? "importado"
    : result.status === "partial" ? "parcial"
    : result.status === "blocked" && result.documents > 0 ? "parcial"
    : "sem-novos";
  return returnToPage(origin, outcome);
}

/** Leitura agendada antiga: mesma coleta, mesma trava e mesmo tempo de espera da rota nova. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !sameSecret(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Acesso não autorizado." }, { status: 401 });
  }
  const headers = { "Cache-Control": "private, no-store" };
  const result = await collectNfse("cron", "cron");
  if (!result || result.status === "failed" || result.status === "disabled") {
    const code = result?.status === "disabled" ? "FISCAL_COLLECTION_DISABLED" : result?.statusCode ?? "FISCAL_COLLECTION_FAILED";
    console.warn("Fiscal ADN sync failed:", code);
    return NextResponse.json({ error: "Consulta fiscal indisponível.", code }, { status: 503, headers });
  }
  // "running" e "blocked" sem documento: nada foi consultado agora (outra execução ou tempo de espera).
  const state = result.status === "ok" ? "imported"
    : result.status === "partial" || (result.status === "blocked" && result.documents > 0) ? "partial"
    : result.status === "empty" ? "empty" : "skipped";
  return NextResponse.json({ state, count: result.documents, batches: result.batches, caughtUp: !result.hasMore && state !== "skipped",
    ...(state === "partial" && result.statusCode ? { errorCode: result.statusCode } : {}) }, { headers });
}
