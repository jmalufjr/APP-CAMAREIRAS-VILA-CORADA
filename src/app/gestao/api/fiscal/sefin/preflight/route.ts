import { NextRequest, NextResponse } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { checkSefinRestrictedTransport } from "@/gestao/lib/integrations/fiscal/sefin-preflight.server";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (!await canStartFiscalSync(requestSessionIdentity(request)))
    return NextResponse.json({ error: "Acesso não autorizado." }, { status: 403, headers });
  const transport = await checkSefinRestrictedTransport();
  return NextResponse.json({ environment: "restricted", transport, issuanceEnabled: false }, { headers });
}
