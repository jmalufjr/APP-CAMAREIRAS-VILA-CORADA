import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { parsePricingInput, pricingError } from "@/gestao/lib/finance/reservation-pricing";
import { savePriceBook } from "@/gestao/lib/finance/reservation-pricing.server";
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function POST(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  if (!requestHasDirectorSession(request)) return reply({ error: "Não autorizado." }, 401);
  const { reference } = await params;
  const input = parsePricingInput(await request.json().catch(() => null));
  if (!input || !/^[A-Za-z0-9_-]{1,80}$/.test(reference)) return reply({ error: "Revise descrição, valor e competência. O total não pode ser negativo." }, 400);
  try { return reply({ revision: await savePriceBook(reference, input, requestSessionIdentity(request)!.username) }); }
  catch (error) { return reply({ error: pricingError(error instanceof Error ? error.message : "") }, 409); }
}
