import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { getStaysListings } from "@/gestao/lib/integrations/stays/stays-hospitality.server";

export async function GET(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return NextResponse.json({ error: "Não autorizado." }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  const units = (await getStaysListings())
    .map((listing) => ({ externalId: listing.externalId, internalName: listing.internalName }))
    .sort((left, right) => left.internalName.localeCompare(right.internalName, "pt-BR", { numeric: true, sensitivity: "base" }));
  return NextResponse.json({ units }, { headers: { "Cache-Control": "private, max-age=55" } });
}
