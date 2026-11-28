import { NextRequest, NextResponse } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { syncConsumptionAssociations } from "@/gestao/lib/integrations/consumos/consumption-auto-association.server";

export const runtime = "nodejs";
export const maxDuration = 60;

async function run() {
  try {
    const result = await syncConsumptionAssociations();
    return NextResponse.json(result, { status: result.state === "ready" ? 200 : 503,
      headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Sincronização indisponível." }, { status: 503,
      headers: { "Cache-Control": "private, no-store" } });
  }
}

export async function POST(request: NextRequest) {
  const identity = requestSessionIdentity(request);
  if (request.headers.get("origin") !== request.nextUrl.origin || !identity
    || identity.readOnly || !identity.pageAccess.includes("consumption"))
    return NextResponse.json({ error: "Acesso não autorizado." }, { status: 403 });
  return run();
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "Acesso não autorizado." }, { status: 401 });
  return run();
}
