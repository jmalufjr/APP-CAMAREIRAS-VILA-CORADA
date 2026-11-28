import { NextRequest, NextResponse } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { collectConfiguredAdnBatches } from "@/gestao/lib/integrations/fiscal/adn-sync.server";
import { gestaoPath } from "@/gestao/lib/base-path";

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

function returnToPage(origin: string, outcome: string) {
  const response = NextResponse.redirect(new URL(gestaoPath(`/fiscal/notas?fonte=adn&resultado=${outcome}`), origin), 303);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function POST(request: NextRequest) {
  const origin = browserOrigin(request);
  if (!origin) {
    return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 });
  }
  if (!await canStartFiscalSync(requestSessionIdentity(request))) {
    return NextResponse.json({ error: "Acesso não autorizado." }, { status: 403 });
  }
  try {
    const result = await collectConfiguredAdnBatches();
    return returnToPage(origin, result.state === "empty" ? "sem-novos"
      : result.state === "partial" ? "parcial" : "importado");
  } catch {
    // Never expose certificate, endpoint, XML, fiscal identifiers or raw API errors.
    return returnToPage(origin, "falha");
  }
}

/** Vercel invokes the same bounded read-only collection daily in production. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Acesso não autorizado." }, { status: 401 });
  }
  try {
    const result = await collectConfiguredAdnBatches();
    return NextResponse.json({ state: result.state, count: result.count, batches: result.batches,
      caughtUp: result.caughtUp, ...(result.errorCode ? { errorCode: result.errorCode } : {}) },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (caught) {
    const code = caught instanceof Error && /^(?:ADN|ADN_PAYLOAD|FISCAL)_[A-Z0-9_]{3,60}$/.test(caught.message)
      ? caught.message : "FISCAL_COLLECTION_FAILED";
    console.warn("Fiscal ADN sync failed:", code);
    return NextResponse.json({ error: "Consulta fiscal indisponível.", code }, { status: 503,
      headers: { "Cache-Control": "private, no-store" } });
  }
}
